import { expect, test } from '@playwright/test';
import QRCode from 'qrcode';

test('reads a QR image selected before the decoder finishes loading after camera denial', async ({ page, baseURL }) => {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => { throw new DOMException('Camera permission denied', 'NotAllowedError'); },
    });
  });
  let releaseDecoder!: () => void;
  const holdDecoder = new Promise<void>(resolve => { releaseDecoder = resolve; });
  let decoderRequests = 0;
  const decoderAsset = /\/[^?#]*jsqr[^?#]*\.js(?:\?|$)/i;
  await page.route(decoderAsset, async route => {
    decoderRequests++;
    await holdDecoder;
    await route.continue();
  });
  await page.goto('/tests/browser/');
  try {
    await page.evaluate(async () => {
      const { openFriendQrScanner } = await import('/src/pageModules/friends.ts');
      void openFriendQrScanner({ uid: 'self-profile' });
    });
    const input = page.locator('#friend-qr-file');
    const result = page.locator('#friend-qr-result');
    await expect(page.locator('#friend-qr-scan-status')).toContainText('カメラを利用できません');
    await input.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('broken image') });
    await expect(result).toContainText('画像を読み取れませんでした。');

    const code = await QRCode.toBuffer(`${baseURL}/#/profile/self-profile`, { width: 360, margin: 4 });
    const decoderStarted = page.waitForRequest(decoderAsset);
    await input.setInputFiles({ name: 'connect-profile.png', mimeType: 'image/png', buffer: code });
    await decoderStarted;
    await expect(result).toHaveAttribute('aria-busy', 'true');
  } finally {
    releaseDecoder();
  }
  await expect(page.locator('#friend-qr-scan-status')).toContainText('カメラを利用できません');
  await expect(page.locator('#friend-qr-result')).toContainText('別のユーザーのConnectプロフィールURL');
  expect(decoderRequests).toBeGreaterThan(0);
});

test('portrait and landscape images stay inside the feed at narrow and desktop widths', async ({ page }) => {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  await page.goto('/tests/browser/');
  await page.evaluate(async () => {
    const { renderPostCard, renderCreatePostForm } = await import('/src/components.ts');
    const profile = { uid: 'fixture', displayName: '画像テスト', username: 'fixture' };
    const makeImage = (width: number, height: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#4768b4';
      context.fillRect(0, 0, width, height);
      return canvas.toDataURL('image/png');
    };
    const imageURLs = [makeImage(120, 500), makeImage(500, 120), makeImage(160, 480), makeImage(480, 160)];
    document.getElementById('posts')!.innerHTML = renderCreatePostForm(profile)
      + renderPostCard({ id: 'fixture', userId: profile.uid, text: '画像', imageURLs }, profile)
      + renderPostCard({ id: 'single', userId: profile.uid, text: '縦長画像', imageURLs: imageURLs.slice(0, 1) }, profile);
  });
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.post-image img').first()).toHaveCSS('object-fit', 'contain');
    const layout = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      cards: [...document.querySelectorAll('.post-images')].every(element => element.scrollHeight <= element.clientHeight + 1),
    }));
    expect(layout.document).toBeLessThanOrEqual(layout.viewport);
    expect(layout.cards).toBe(true);
  }
});

test('measures sequential and bounded parallel uploads under the same simulated latency', async ({ page }) => {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  let requests = 0;
  await page.route('**/media/posts/benchmark/**', async route => {
    requests++;
    const key = new URL(route.request().url()).pathname.slice('/media/'.length);
    await new Promise(resolve => setTimeout(resolve, 180));
    await route.fulfill({ status: 201, json: { key, url: '/media/' + key } });
  });
  await page.goto('/tests/browser/');
  const metrics = await page.evaluate(async () => {
    const { createAttachmentRecord, createImagePreviewFile, readAttachmentMetadata, uploadAttachmentsInOrder } = await import('/src/attachments.ts');
    const { uploadPostMediaFile } = await import('/src/mediaUpload.ts');
    const canvas = document.createElement('canvas');
    canvas.width = 1800;
    canvas.height = 1200;
    const drawing = canvas.getContext('2d')!;
    for (let index = 0; index < 60; index++) {
      drawing.fillStyle = `hsl(${index * 19} 80% 45%)`;
      drawing.fillRect(index * 30, 0, 30, 1200);
    }
    const source = new File([await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), 'image/png'))], 'source.png', { type: 'image/png' });
    const metadataStart = performance.now();
    await readAttachmentMetadata(source);
    const metadataMs = performance.now() - metadataStart;
    const previewStart = performance.now();
    await createImagePreviewFile(source);
    const previewMs = performance.now() - previewStart;
    const workerEncodeMs = performance.getEntriesByName('connect:media:preview-worker-encode').at(-1)?.duration;
    const encodeMs = workerEncodeMs ?? performance.getEntriesByName('connect:media:preview-encode').at(-1)?.duration;
    const images = Array.from({ length: 6 }, (_, index) => new File([new Uint8Array(64 * 1024)], `${index}.png`, { type: 'image/png' }));
    const upload = async (file: File) => createAttachmentRecord(file, await uploadPostMediaFile(file, 'posts/benchmark/' + file.name, 'fixture-token'));
    const started = performance.now();
    for (const file of images) await upload(file);
    const sequential = performance.now() - started;
    const parallelStarted = performance.now();
    const result = await uploadAttachmentsInOrder(images, upload, async () => {});
    return { sequential, parallel: performance.now() - parallelStarted, metadataMs, previewMs, encodeMs, workerEncodeMs, order: result.map(item => item.name) };
  });
  console.log(JSON.stringify({ sequentialMs: Math.round(metrics.sequential), parallelMs: Math.round(metrics.parallel), requestsPerRun: requests / 2, metadataMs: Math.round(metrics.metadataMs), previewMs: Math.round(metrics.previewMs), encodeMs: Math.round(metrics.encodeMs ?? 0), workerEncodeMs: Math.round(metrics.workerEncodeMs ?? 0) }));
  expect(metrics.workerEncodeMs).toBeGreaterThan(0);
  expect(requests).toBe(12);
  expect(metrics.order).toEqual(['0.png', '1.png', '2.png', '3.png', '4.png', '5.png']);
  expect(metrics.parallel).toBeLessThan(metrics.sequential);
});


test('uploads a 10 MiB image with the single PUT supported by the Worker', async ({ page }) => {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  const methods: string[] = [];
  await page.route('**/media/posts/large-file-user/**', route => {
    const request = route.request();
    methods.push(request.method());
    const url = new URL(request.url()).pathname;
    return request.method() === 'PUT'
      ? route.fulfill({ status: 201, json: { key: url.slice('/media/'.length), url } })
      : route.fulfill({ status: 413, json: { error: 'media_too_large' } });
  });
  await page.goto('/tests/browser/');
  const uploaded = await page.evaluate(async () => {
    const { uploadPostMediaFile } = await import('/src/mediaUpload.ts');
    const file = new File([new Uint8Array(10 * 1024 * 1024)], 'large.png', { type: 'image/png' });
    return uploadPostMediaFile(file, 'posts/large-file-user/large.png', 'fixture-token');
  });
  expect(methods).toEqual(['PUT']);
  expect(uploaded).toBe('/media/posts/large-file-user/large.png');
});

test('a failed image reply keeps the draft and sends both attachments on retry', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  let saves = 0;
  const requestIds: unknown[] = [];
  let payload: Record<string, unknown> | undefined;
  await page.route('**/api/test/save-comment', async route => {
    saves++;
    payload = route.request().postDataJSON();
    requestIds.push(payload?.id);
    if (saves === 1) return route.fulfill({ status: 503 });
    if (saves === 2) return route.fulfill({ status: 410 });
    await route.fulfill({ json: { ...payload, id: 'saved-reply' } });
  });
  await page.route('**/src/db.ts*', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      export async function prepareAttachmentFile() {}
      export async function deleteAttachmentFiles() {}
      export async function createNotification() {}
      export async function getPostsByIds() { return []; }
      export async function uploadAttachmentFile(file, path) {
        return { name: file.name, url: '/media/' + path, storagePath: path, kind: 'image' };
      }
      export async function uploadComposerAttachments(files, upload) { return Promise.all(files.map(upload)); }
      export async function addComment(input) {
        const response = await fetch('/api/test/save-comment', { method: 'POST', body: JSON.stringify(input) });
        if (response.status === 410) throw new Error('comment_media_expired');
        if (!response.ok) throw new Error('fixture retry');
        return { comment: await response.json(), inserted: true };
      }
    `,
  }));
  await page.goto('/tests/browser/');
  const mountComposer = () => page.evaluate(async () => {
    const { bindCommentComposer } = await import('/src/commentComposer.ts');
    const parent = document.getElementById('posts')!;
    parent.innerHTML = `<div class="comment-input-area">
      <span data-comment-count-for="post-1">8</span>
      <textarea class="comment-input"></textarea>
      <div class="comment-input-tools">
        <input id="reply-media" type="file" multiple hidden>
        <button class="attach" type="button">添付</button>
        <input id="reply-files" type="file" multiple hidden>
        <button class="attach-file" type="button">ファイル</button>
        <div class="comment-media-preview hidden"></div>
        <button class="comment-submit-btn" type="button">送信</button>
      </div>
      <p role="status"></p>
    </div>`;
    const status = parent.querySelector('p')!;
    bindCommentComposer({
      input: parent.querySelector('textarea')!, picker: parent.querySelector('#reply-media')!,
      attach: parent.querySelector('button.attach')!, preview: parent.querySelector('.comment-media-preview')!,
      filePicker: parent.querySelector('#reply-files')!, attachFile: parent.querySelector('button.attach-file')!,
      submit: parent.querySelector('.comment-submit-btn')!,
      authorId: 'viewer', postId: 'post-1', postAuthorId: 'owner',
      getParent: () => ({ id: 'nested-parent', userId: 'owner' }),
      onSaved: comment => { status.textContent = comment.id; },
      onError: message => { status.textContent = message; },
    });
  });
  await mountComposer();
  const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=', 'base64');
  const picker = page.locator('#reply-media');
  const image = (name: string) => ({ name, mimeType: 'image/png', buffer: data });
  const document = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('retained attachment') };
  await picker.setInputFiles([image('一枚目'), image('削除.png'), image('三枚目.png')]);
  await page.locator('#reply-files').setInputFiles(document);
  await page.getByRole('button', { name: '削除 削除.png' }).click();
  await expect(page.locator('.comment-media-preview img')).toHaveCount(2);
  await page.locator('textarea').fill('ネストされた返信');
  await page.getByRole('button', { name: '送信' }).click();
  await expect(page.getByRole('status')).toHaveText('コメント投稿に失敗しました');
  await expect(page.locator('[data-comment-count-for="post-1"]')).toHaveText('8');
  await page.reload();
  await mountComposer();
  await expect(page.locator('textarea')).toHaveValue('ネストされた返信');
  await expect(page.locator('.comment-media-preview img')).toHaveCount(2);
  await page.getByRole('button', { name: '送信' }).click();
  await expect(page.getByRole('status')).toHaveText('saved-reply');
  await expect(page.locator('[data-comment-count-for="post-1"]')).toHaveText('9');
  await expect(page.locator('textarea')).toHaveValue('');
  await expect(page.locator('.comment-media-preview img')).toHaveCount(0);
  expect(saves).toBe(3);
  expect(requestIds[0]).toBe(requestIds[1]);
  expect(requestIds[2]).not.toBe(requestIds[1]);
  expect(payload).toMatchObject({ postId: 'post-1', parentId: 'nested-parent', text: 'ネストされた返信', attachments: [
    { name: '一枚目', storagePath: expect.stringMatching(/^comment-media\/viewer\/post-1\/[^/]+\/attachment_.+\.png$/) },
    { name: '三枚目.png' },
    { name: 'notes.txt', storagePath: expect.stringMatching(/^comment-media\/viewer\/post-1\/[^/]+\/attachment_.+\.txt$/) },
  ] });
});


test('draft edit, save and discard use distinct choices and discarded media is removed from IndexedDB', async ({ page }) => {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  await page.goto('/tests/browser/');
  await page.evaluate(async () => {
    const { chooseDraftAction } = await import('/src/modalInteractions.ts');
    const { saveDraftMedia, deleteDraftMedia, readDraftMedia } = await import('/src/postDraftMedia.ts');
    const first = new File(['image'], 'draft.png', { type: 'image/png' });
    await saveDraftMedia('draft-owner', 'draft-id', { images: [first], video: null });
    const button = document.createElement('button');
    button.textContent = '閉じる';
    const status = document.createElement('output');
    document.body.append(button, status);
    button.addEventListener('click', async () => {
      const action = await chooseDraftAction();
      if (action === 'discard') await deleteDraftMedia('draft-owner', 'draft-id');
      const media = await readDraftMedia('draft-owner', 'draft-id');
      status.textContent = action + ':' + (media?.images[0]?.name || '');
    });
  });
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '編集を続ける' }).click();
  await expect(page.locator('output')).toHaveText('continue:draft.png');
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '下書き保存', exact: true }).click();
  await expect(page.locator('output')).toHaveText('save:draft.png');
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '破棄', exact: true }).click();
  await expect(page.locator('output')).toHaveText('discard:');
});


test('runs bounded WebP conversions in real workers and keeps each result with its source', async ({ page }) => {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  await page.goto('/tests/browser/');
  const results = await page.evaluate(async () => {
    const { prepareImageOffThread } = await import('/src/imagePreview.ts');
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 });
    const files = await Promise.all([1200, 1800, 1500].map(async width => {
      const canvas = new OffscreenCanvas(width, 900);
      const drawing = canvas.getContext('2d')!;
      for (let x = 0; x < width; x += 20) {
        drawing.fillStyle = 'hsl(' + (x * 7 % 360) + ' 80% 45%)';
        drawing.fillRect(x, 0, 20, 900);
      }
      return new File([await canvas.convertToBlob({ type: 'image/png' })], width + '.png', { type: 'image/png' });
    }));
    const workers = new Set<Worker>();
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data) {
      workers.add(this);
      return post.call(this, data, []);
    };
    try {
      const prepare = (file: File) => prepareImageOffThread(file, 800, 0.76);
      const sequentialStart = performance.now();
      for (const file of files) await prepare(file);
      const sequentialMs = Math.round(performance.now() - sequentialStart);
      const sequentialWorkerCount = workers.size;
      workers.clear();
      const parallelStart = performance.now();
      const converted = await Promise.all(files.map(prepare));
      return {
        sequentialWorkerCount,
        parallelWorkerCount: workers.size,
        sequentialMs,
        parallelMs: Math.round(performance.now() - parallelStart),
        images: converted.map(result => result && [result.width, result.height, result.blob?.type]),
      };
    } finally {
      Worker.prototype.postMessage = post;
    }
  });
  console.log(JSON.stringify({ previewSequentialMs: results.sequentialMs, previewParallelMs: results.parallelMs }));
  expect(results.sequentialWorkerCount).toBe(1);
  expect(results.parallelWorkerCount).toBe(2);
  expect(results.images).toEqual([[1200, 900, 'image/webp'], [1800, 900, 'image/webp'], [1500, 900, 'image/webp']]);
});


test('uses Connect dialogs and toast actions for confirmation, cancellation and retry', async ({ page }) => {
  await page.route('**/api/test/bootstrap', route => route.fulfill({ json: { profile: null, posts: [] } }));
  await page.goto('/tests/browser/');
  await page.evaluate(async () => {
    const { confirmAppAction } = await import('/src/modalInteractions.ts');
    const { showAppToast } = await import('/src/appToast.ts');
    const trigger = document.createElement('button');
    trigger.textContent = '消去を確認';
    const result = document.createElement('output');
    result.id = 'confirmation-result';
    trigger.addEventListener('click', async () => {
      result.textContent = await confirmAppAction('この項目を削除しますか？', '削除') ? 'confirmed' : 'cancelled';
      if (result.textContent === 'confirmed') showAppToast('操作を再試行できます', 'error', {
        label: '再試行', onClick: () => { result.textContent = 'retried'; },
      });
    });
    document.body.append(trigger, result);
  });
  const trigger = page.getByRole('button', { name: '消去を確認' });
  const dialog = page.getByRole('dialog', { name: 'この項目を削除しますか？' });
  await trigger.click();
  await expect(dialog.getByRole('button', { name: 'キャンセル' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#confirmation-result')).toHaveText('cancelled');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole('button', { name: '削除' }).click();
  await expect(page.locator('#confirmation-result')).toHaveText('confirmed');
  await page.getByRole('button', { name: '再試行' }).click();
  await expect(page.locator('#confirmation-result')).toHaveText('retried');
  await expect(page.locator('.app-toast')).toHaveCount(0);
});
