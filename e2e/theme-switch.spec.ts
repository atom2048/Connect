import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const logo = fileURLToPath(new URL('../public/connect-icon-192.png', import.meta.url));
const clip = fileURLToPath(new URL('./fixtures/theme-playback.webm', import.meta.url));
const profile = { uid: 'theme-viewer', username: 'theme_viewer', displayName: 'Theme Viewer' };
const morphDuration = 944;

async function openFeed(page: Page, signedIn = false): Promise<void> {
  await page.route('**/connect-icon-192.png', route => route.fulfill({ path: logo }));
  await page.route('**/media/theme-playback.webm', route => route.fulfill({ path: clip, contentType: 'video/webm' }));
  await page.route('https://firestore.googleapis.com/**', route => route.fulfill({ status: 403 }));
  await page.route('**/api/profiles/*', route => route.fulfill({ json: { profile } }));
  await page.route('**/api/content', route => route.fulfill({ json: {
    cursor: null,
    posts: Array.from({ length: 10 }, (_, index) => ({
      id: `theme-post-${index}`,
      userId: profile.uid,
      text: `Theme test post ${index}`,
      visibility: 'public',
      createdAt: { seconds: 1735689600 - index, nanoseconds: 0 },
      ...(index === 0 && { videoURL: '/media/theme-playback.webm' }),
    })),
  } }));
  if (signedIn) {
    // Stand in for Firebase session restoration while mounting the real shell and settings route.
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
  }
  await page.goto('/legacy/#/feed');
  await expect(page.getByText('Theme test post 0', { exact: true })).toBeVisible();
  await expect(page.locator('#initial-load-gate')).toHaveCount(0);
}

const control = (page: Page) => page.locator('#header').getByRole('switch');
const playhead = (page: Page) => control(page).evaluate(button => (button as HTMLElement).style.getPropertyValue('--theme-dark'));

test.use({ colorScheme: 'light', locale: 'ja-JP', deviceScaleFactor: 2 });

test('keeps the feed inset aligned with the bottom navigation across route and size changes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFeed(page);

  const nav = page.locator('#bottom-nav');
  const inset = () => page.evaluate(() => Number.parseFloat(
    document.documentElement.style.getPropertyValue('--bottom-nav-content-inset'),
  ));
  const expected = () => nav.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return Math.ceil(rect.height + Math.max(0, window.innerHeight - rect.bottom) + 24);
  });
  await expect(nav).toBeVisible();
  await expect.poll(inset).toBe(await expected());

  await page.evaluate(() => { window.location.hash = '#/login'; });
  await expect(nav).toBeHidden();
  await expect.poll(inset).toBe(0);

  await page.evaluate(() => { window.location.hash = '#/feed'; });
  await expect(nav).toBeVisible();
  await expect.poll(inset).toBe(await expected());

  await nav.evaluate(element => { (element as HTMLElement).style.height = '90px'; });
  await page.setViewportSize({ width: 412, height: 760 });
  await expect.poll(inset).toBe(await expected());
});

test('the real header renders the same SVG geometry at each checkpoint in both directions', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFeed(page, true);
  const button = control(page);
  const root = page.locator('html');
  const geometry = () => button.locator('[data-theme-occluder]').first().evaluate(circle =>
    ['cx', 'cy', 'r'].map(attribute => Number(Number(circle.getAttribute(attribute)).toFixed(6))));
  const initial = await geometry();
  expect(initial).toEqual([22, 2, 5.25]);

  // Advance only animation frames so every saved image lands on an exact playhead checkpoint.
  await page.evaluate(() => {
    let now = performance.now();
    let id = 0;
    const queued = new Map<number, FrameRequestCallback>();
    performance.now = () => now;
    window.requestAnimationFrame = callback => { queued.set(++id, callback); return id; };
    window.cancelAnimationFrame = frame => { queued.delete(frame); };
    Object.assign(window, { advanceThemeFrame(ms: number) {
      now += ms;
      const callbacks = [...queued.values()];
      queued.clear();
      callbacks.forEach(callback => callback(now));
    } });
  });
  const step = (fraction: number) => page.evaluate(ms => {
    (window as Window & { advanceThemeFrame(ms: number): void }).advanceThemeFrame(ms);
  }, fraction * morphDuration);
  const screenshot = async (name: string) => {
    await page.locator('#header').screenshot({ path: testInfo.outputPath(`${name}.png`), animations: 'disabled' });
  };

  await screenshot('light-000');
  await button.evaluate(element => (element as HTMLButtonElement).click());
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(button).toHaveAttribute('aria-checked', 'true');
  expect(await playhead(page)).toBe('0%');

  const frames = [];
  for (const percent of [25, 50, 75, 100]) {
    await step(.25);
    frames.push(await geometry());
    expect(await playhead(page)).toBe(`${percent}%`);
    await screenshot(`dark-${String(percent).padStart(3, '0')}`);
  }
  expect(frames[1]).toEqual([12, 12, 5.37]);
  expect(frames[3]).toEqual([15.6, 9.2, 6.7]);

  await button.evaluate(element => (element as HTMLButtonElement).click());
  await expect(root).toHaveAttribute('data-theme', 'light');
  for (const [index, percent] of [75, 50, 25, 0].entries()) {
    await step(.25);
    expect(await geometry()).toEqual([initial, ...frames][3 - index]);
    await screenshot(`light-${String(percent).padStart(3, '0')}${percent === 0 ? '-restored' : ''}`);
  }
  expect(await playhead(page)).toBe('0%');

  for (const fraction of [.05, .5, .95]) {
    await button.evaluate(element => (element as HTMLButtonElement).click());
    await step(fraction);
    const atReversal = await playhead(page);
    expect(parseFloat(atReversal)).toBeCloseTo(100 * fraction);
    await button.evaluate(element => (element as HTMLButtonElement).click());
    expect(await playhead(page)).toBe(atReversal);
    await step(fraction + .001);
    expect(await playhead(page)).toBe('0%');
  }
});

test('rapid input, keyboard, reload and settings preserve the feed and video', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openFeed(page, true);
  const button = control(page);
  const root = page.locator('html');
  await expect(button).toHaveAccessibleName('ダークモード');
  const videoPost = page.locator('.post-card[data-post-id="theme-post-0"]');
  const video = videoPost.locator('video');
  await videoPost.getByRole('button', { name: '動画を再生' }).click();
  await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0)).toBe(true);
  await video.evaluate(element => {
    element.addEventListener('pause', () => { element.dataset.playbackInterrupted = 'true'; }, { once: true });
  });
  await page.evaluate(() => scrollTo(0, 120));
  const scroll = await page.evaluate(() => scrollY);
  expect(scroll).toBeGreaterThan(0);
  const card = await videoPost.elementHandle();
  const feedRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/content') feedRequests.push(request.url());
  });
  await page.locator('#header .header-logo').focus();
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect.poll(async () => parseFloat(await playhead(page))).toBeGreaterThan(10);
  await page.keyboard.press('Space');
  await expect(root).toHaveAttribute('data-theme', 'light');
  expect(await playhead(page)).not.toBe('100%');
  await button.click({ clickCount: 3, delay: 15 });
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => playhead(page)).toBe('100%');
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
  expect(await card!.evaluate(element => element.isConnected)).toBe(true);
  expect(await video.evaluate(element => !element.paused && !element.dataset.playbackInterrupted)).toBe(true);
  expect(feedRequests).toEqual([]);
  await page.locator('#header').screenshot({ path: testInfo.outputPath('header-desktop-dark.png'), animations: 'disabled' });

  await page.reload();
  await expect(button).toHaveAttribute('aria-checked', 'true');
  expect(await playhead(page)).toBe('100%');
  await page.locator('#header a[href="#/settings"]').click();
  const settings = page.locator('#settings-theme');
  await expect(settings).toHaveAccessibleName('ダークモード');
  await expect(settings).toHaveAttribute('aria-checked', 'true');
  await settings.click();
  await expect(button).toHaveAttribute('aria-checked', 'false');
  await expect(settings.getByText('オフ')).toBeVisible();
  await button.click();
  await expect(settings).toHaveAttribute('aria-checked', 'true');
  await expect(settings.getByText('オン')).toBeVisible();
});

test('a system theme change keeps an open composer and its draft text intact', async ({ page }) => {
  await openFeed(page, true);
  await page.getByRole('button', { name: '新規ポスト' }).click();
  const draft = page.locator('#composer-fullscreen-textarea');
  await draft.fill('入力中の投稿');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(control(page)).toHaveAttribute('aria-checked', 'true');
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('入力中の投稿');
});

test('tabs converge through concurrent writes, navigation, and resetting the preference', async ({ page, context }) => {
  await openFeed(page, true);
  const peer = await context.newPage();
  await openFeed(peer);
  await control(page).click();
  await expect(control(peer)).toHaveAttribute('aria-checked', 'true');
  await expect(peer.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1d1d1f');

  await page.locator('#header a[href="#/settings"]').click();
  const settings = page.locator('#settings-theme');
  await expect(settings).toHaveAttribute('aria-checked', 'true');
  await control(peer).click();
  await expect(settings).toHaveAttribute('aria-checked', 'false');
  await settings.click();
  await page.goBack();
  await expect(control(page)).toHaveAttribute('aria-checked', 'true');
  await page.goForward();
  await expect(settings).toHaveAttribute('aria-checked', 'true');

  await peer.evaluate(() => localStorage.removeItem('connect-theme'));
  await expect(settings).toHaveAttribute('aria-checked', 'false');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(control(page)).toHaveAttribute('aria-checked', 'true');
});

test('a failed write preserves the session choice when the OS theme changes', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'connect-theme') throw new DOMException('Test storage limit', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  });
  await openFeed(page);
  await control(page).click();
  await expect(control(page)).toHaveAttribute('aria-checked', 'true');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => playhead(page)).toBe('100%');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('burst clicks, mid-flight motion preference and visibility changes finish cleanly', async ({ page }) => {
  await openFeed(page);
  const button = control(page);
  for (const [interval, count] of [[50, 20], [100, 50]]) {
    const states = await button.evaluate(async (element: HTMLButtonElement, options) => {
      const observed = [];
      for (let i = 0; i < options.count; i++) {
        element.click();
        observed.push(document.documentElement.dataset.theme);
        await new Promise(resolve => setTimeout(resolve, options.interval));
      }
      return observed;
    }, { interval, count });
    expect(states).toEqual(Array.from({ length: count }, (_, i) => i % 2 ? 'light' : 'dark'));
    await expect.poll(() => playhead(page)).toBe('0%');
  }

  await button.click();
  await expect.poll(async () => parseFloat(await playhead(page))).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => playhead(page)).toBe('100%');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button.click();
  await expect.poll(async () => parseFloat(await playhead(page))).toBeLessThan(100);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await playhead(page)).toBe('0%');
  await expect(button).toHaveAttribute('aria-checked', 'false');
});

test.describe('compact touch layouts with reduced motion', () => {
  test.use({ hasTouch: true, reducedMotion: 'reduce', colorScheme: 'dark' });

  for (const width of [320, 360, 390, 430]) {
    test(`the 44px switch fits and responds immediately at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 780 });
      await openFeed(page, true);
      const button = control(page);
      await expect(button).toHaveAttribute('aria-checked', 'true');
      expect(await playhead(page)).toBe('100%');
      const before = await button.boundingBox();
      expect(before).toMatchObject({ width: 44, height: 44 });
      expect(before!.x + before!.width).toBeLessThanOrEqual(width);
      await button.tap();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      expect(await playhead(page)).toBe('0%');
      expect(await button.boundingBox()).toEqual(before);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.locator('#header').screenshot({ path: testInfo.outputPath(`header-${width}.png`), animations: 'disabled' });
    });
  }
});
