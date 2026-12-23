import { visibilityPredicate, type QueryContext } from './lib';

const COMMENT_MEDIA_PATH = /^d1-comment-media\/([A-Za-z0-9_-]{1,160})\/([A-Za-z0-9_-]{1,160})\/([A-Za-z0-9_-]{1,160})\/(image_[A-Za-z0-9_-]{1,80}\.[a-z0-9]{1,8})$/;
export const COMMENT_IMAGE_MAX_BYTES = 15 * 1024 * 1024;
export const COMMENT_IMAGES_MAX = 10;
const COMMENT_UPLOAD_LIFETIME_MS = 24 * 60 * 60 * 1000;
const TYPES = new Set(['image/avif', 'image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/bmp', 'image/heic', 'image/heif']);

export type CommentImage = { key: string; url: string; kind: 'image'; mimeType: string; size: number };
export function isCommentImageType(value: string): boolean {
  return TYPES.has(value);
}

export function parseD1CommentMediaKey(key: string) {
  const match = COMMENT_MEDIA_PATH.exec(key);
  return match ? { ownerId: match[1], postId: match[2], commentId: match[3] } : null;
}

export function commentAuthorPredicate(viewerId: string | null, alias = 'c') {
  return viewerId ? {
    sql: `AND NOT EXISTS (SELECT 1 FROM blocks bl WHERE (bl.blocker_id=? AND bl.blocked_id=${alias}.author_id) OR (bl.blocker_id=${alias}.author_id AND bl.blocked_id=?))`,
    bindings: [viewerId, viewerId],
  } : { sql: '', bindings: [] };
}

export async function canReadD1CommentMedia(db: D1Database, viewerId: string | null, key: string) {
  const scope = parseD1CommentMediaKey(key);
  if (!scope) return false;
  const visibility = visibilityPredicate(viewerId);
  const blocks = commentAuthorPredicate(viewerId);
  return Boolean(await db.prepare(`SELECT c.id FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.id=? AND c.post_id=? AND c.author_id=? AND c.deleted_at IS NULL AND p.content_source='local' AND ${visibility.sql} ${blocks.sql}
    AND EXISTS (SELECT 1 FROM json_each(c.media_json) item WHERE json_extract(item.value, '$.key')=?)`)
    .bind(scope.commentId, scope.postId, scope.ownerId, ...visibility.bindings, ...blocks.bindings, key).first());
}

export async function readCommentImages(bucket: R2Bucket | undefined, keys: string[], now: number): Promise<CommentImage[] | null> {
  if (!keys.length) return [];
  if (!bucket) return null;
  const objects = await Promise.all(keys.map(key => bucket.head(key)));
  const images: CommentImage[] = [];
  for (const [index, object] of objects.entries()) {
    if (!object || object.size <= 0 || object.size > COMMENT_IMAGE_MAX_BYTES
      || now - object.uploaded.getTime() > COMMENT_UPLOAD_LIFETIME_MS) return null;
    const mimeType = object.httpMetadata?.contentType || '';
    if (!isCommentImageType(mimeType)) return null;
    const key = keys[index];
    images.push({ key, url: '/media/' + key, kind: 'image', mimeType, size: object.size });
  }
  return images;
}

export async function getD1CommentPost(ctx: QueryContext, viewerId: string, postId: string) {
  const visibility = visibilityPredicate(viewerId);
  return ctx.db.prepare(`SELECT p.id, CASE WHEN p.content_source='local' THEN 'd1' ELSE 'firestore' END AS backend
    FROM posts p WHERE p.id=? AND ${visibility.sql}`)
    .bind(postId, ...visibility.bindings).first<{ id: string; backend: 'd1' | 'firestore' }>();
}


// Writers accept only uploads under 24 hours old. The extra day allows any
// already validated request to finish before an unreferenced object is removed.
export async function sweepD1CommentMedia(db: D1Database, bucket: R2Bucket, now: number) {
  const state = await db.prepare('SELECT cursor FROM comment_media_sweep WHERE id=1').first<{ cursor: string }>();
  const page = await bucket.list({ prefix: 'd1-comment-media/', limit: 100, cursor: state?.cursor || undefined });
  const expired = page.objects.flatMap(object => {
    const scope = parseD1CommentMediaKey(object.key);
    return scope && now - object.uploaded.getTime() > 2 * COMMENT_UPLOAD_LIFETIME_MS ? [{ key: object.key, id: scope.commentId }] : [];
  });
  if (expired.length) {
    const ids = [...new Set(expired.map(item => item.id))];
    const entries = await db.prepare(`SELECT json_extract(item.value, '$.key') AS key FROM comments c
      JOIN json_each(c.media_json) item WHERE c.id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids).all<{ key: string }>();
    const retained = new Set(entries.results.map(item => item.key));
    const abandoned = expired.filter(item => !retained.has(item.key)).map(item => item.key);
    if (abandoned.length) await bucket.delete(abandoned);
  }
  await db.prepare('INSERT INTO comment_media_sweep(id,cursor) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor')
    .bind(page.truncated ? page.cursor : '').run();
}
