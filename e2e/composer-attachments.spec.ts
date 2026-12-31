import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

const videoPath = 'e2e/fixtures/theme-playback.webm';
const baseline = process.env.CONNECT_ATTACHMENT_BASELINE === '1';
const megapixelStressTest = process.env.CONNECT_ATTACHMENT_STRESS === '1';
const photo = sharp({
  create: {
    width: megapixelStressTest ? 4000 : 1600,
    height: megapixelStressTest ? 3000 : 1200,
    channels: 3,
    background: '#4768b4',
  },
}).jpeg({ quality: 92 }).toBuffer();

async function mount(page: Page) {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  await page.route(url => url.pathname === '/src/pageModules/home.ts', async route => {
    const response = await route.fetch();
    const body = (await response.text()) + '\nexport { setupPostCreation, openQuoteRepostModal };';
    await route.fulfill({ response, body });
  });
  await page.goto('/tests/browser/');
  await page.evaluate(async () => {
    const { setState } = await import('/src/state.ts');
    const { renderCreatePostForm } = await import('/src/components.ts');
    const { setupPostCreation } = await import('/src/pageModules/home.ts');
    const user = { uid: 'attachment-fixture', displayName: 'Fixture', username: 'fixture' };
    setState('user', user);
    document.getElementById('posts')!.innerHTML = renderCreatePostForm(user);
    setupPostCreation();
    document.getElementById('composer-fab')!.click();
  });
}

async function measurePhoto(page: Page, filename: string, includeVideo: boolean) {
  const picker = page.locator('#post-image-file');
  await page.evaluate(() => {
    const picker = document.querySelector<HTMLInputElement>('#post-image-file')!;
    const previews = document.getElementById('composer-fullscreen-image-previews')!;
    Object.assign(window, {
      selectionTiming: new Promise(resolve => {
        picker.addEventListener('change', () => {
          const start = performance.now();
          const timer = setTimeout(() => {
            observer.disconnect();
            resolve({ domMs: null, displayMs: null });
          }, 1800);
          const observer = new MutationObserver(() => {
            const image = previews.querySelector('img');
            if (!image) return;
            observer.disconnect();
            const domMs = performance.now() - start;
            void image.decode().then(() => {
              requestAnimationFrame(() => requestAnimationFrame(() => {
                clearTimeout(timer);
                resolve({ domMs, displayMs: performance.now() - start });
              }));
            }, () => { clearTimeout(timer); resolve({ domMs, displayMs: null }); });
          });
          observer.observe(previews, { childList: true });
        }, { once: true, capture: true });
      }),
    });
  });
  const input = { name: filename, mimeType: 'image/jpeg', buffer: await photo };
  if (includeVideo) {
    const buffer = await import('node:fs/promises').then(fs => fs.readFile(videoPath));
    await picker.setInputFiles([{ name: 'clip.webm', mimeType: 'video/webm', buffer }, input]);
  } else {
    await picker.setInputFiles(input);
  }
  return page.evaluate(() => (window as Window & {
    selectionTiming: Promise<{ domMs: number | null; displayMs: number | null }>;
  }).selectionTiming);
}

test('measures selection to decoded preview and the next painted frame', async ({ page }) => {
  test.skip(process.env.VERCEL === '1', 'Frame timing is collected in a regular browser outside the serverless release runner.');
  test.setTimeout(120_000);
  await mount(page);
  const preview = page.locator('#composer-fullscreen-image-previews');
  const samples = [];
  // One warm-up followed by ten selections of the same synthetic JPEG.
  for (let index = 0; index < 11; index++) {
    const metrics = await measurePhoto(page, `photo-${index}.jpg`, false);
    expect(metrics.displayMs).not.toBeNull();
    if (index > 0) samples.push(metrics);
    await preview.locator('.preview-remove-btn').click();
  }
  const mixed = await measurePhoto(page, 'mixed.jpg', true);
  const sorted = samples.map(sample => sample.displayMs!).sort((left, right) => left - right);
  console.log(JSON.stringify({
    version: baseline ? 'before' : 'after',
    photoMegapixels: megapixelStressTest ? 12 : 1.92,
    samples,
    displayMedianMs: (sorted[4] + sorted[5]) / 2,
    displayP95Ms: sorted[9],
    mixed,
  }));
  if (!baseline) {
    expect(mixed.domMs).not.toBeNull();
    expect(mixed.domMs!).toBeLessThan(100);
    await expect(page.locator('#composer-fullscreen-video-preview-video')).toHaveAttribute('src', /^blob:/);
  }
});

test('renders photos from a mixed selection while the video duration check is blocked', async ({ page }) => {
  test.skip(baseline, 'The previous composer waits for video metadata before displaying the image.');
  await page.addInitScript(() => {
    const source = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...source,
      set(this: HTMLMediaElement, value: string) {
        if (this instanceof HTMLVideoElement && !this.isConnected && value.startsWith('blob:')) return;
        source.set!.call(this, value);
      },
    });
  });
  await mount(page);
  const video = await import('node:fs/promises').then(fs => fs.readFile(videoPath));
  await page.locator('#post-image-file').setInputFiles([
    { name: 'first.webm', mimeType: 'video/webm', buffer: video },
    { name: 'without-waiting.jpg', mimeType: 'image/jpeg', buffer: await photo },
  ]);
  const image = page.locator('#composer-fullscreen-image-previews img');
  await expect(image).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('#composer-fullscreen-video-preview-video')).toHaveAttribute('src', /^blob:/);
});

test('opens the media picker in one click and retains the original preview while editing ALT', async ({ page }) => {
  test.skip(baseline, 'Tests the new picker and DOM reuse.');
  await mount(page);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('#composer-fullscreen-add-media').click(),
  ]);
  const picker = chooser.element();
  expect(await picker.getAttribute('accept')).toBe('image/*,video/*');
  expect(await picker.getAttribute('capture')).toBeNull();
  await chooser.setFiles({ name: 'first.jpg', mimeType: 'image/jpeg', buffer: await photo });
  const preview = page.locator('#composer-fullscreen-image-previews');
  const first = preview.locator('img').first();
  await first.evaluate(element => { element.dataset.retained = 'true'; });
  const url = await first.getAttribute('src');
  await preview.getByRole('button', { name: 'ALT' }).click();
  await preview.locator('input').fill('添付の説明');
  await picker.setInputFiles({ name: 'second.jpg', mimeType: '', buffer: await photo });
  await expect(preview.locator('img')).toHaveCount(2);
  await expect(first).toHaveAttribute('src', url!);
  await expect(first).toHaveAttribute('data-retained', 'true');
  await expect(preview.locator('input').first()).toHaveValue('添付の説明');
  await preview.locator('.preview-remove-btn').first().click();
  await expect(preview.locator('img')).toHaveCount(1);
  expect(await page.evaluate(src => fetch(src!).then(() => true, () => false), url)).toBe(false);
});

test('on Android opens the document picker before the HTML chooser and attaches both media types', async ({ page }) => {
  const buffer = await import('node:fs/promises').then(fs => fs.readFile(videoPath));
  await page.addInitScript(({ jpeg, clip }) => {
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Android' } });
    Object.assign(window, {
      showOpenFilePicker(options: unknown) {
        Object.assign(window, { directMediaOptions: options, directMediaActivated: navigator.userActivation.isActive });
        const files = [
          new File([new Uint8Array(jpeg)], 'android.jpg', { type: 'image/jpeg' }),
          new File([new Uint8Array(clip)], 'android.webm', { type: 'video/webm' }),
        ];
        return Promise.resolve(files.map(file => ({ getFile: async () => file })));
      },
    });
  }, { jpeg: Array.from(await photo), clip: Array.from(buffer) });
  await mount(page);
  let htmlChoosers = 0;
  page.on('filechooser', () => { htmlChoosers++; });
  await page.locator('#composer-fullscreen-add-media').click();
  const preview = page.locator('#composer-fullscreen-image-previews img');
  await expect(preview).toHaveAttribute('alt', 'android.jpg');
  await expect.poll(() => preview.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('#composer-fullscreen-video-preview-video')).toHaveAttribute('src', /^blob:/);
  expect(htmlChoosers).toBe(0);
  expect(await page.evaluate(() => ({
    options: Reflect.get(window, 'directMediaOptions'),
    activated: Reflect.get(window, 'directMediaActivated'),
  }))).toMatchObject({ activated: true, options: {
    id: 'connect-media', startIn: 'pictures', multiple: true,
    types: [{ accept: { 'image/jpeg': ['.jpg', '.jpeg'], 'video/mp4': ['.mp4', '.m4v'] } }],
  } });
});

test('on Android cancellation stays quiet and an unavailable direct picker falls back on the next tap', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Android' } });
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: false } });
    let calls = 0;
    Object.assign(window, {
      showOpenFilePicker() {
        Object.assign(window, { directMediaCalls: ++calls });
        return Promise.reject(new DOMException('', calls === 1 ? 'AbortError' : 'NotSupportedError'));
      },
    });
  });
  await mount(page);
  const button = page.locator('#composer-fullscreen-add-media');
  await button.click();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'directMediaCalls'))).toBe(1);
  await expect(page.getByText(/写真・動画を開けませんでした/)).toHaveCount(0);
  await button.click();
  await expect(page.getByText(/写真・動画を開けませんでした/)).toBeVisible();
  const [fallback] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  expect(await fallback.element().getAttribute('accept')).toBe('image/*,video/*');
  await fallback.setFiles({ name: 'fallback.jpg', mimeType: 'image/jpeg', buffer: await photo });
  await expect(page.locator('#composer-fullscreen-image-previews img')).toHaveAttribute('alt', 'fallback.jpg');
});

test('attaches a mix of photos and video to a quote and releases URLs when its draft is discarded', async ({ page }) => {
  test.skip(baseline, 'Tests the combined quote picker.');
  await mount(page);
  await page.evaluate(async () => {
    document.getElementById('composer-fullscreen')?.classList.add('hidden');
    const { openQuoteRepostModal } = await import('/src/pageModules/home.ts');
    void openQuoteRepostModal('fixture-post');
  });
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('#quote-repost-add-image').click(),
  ]);
  const buffer = await import('node:fs/promises').then(fs => fs.readFile(videoPath));
  await chooser.setFiles([
    { name: 'clip.webm', mimeType: 'video/webm', buffer },
    { name: 'quote.jpg', mimeType: 'image/jpeg', buffer: await photo },
  ]);
  const image = page.locator('#quote-repost-image-previews img');
  await expect(image).toBeVisible();
  await expect(page.locator('#quote-repost-video-preview-video')).toHaveAttribute('src', /^blob:/);
  const url = await image.getAttribute('src');
  await page.locator('#quote-repost-modal').evaluate(modal => modal.remove());
  await expect.poll(() => page.evaluate(src => fetch(src!).then(() => true, () => false), url)).toBe(false);
});

test('uses the media picker for comments and replies while keeping document attachments available', async ({ page }) => {
  test.skip(baseline, 'Tests the shared media and document pickers.');
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  await page.goto('/tests/browser/');
  await page.evaluate(async () => {
    const { bindCommentComposer } = await import('/src/commentComposer.ts');
    const root = document.getElementById('posts')!;
    root.innerHTML = `<textarea></textarea><input id="media" type="file" multiple hidden>
      <input id="file" type="file" multiple hidden><button id="attach">メディア</button>
      <button id="attach-file">ファイル</button><button id="reply">返信</button>
      <div class="comment-media-preview"></div><button id="send">投稿</button>`;
    let parent: { id: string } | undefined;
    const textarea = root.querySelector('textarea')!;
    root.querySelector('#reply')!.addEventListener('click', () => {
      parent = { id: 'parent' };
      textarea.dispatchEvent(new Event('connect-comment-parent'));
    });
    bindCommentComposer({
      input: textarea, picker: root.querySelector('#media')!, attach: root.querySelector('#attach')!,
      filePicker: root.querySelector('#file')!, attachFile: root.querySelector('#attach-file')!,
      preview: root.querySelector('.comment-media-preview')!, submit: root.querySelector('#send')!,
      authorId: 'fixture', postId: 'post', postAuthorId: 'author',
      getParent: () => parent, onSaved: () => {}, onError: (message: string) => { throw new Error(message); },
    });
  });
  const [imagePicker] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#attach').click()]);
  expect(await imagePicker.element().getAttribute('accept')).toBe('image/*,video/*');
  await imagePicker.setFiles({ name: 'comment.jpg', mimeType: 'image/jpeg', buffer: await photo });
  const image = page.locator('.comment-media-preview img');
  await image.evaluate(element => { element.dataset.retained = 'true'; });
  await page.locator('#reply').click();
  await page.locator('#media').setInputFiles(videoPath);
  await expect(page.locator('.comment-media-preview video')).toHaveAttribute('src', /^blob:/);
  await expect(image).toHaveAttribute('data-retained', 'true');
  const [documentPicker] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#attach-file').click()]);
  expect(await documentPicker.element().getAttribute('accept')).toBe('');
  await documentPicker.setFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('fixture') });
  await expect(page.locator('.comment-media-preview')).toContainText('note.txt');
});
