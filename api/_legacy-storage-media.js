const URL_FIELDS = ['imageURL', 'imageURLs', 'videoURL', 'audioURL', 'fileURL'];
const ATTACHMENT_URL_FIELDS = ['url', 'thumbnailUrl', 'previewUrl', 'originalUrl'];

function legacyObject(url, bucket) {
  if (typeof url !== 'string' || url.length > 4096) return '';
  try {
    const parsed = new URL(url);
    const prefix = `/v0/b/${bucket}/o/`;
    if (parsed.origin !== 'https://firebasestorage.googleapis.com' || !parsed.pathname.startsWith(prefix)) return '';
    const path = decodeURIComponent(parsed.pathname.slice(prefix.length));
    const parts = path.split('/');
    return parts.length >= 3 && parts.every(part => part && part !== '.' && part !== '..' && !/[\\\u0000-\u001f]/.test(part)) ? path : '';
  } catch {
    return '';
  }
}

export function referencedLegacyObject(content, bucket, source, namespace) {
  if (!content || !bucket || typeof content.userId !== 'string') return '';
  const path = legacyObject(source, bucket);
  if (!path.startsWith(`${namespace}/${content.userId}/`)) return '';
  const fields = URL_FIELDS.flatMap(field => content[field] ?? []);
  const attachments = Array.isArray(content.attachments) ? content.attachments : [];
  for (const item of attachments) {
    if (item && typeof item === 'object') fields.push(...ATTACHMENT_URL_FIELDS.map(field => item[field]));
  }
  return fields.some(candidate => legacyObject(candidate, bucket) === path) ? path : '';
}
