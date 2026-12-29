import { LEGACY_CONNECT_ORIGIN, OFFICIAL_CONNECT_ORIGIN, shareOrigin } from './config.ts';

export function buildProfileQRUrl(userId: string, origin = shareOrigin()): string {
  return new URL('/#/profile/' + encodeURIComponent(userId), origin).href;
}

export function profileIdFromQR(value: string, origin = window.location.origin): string | null {
  try {
    const url = new URL(value.trim());
    const trustedOrigin = [origin, LEGACY_CONNECT_ORIGIN, OFFICIAL_CONNECT_ORIGIN].includes(url.origin);
    if (!trustedOrigin || url.pathname !== '/' || url.username || url.password || url.search) return null;
    return /^#\/profile\/([A-Za-z0-9_-]{1,160})$/.exec(url.hash)?.[1] ?? null;
  } catch {
    return null;
  }
}
