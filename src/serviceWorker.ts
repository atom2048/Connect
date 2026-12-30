/** Register application caching without requesting notification permission. */
export async function registerConnectServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) throw new Error('Service Worker unsupported');
  return navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
}

export function bindPushServiceWorkerMessages(onSubscriptionChanged: () => void): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'connect-push-subscription-changed') onSubscriptionChanged();
  });
}
