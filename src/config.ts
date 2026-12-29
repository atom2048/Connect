export const APP_NAME = 'Connect' as const;
export const APP_LOGO_MARK = 'C' as const;
export const APP_ICON_PATH = '/connect-icon-192.png' as const;
export const LEGACY_CONNECT_ORIGIN = 'https://sns-app-ashen.vercel.app';
export const OFFICIAL_CONNECT_ORIGIN = 'https://connect.yunedia.com';

export function shareOrigin(currentOrigin = window.location.origin): string {
  return currentOrigin === LEGACY_CONNECT_ORIGIN ? OFFICIAL_CONNECT_ORIGIN : currentOrigin;
}

export function postShareUrl(postId: string): string {
  return new URL(`/#/post/${encodeURIComponent(postId)}`, shareOrigin()).href;
}
