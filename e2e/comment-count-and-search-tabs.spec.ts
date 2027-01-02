import { expect, test, type Page } from '@playwright/test';

const profile = { uid: 'comment-viewer', username: 'comment_viewer', displayName: 'Comment Viewer' };
const postId = 'comment-count-post';
const createdAt = { seconds: 1798617600, nanoseconds: 0 };

async function mockReads(page: Page, commentCount: () => number) {
  await page.route('https://firestore.googleapis.com/**', route => route.fulfill({ status: 403 }));
  await page.route('**/api/search/ready', route => route.fulfill({ json: { ready: true } }));
  await page.route('**/api/profiles**', route => route.fulfill({ json: { profile, profiles: [profile] } }));
  await page.route('**/api/content', route => route.fulfill({ json: {
    cursor: null,
    posts: [{ id: postId, userId: profile.uid, text: 'Comment count fixture', visibility: 'public',
      commentsCount: commentCount(), createdAt }],
  } }));
}

async function navigate(page: Page, hash: string) {
  await page.evaluate(route => { window.location.hash = route; }, hash);
}

test('optimistic comment counts survive navigation and settle once on success or failure', async ({ page }) => {
  let serverCount = 4;
  let pendingAdd: (() => void) | undefined;
  let pendingDelete: ((ok: boolean) => void) | undefined;
  let addRequests = 0;
  let deleteRequests = 0;
  await mockReads(page, () => serverCount);
  await page.route('**/src/auth.ts', async route => {
    const response = await route.fetch();
    const source = (await response.text()).replace('export function initAuthListener(', 'function originalAuthListener(');
    await route.fulfill({ response, body: `${source}
      export function initAuthListener(onUserChanged) {
        const user = ${JSON.stringify(profile)};
        const ready = Promise.resolve().then(() => {
          setState('user', user);
          setState('userProfile', user);
          onUserChanged(user);
          return user;
        });
        ready.unsubscribe = () => {};
        return ready;
      }
    ` });
  });
  await page.route('**/src/db.ts', async route => {
    const response = await route.fetch();
    const source = (await response.text()).replace(/export async function (addComment|deleteComment|getCommentsPage)\(/g, 'async function original_$1(');
    await route.fulfill({ response, body: `${source}
      const fixtureRequest = async (method, data) => {
        const response = await fetch('/api/test/comments', { method, body: JSON.stringify(data) });
        if (!response.ok) throw new Error('Fixture network failure');
        return response.json();
      };
      export async function addComment(data) { return fixtureRequest('POST', data); }
      export async function deleteComment(id) { return fixtureRequest('DELETE', id); }
      export async function getCommentsPage(...args) { return fixtureRequest('PUT', args); }
    ` });
  });
  const ownedComment = { id: 'existing-comment', postId, userId: profile.uid, text: 'A comment to delete', createdAt };
  const reply = { ...ownedComment, id: 'nested-reply', parentId: ownedComment.id, text: 'A reply that should stay' };
  let comments = [ownedComment, reply];
  await page.route('**/api/test/comments', async route => {
    const method = route.request().method();
    if (method === 'PUT') {
      await route.fulfill({ json: { comments, hasMore: false, cursor: null } });
    } else if (method === 'POST') {
      addRequests++;
      await new Promise<void>(resolve => { pendingAdd = resolve; });
      const comment = { ...route.request().postDataJSON(), createdAt };
      comments = [...comments, comment];
      serverCount++;
      await route.fulfill({ json: { comment, inserted: true } });
    } else {
      deleteRequests++;
      const ok = await new Promise<boolean>(resolve => { pendingDelete = resolve; });
      if (ok) {
        comments = comments.filter(comment => comment.id !== route.request().postDataJSON());
        await route.fulfill({ json: --serverCount });
      } else {
        await route.fulfill({ status: 503 });
      }
    }
  });
  const count = page.locator(`.post-card [data-comment-count-for="${postId}"]`);
  const heading = page.locator('#detail-comments-heading span');
  await page.goto('/legacy/#/feed');
  await expect(count).toHaveText('4');
  await page.locator('.post-card [data-action="comment"]').click();
  await page.locator('#comment-input').fill('New comment');
  await page.locator('#comment-submit').evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect(count).toHaveText('5');
  await expect.poll(() => addRequests).toBe(1);

  await navigate(page, '#/explore?tab=trending');
  await expect(page.locator('.explore-page')).toBeVisible();
  await expect(count).toHaveText('5');
  await navigate(page, `#/profile/${profile.uid}`);
  await expect(page.locator('.profile-page')).toBeVisible();
  await expect(count).toHaveText('5');
  await navigate(page, `#/post/${postId}`);
  await expect(count).toHaveText('5');
  await expect(heading).toHaveText('5');
  pendingAdd!();
  await expect.poll(() => serverCount).toBe(5);

  const remove = page.locator('[data-comment-id="existing-comment"][data-action="delete-comment"]');
  const confirmDelete = async () => {
    pendingDelete = undefined;
    await remove.click();
    await page.getByRole('dialog').getByRole('button', { name: '確認' }).click();
    await expect(count).toHaveText('4');
    await expect(heading).toHaveText('4');
    await expect.poll(() => Boolean(pendingDelete)).toBe(true);
  };
  await confirmDelete();
  pendingDelete!(false);
  await expect(count).toHaveText('5');
  await expect(heading).toHaveText('5');
  await expect(remove).toBeEnabled();
  await confirmDelete();
  pendingDelete!(true);
  await expect(remove).toHaveCount(0);
  await expect(page.getByText(reply.text)).toBeVisible();
  await expect(heading).toHaveText('4');
  await navigate(page, '#/feed');
  await expect(count).toHaveText('4');
  expect(addRequests).toBe(1);
  expect(deleteRequests).toBe(2);
});

test('ignores reads that overlap queued mutations and accepts the next server count', async ({ page }) => {
  await mockReads(page, () => 4);
  await page.goto('/legacy/#/feed');
  await expect(page.locator('.comment-count')).toHaveText('4');
  const observed = await page.evaluate(async id => {
    const modulePath = '/src/commentCounts.ts';
    const { beginCommentCountRead, getCommentCount, mutateCommentCount, reconcileCommentCounts } = await import(modulePath);
    const oldRead = beginCommentCountRead();
    const remove = mutateCommentCount(id, 'delete:first', -1, async () => ({ value: null, change: -1, count: 3 }));
    const add = mutateCommentCount(id, 'add:second', 1, async () => ({ value: null, change: 1 }));
    const duplicate = mutateCommentCount(id, 'add:second', 1, async () => { throw new Error('duplicate write'); });
    const overlappingRead = beginCommentCountRead();
    reconcileCommentCounts([{ id, commentsCount: 3 }], overlappingRead);
    const pending = getCommentCount(id);
    await Promise.all([remove, add]);
    reconcileCommentCounts([{ id, commentsCount: 3 }], oldRead);
    reconcileCommentCounts([{ id, commentsCount: 3 }], overlappingRead);
    const settled = getCommentCount(id);
    const retry = mutateCommentCount(id, 'add:second', 1, async () => ({ value: null, change: 0, count: 4 }));
    const retryCount = getCommentCount(id);
    await retry;
    reconcileCommentCounts([{ id, commentsCount: 2 }], beginCommentCountRead());
    return { pending, settled, retryCount, fresh: getCommentCount(id), duplicate: duplicate !== undefined };
  }, postId);
  expect(observed).toEqual({ pending: 4, settled: 4, retryCount: 4, fresh: 2, duplicate: false });
  await expect(page.locator('.comment-count')).toHaveText('2');
});

test('keeps all five search tabs and their full labels on one row at mobile widths', async ({ page }) => {
  await mockReads(page, () => 0);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/legacy/#/explore?tab=trending');
  const list = page.getByRole('tablist');
  const tabs = list.getByRole('tab');
  for (const locale of ['ja', 'en']) {
    if (locale === 'en') {
      await page.evaluate(async () => {
        const modulePath = '/src/i18n.ts';
        const { setLocale } = await import(modulePath);
        setLocale('en');
      });
      await navigate(page, '#/explore?tab=all');
      await expect(tabs.first()).toHaveText('All');
    }
    for (const width of [320, 360, 390, 430, 520, 768]) {
      await page.setViewportSize({ width, height: 720 });
      expect(await tabs.count()).toBe(5);
      const layout = await list.evaluate(element => {
        const row = element.getBoundingClientRect();
        const buttons = [...element.querySelectorAll('button')];
        return {
          rowFits: element.scrollWidth === element.clientWidth && row.right <= window.innerWidth,
          buttons: buttons.map(button => {
            const box = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(button);
            const text = range.getBoundingClientRect();
            return {
              label: button.textContent,
              firstRow: box.top === buttons[0].getBoundingClientRect().top,
              width: box.width,
              height: box.height,
              lines: range.getClientRects().length,
              textFits: text.left >= box.left && text.right <= box.right,
            };
          }),
        };
      });
      expect(layout.rowFits, `${locale}, ${width}px`).toBe(true);
      for (const button of layout.buttons) {
        const label = `${locale}, ${width}px, ${button.label}`;
        expect(button.firstRow, label).toBe(true);
        expect(button.width, label).toBeGreaterThanOrEqual(44);
        expect(button.height, label).toBeGreaterThanOrEqual(48);
        expect(button.lines, label).toBe(1);
        expect(button.textFits, label).toBe(true);
      }
    }
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await tabs.last().focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/tab=news/);
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
});
