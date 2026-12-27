import { expect, test } from '@playwright/test';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build } from 'vite';

let output: string;

test.beforeAll(async () => {
  output = await mkdtemp(join(tmpdir(), 'connect-pwa-'));
  await build({
    configFile: 'vite.config.vercel-connect.ts',
    logLevel: 'error',
    define: {
      'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('connect-playwright-fixture-key'),
      'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify('demo-connect-playwright'),
    },
    build: { outDir: output },
  });
});

test.afterAll(async () => {
  if (output) await rm(output, { recursive: true, force: true });
});

test('the built PWA starts offline, keeps its theme and updates after open tabs close', async ({ context, page }, testInfo) => {
  const builtWorker = await readFile(join(output, 'sw.js'), 'utf8');
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  let worker = builtWorker;
  let disconnected = false;
  const server = createServer(async (request, response) => {
    if (disconnected) { response.destroy(); return; }
    const path = new URL(request.url!, 'http://localhost').pathname;
    if (path === '/api/content') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ posts: [], cursor: null }));
      return;
    }
    if (path === '/sw.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(worker);
      return;
    }
    const name = path === '/' ? '/index.html' : path;
    const type = mime[extname(name) as keyof typeof mime];
    if (!type || !/^\/(?:assets\/)?[\w.-]+$/.test(name)) { response.writeHead(404).end(); return; }
    try {
      const file = await readFile(join(output, name));
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(file);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('PWA fixture did not bind a port');
  const origin = `http://127.0.0.1:${address.port}`;
  const start = `${origin}/#/feed`;
  const selector = 'connect-offline-shell-';
  try {
    await page.goto(start);
    await expect(page.locator('.feed-tabs')).toBeVisible();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const second = await context.newPage();
    await second.goto(start);
    await second.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.evaluate(() => localStorage.setItem('draft-fixture', 'keep this draft'));
    await page.locator('#theme-toggle-btn').click();
    const firstName = await page.evaluate(async prefix => (await caches.keys()).find(name => name.startsWith(prefix)), selector);
    expect(firstName).toMatch(/^connect-offline-shell-[a-f0-9]{16}$/);
    await page.evaluate(() => caches.open('unrelated-fixture'));

    worker = builtWorker.replace(/"version":"[a-f0-9]{16}"/, '"version":"1234567890abcdef"');
    disconnected = true;
    await page.evaluate(async () => { const registration = await navigator.serviceWorker.ready; await registration.update().catch(() => undefined); });
    expect(await page.evaluate(async () => (await navigator.serviceWorker.ready).waiting)).toBeNull();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'オフラインです' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#theme-toggle-btn')).toHaveAttribute('aria-checked', 'true');
    await page.evaluate(async name => { const cache = await caches.open(name!); await cache.delete('/__connect-offline-shell'); }, firstName);
    await page.reload();
    await expect(page.locator('#theme-toggle-btn')).toHaveAttribute('aria-checked', 'true');
    await page.locator('#theme-toggle-btn').click();
    await expect(second.locator('#theme-toggle-btn')).toHaveAttribute('aria-checked', 'false');
    await page.screenshot({ path: testInfo.outputPath('offline-shell.png') });

    disconnected = false;
    await page.getByRole('button', { name: '再接続を試す' }).click();
    await expect(page.locator('.feed-tabs')).toBeVisible();
    await page.evaluate(async () => { const registration = await navigator.serviceWorker.ready; await registration.update(); });
    await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).waiting);
    expect(await page.evaluate(() => localStorage.getItem('draft-fixture'))).toBe('keep this draft');
    await second.close();
    await page.close();

    const reopened = await context.newPage();
    await reopened.goto(start);
    await reopened.waitForFunction(async prefix => (await caches.keys()).filter(name => name.startsWith(prefix)).join() === `${prefix}1234567890abcdef`, selector);
    expect(await reopened.evaluate(() => caches.has('unrelated-fixture'))).toBe(true);
    disconnected = true;
    await reopened.reload();
    await expect(reopened.getByRole('heading', { name: 'オフラインです' })).toBeVisible();
    await expect(reopened.locator('#theme-toggle-btn')).toHaveAttribute('aria-checked', 'false');
    expect(await reopened.evaluate(() => localStorage.getItem('draft-fixture'))).toBe('keep this draft');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
