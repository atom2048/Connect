import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('keeps loading successive feed pages and protects the focused post when pruning', async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });

  const pages = 12;
  const pageSize = 10;
  const author = {
    id: 'pagination-author',
    displayName: 'Pagination Author',
    username: 'pagination',
    avatarUrl: '/media/profiles/pagination/avatar.webp',
    avatarColor: '#005fc7',
  };
  const received: number[] = [];
  await page.route('**/api/profiles?*', route => route.fulfill({ json: { profiles: [author] } }));
  const avatar = fileURLToPath(new URL('../public/connect-icon-192.png', import.meta.url));
  await page.route('**/media/profiles/pagination/**', route => route.fulfill({ path: avatar }));
  await page.route('https://firestore.googleapis.com/**', route => route.abort());
  await page.route('**/api/content', async route => {
    const body = route.request().postDataJSON() as { action: string; cursor: { id: string } | null };
    if (body.action !== 'feed') {
      await route.fulfill({ json: { posts: [], cursor: null } });
      return;
    }
    const pageNumber = body.cursor ? Number(body.cursor.id) + 1 : 1;
    received.push(pageNumber);
    const offset = (pageNumber - 1) * pageSize;
    await route.fulfill({ json: {
      cursor: pageNumber < pages ? { id: String(pageNumber), seconds: 1735689600 - offset, nanoseconds: 0 } : null,
      posts: Array.from({ length: pageSize }, (_, index) => ({
        id: 'pagination-post-' + (offset + index),
        userId: author.id,
        text: 'Pagination fixture ' + (offset + index),
        visibility: 'public',
        createdAt: { seconds: 1735689600 - offset - index, nanoseconds: 0 },
      })),
    } });
  });

  await page.goto('/legacy/#/explore?tab=trending');
  await expect(page.locator('#trending-posts')).toHaveCount(1);
  await page.goto('/legacy/#/feed');
  const focusLink = page.locator('[data-post-id="pagination-post-0"] .post-author');
  await expect(focusLink).toBeVisible();
  await focusLink.focus();
  const sentinel = page.locator('#feed-container > .scroll-sentinel');

  for (let i = 2; i <= pages; i++) {
    await sentinel.scrollIntoViewIfNeeded();
    const firstPostOnPage = '#feed-posts > [data-post-id="pagination-post-' + ((i - 1) * pageSize) + '"]';
    await expect(page.locator(firstPostOnPage)).toHaveCount(1);
  }

  expect(received).toEqual(Array.from({ length: pages }, (_, index) => index + 1));
  await expect(focusLink).toBeFocused();
  await expect(page.locator('#feed-posts > .post-card:not(.post-card-pruned)')).toHaveCount(100);
  const older = page.locator('#feed-posts > .post-card-pruned').first();
  await expect(older.getByRole('link')).toHaveAttribute('href', /#\/post\/pagination-post-\d+/);
  await expect(page.locator('#btn-load-more')).toHaveCount(0);

  const devtools = await context.newCDPSession(page);
  await devtools.send('HeapProfiler.enable');
  await devtools.send('HeapProfiler.collectGarbage');
  const withFeed = await devtools.send('Memory.getDOMCounters');
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await page.goto('/legacy/#/explore?tab=trending');
  await expect(page.locator('#trending-posts')).toHaveCount(1);
  await expect(page.locator('#feed-posts')).toHaveCount(0);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
  await expect.poll(async () => {
    await devtools.send('HeapProfiler.collectGarbage');
    return (await devtools.send('Memory.getDOMCounters')).nodes;
  }).toBeLessThan(withFeed.nodes / 2);
});
