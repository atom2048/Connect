export function buildProfileQRUrl(userId: string, origin = window.location.origin): string {
  return new URL('/#/profile/' + encodeURIComponent(userId), origin).href;
}

export function profileIdFromQR(value: string, origin = window.location.origin): string | null {
  try {
    const url = new URL(value.trim());
    if (url.origin !== origin || url.pathname !== '/' || url.username || url.password || url.search) return null;
    return /^#\/profile\/([A-Za-z0-9_-]{1,160})$/.exec(url.hash)?.[1] ?? null;
  } catch {
    return null;
  }
}
