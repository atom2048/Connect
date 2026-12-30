const DEFAULT_URL = '/#/notifications';
const LEGACY_NOTIFICATION_TYPES = new Set([
  'dm', 'story_reply', 'space_start', 'space_end',
  'space_speaker_request', 'space_speaker_approved', 'space_speaker_removed',
]);
const ACTIVE_NOTIFICATION_TYPES = new Set([
  'like', 'comment', 'reply', 'repost',
]);
const OFFLINE_PAGE = `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>オフライン | Connect</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0; background: #f5f5f7; color: #1d1d1f; }
  main { max-width: 32rem; margin: 15svh auto 0; padding: 24px; }
  h1 { font-size: 1.5rem; }
  p { line-height: 1.6; }
  button { min-height: 48px; border: 0; border-radius: 999px; padding-inline: 24px;
    background: #005fc7; color: white; font: inherit; cursor: pointer; }
  button:focus-visible { outline: 2px solid #005fc7; outline-offset: 3px; }
  @media (prefers-color-scheme: dark) {
    body { background: #1d1d1f; color: #eeedf1; }
    button { background: #aacaff; color: #002f63; }
    button:focus-visible { outline-color: #aacaff; }
  }
</style>
<main>
  <h1>Connect はオフラインです</h1>
  <p>インターネット接続を確認して、ページを再読み込みしてください。</p>
  <button type="button" id="retry">再読み込み</button>
</main>
<script>document.getElementById('retry').addEventListener('click', () => location.reload());</script>
</html>`;

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/(api|media)(\/|$)/.test(url.pathname)) return;

  event.respondWith(fetch(request).catch(() => new Response(OFFLINE_PAGE, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-iLjpQ0/ib5tGKuH9P3muAayt4wAsXMZs1k99Rm4TBrs='; base-uri 'none'; frame-ancestors 'none'",
    },
  })));
});

function safeNotificationUrl(value) {
  try {
    const url = new URL(value || DEFAULT_URL, self.location.origin);
    return url.origin === self.location.origin ? url.href : new URL(DEFAULT_URL, self.location.origin).href;
  } catch {
    return new URL(DEFAULT_URL, self.location.origin).href;
  }
}

function logPushDiagnostic(level, payload, stage, failureReason = null, pushResponseStatus = null) {
  if (typeof console === 'undefined' || typeof console[level] !== 'function') return;
  const notificationType = typeof payload?.type === 'string' && payload.type.length <= 64 ? payload.type : 'unknown';
  const recipientId = typeof payload?.recipientId === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(payload.recipientId)
    ? payload.recipientId
    : null;
  console[level]('[Connect push]', {
    stage,
    notificationType,
    recipientId,
    subscriptionStatus: stage === 'push_received' || stage === 'show_notification' ? 'active' : 'not_observed',
    pushResponseStatus: Number.isFinite(Number(pushResponseStatus)) && Number(pushResponseStatus) > 0
      ? Number(pushResponseStatus)
      : null,
    failureReason,
  });
}

self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {
    payload = {};
    logPushDiagnostic('error', payload, 'parse_payload', 'push_payload_parse_failed');
  }
  const payloadVersion = Number(payload.payloadVersion || 0);
  // Missing version is the legacy payload shape and remains readable during
  // the worker rollout. Explicit unknown versions fall back safely.
  const supportedPayload = payloadVersion === 0 || payloadVersion === 1;
  const payloadType = typeof payload.type === 'string' ? payload.type : '';
  // New legacy/unknown pushes are intentionally silent. This prevents an
  // already-deployed old worker from creating a fresh DM affordance after the
  // feature has been retired.
  if (LEGACY_NOTIFICATION_TYPES.has(payloadType) || !ACTIVE_NOTIFICATION_TYPES.has(payloadType)) {
    logPushDiagnostic('warn', payload, 'validate_payload', 'unsupported_notification_type');
    event.waitUntil(Promise.resolve());
    return;
  }
  const url = supportedPayload ? safeNotificationUrl(payload.deepLink || payload.url) : new URL(DEFAULT_URL, self.location.origin).href;
  const notificationId = typeof payload.notificationId === 'string' ? payload.notificationId : '';
  logPushDiagnostic('info', payload, 'push_received');
  const showNotification = Promise.resolve().then(() => self.registration.showNotification(supportedPayload ? (payload.title || 'Connect') : 'Connect', {
    body: supportedPayload ? (payload.body || '新しい通知があります') : '新しい通知があります',
    icon: payload.icon || '/connect-icon-192.png',
    badge: payload.badge || '/connect-icon-192.png',
    tag: notificationId ? `connect-notification-${notificationId}` : (payload.tag || 'connect-notification'),
    renotify: false,
    timestamp: Number(payload.timestamp) || Date.now(),
    data: {
      url,
      deepLink: url,
      payloadVersion,
      notificationId,
      type: payloadType,
      targetId: supportedPayload ? (payload.targetId || '') : '',
      recipientId: typeof payload.recipientId === 'string' ? payload.recipientId : '',
    },
  })).catch(() => {
    logPushDiagnostic('error', payload, 'show_notification', 'show_notification_failed');
    throw new Error('show_notification_failed');
  });
  event.waitUntil(showNotification);
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const notificationType = event.notification.data?.type || '';
  // A legacy DM/story-reply notification may still exist on a device from an
  // older service worker. Close it without opening any application route.
  if (LEGACY_NOTIFICATION_TYPES.has(notificationType)) {
    event.waitUntil(Promise.resolve());
    return;
  }
  const targetUrl = safeNotificationUrl(event.notification.data?.deepLink || event.notification.data?.url);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      try {
        if ('navigate' in client) await client.navigate(targetUrl);
        return await client.focus();
      } catch {
        // Try another existing window before opening a new one.
      }
    }
    try {
      return await self.clients.openWindow(targetUrl);
    } catch {
      logPushDiagnostic('error', event.notification.data, 'notification_click', 'notification_navigation_failed');
      throw new Error('notification_navigation_failed');
    }
  })());
});

self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    windows.forEach(client => client.postMessage({ type: 'connect-push-subscription-changed' }));
  }));
});
