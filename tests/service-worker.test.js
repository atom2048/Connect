import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

describe('push service worker', () => {
  it('contains push delivery and existing-window deep-link navigation', async () => {
    const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
    expect(source).toContain("addEventListener('push'");
    expect(source).toContain("addEventListener('notificationclick'");
    expect(source).toContain("addEventListener('install'");
    expect(source).toContain("addEventListener('activate'");
    expect(source).toContain("addEventListener('pushsubscriptionchange'");
    expect(source).toContain("type: 'window'");
    expect(source).toContain('client.navigate(targetUrl)');
    expect(source).toContain('clients.openWindow(targetUrl)');
    expect(source).toContain('self.location.origin');
    expect(source).toContain('payload.deepLink || payload.url');
    expect(source).toContain('self.clients.claim()');
  });

  it('shows a notification and focuses an existing Connect window on its deep link', async () => {
    const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
    const handlers = new Map();
    const shown = [];
    const navigated = [];
    const client = {
      navigate: async url => { navigated.push(url); },
      focus: async () => undefined,
    };
    const self = {
      location: { origin: 'https://connect.test' },
      addEventListener: (type, handler) => handlers.set(type, handler),
      skipWaiting: () => Promise.resolve(),
      clients: {
        claim: () => Promise.resolve(),
        matchAll: async () => [client],
        openWindow: async url => { navigated.push(`opened:${url}`); },
      },
      registration: {
        showNotification: async (title, options) => { shown.push({ title, options }); },
      },
    };
    vm.runInNewContext(source, { self, URL, Date });

    let pushPromise;
    handlers.get('push')({
      data: { json: () => ({ notificationId: 'notification-1', title: 'Connect', body: '山田さんがいいねしました', deepLink: '/#/post/post-1', type: 'like', targetId: 'post-1' }) },
      waitUntil: promise => { pushPromise = promise; },
    });
    await pushPromise;
    expect(shown[0].options.data.deepLink).toBe('https://connect.test/#/post/post-1');
    expect(shown[0].options.data.targetId).toBe('post-1');
    expect(shown[0].options.tag).toBe('connect-notification-notification-1');
    expect(shown[0].options.renotify).toBe(false);

    let clickPromise;
    handlers.get('notificationclick')({
      notification: {
        data: shown[0].options.data,
        close: () => undefined,
      },
      waitUntil: promise => { clickPromise = promise; },
    });
    await clickPromise;
    expect(navigated).toEqual(['https://connect.test/#/post/post-1']);
  });

  it('falls back safely for an unknown payload version', async () => {
    const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
    const handlers = new Map();
    const shown = [];
    const self = {
      location: { origin: 'https://connect.test' },
      addEventListener: (type, handler) => handlers.set(type, handler),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve(), matchAll: async () => [], openWindow: async () => undefined },
      registration: { showNotification: async (title, options) => { shown.push({ title, options }); } },
    };
    vm.runInNewContext(source, { self, URL, Date });
    let pushPromise;
    handlers.get('push')({
      data: { json: () => ({ payloadVersion: 99, title: '偽のタイトル', body: '偽の本文', deepLink: '/#/post/private' }) },
      waitUntil: promise => { pushPromise = promise; },
    });
    await pushPromise;
    expect(shown).toHaveLength(0);
  });

  it('logs showNotification failures with safe delivery context and no raw error detail', async () => {
    const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
    const handlers = new Map();
    const errors = [];
    const self = {
      location: { origin: 'https://connect.test' },
      addEventListener: (type, handler) => handlers.set(type, handler),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve(), matchAll: async () => [], openWindow: async () => undefined },
      registration: { showNotification: async () => { throw new Error('sensitive provider response'); } },
    };
    const consoleMock = {
      info: () => undefined,
      warn: () => undefined,
      error: (...args) => errors.push(args),
    };
    vm.runInNewContext(source, { self, URL, Date, console: consoleMock });

    let pushPromise;
    handlers.get('push')({
      data: { json: () => ({ notificationId: 'notification-1', type: 'reply', recipientId: 'recipient-b', postId: 'post-1' }) },
      waitUntil: promise => { pushPromise = promise; },
    });
    await expect(pushPromise).rejects.toThrow('show_notification_failed');
    expect(errors[0][1]).toMatchObject({
      stage: 'show_notification',
      notificationType: 'reply',
      recipientId: 'recipient-b',
      subscriptionStatus: 'active',
      pushResponseStatus: null,
      failureReason: 'show_notification_failed',
    });
    expect(JSON.stringify(errors)).not.toContain('sensitive provider response');
  });
});

describe('service worker offline navigation', () => {
  async function loadFetchHandler(fetch) {
    const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
    const handlers = new Map();
    const self = {
      location: { origin: 'https://connect.test' },
      addEventListener: (type, handler) => handlers.set(type, handler),
    };
    vm.runInNewContext(source, { self, URL, Response, fetch });
    return handlers.get('fetch');
  }

  it('preserves the live navigation response and serves a static page on network failure', async () => {
    const request = { method: 'GET', mode: 'navigate', url: 'https://connect.test/' };
    const liveResponse = new Response('Connect');
    const online = await loadFetchHandler(async input => {
      expect(input).toBe(request);
      return liveResponse;
    });
    let onlineResult;
    online({ request, respondWith: value => { onlineResult = value; } });
    expect(await onlineResult).toBe(liveResponse);

    const offline = await loadFetchHandler(async () => { throw new TypeError('offline'); });
    let offlineResult;
    offline({ request, respondWith: value => { offlineResult = value; } });
    const fallback = await offlineResult;
    expect(fallback.status).toBe(503);
    expect(fallback.headers.get('cache-control')).toBe('no-store');
    const markup = await fallback.text();
    expect(markup).toContain('Connect はオフラインです');
    const script = /<script>(.*?)<\/script>/.exec(markup)[1];
    const hash = createHash('sha256').update(script).digest('base64');
    expect(fallback.headers.get('content-security-policy')).toContain(`'sha256-${hash}'`);
  });

  it('leaves API, media, writes, and external requests to the browser', async () => {
    const fetchHandler = await loadFetchHandler(() => { throw new Error('Unexpected fetch'); });
    const requests = [
      { method: 'GET', mode: 'navigate', url: 'https://connect.test/api/content' },
      { method: 'GET', mode: 'navigate', url: 'https://connect.test/media/post.png' },
      { method: 'GET', mode: 'same-origin', url: 'https://connect.test/assets/app.js' },
      { method: 'POST', mode: 'navigate', url: 'https://connect.test/' },
      { method: 'GET', mode: 'navigate', url: 'https://example.test/' },
    ];
    for (const request of requests) {
      fetchHandler({ request, respondWith: () => { throw new Error('Unexpected interception'); } });
    }
  });
});
