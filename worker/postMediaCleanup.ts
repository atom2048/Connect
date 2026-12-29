import { parseManagedPostMediaKey } from './legacyMedia';

const ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export async function sweepFirestorePostMedia(
  db: D1Database, bucket: R2Bucket, now: number, origin: string, secret: string,
) {
  const endpoint = new URL('/api/comment-media-cleanup', origin);
  if (endpoint.protocol !== 'https:' || !secret) throw new Error('post_media_cleanup_not_configured');
  const state = await db.prepare('SELECT post_cursor FROM comment_media_sweep WHERE id=1').first<{ post_cursor: string }>();
  const page = await bucket.list({ prefix: 'posts/', limit: 32, cursor: state?.post_cursor || undefined });
  const expired = page.objects.flatMap(object => {
    const submission = parseManagedPostMediaKey(object.key);
    if (!submission || now - object.uploaded.getTime() <= ORPHAN_GRACE_MS) return [];
    return [{ key: object.key, ...submission }];
  });
  const candidates = [...new Map(expired.map(({ ownerId, postId }) => [ownerId + '/' + postId, { ownerId, postId }])).values()];
  let deleted = 0;
  if (candidates.length) {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'post', candidates }),
    });
    if (!response.ok) throw new Error('post_media_cleanup_verification_failed');
    const { abandoned } = await response.json<{ abandoned: Array<{ ownerId: string; postId: string }> }>();
    if (!Array.isArray(abandoned)) throw new Error('invalid_cleanup_response');
    const retired = new Set(abandoned.map(({ ownerId, postId }) => ownerId + '/' + postId));
    const keys = expired.filter(item => retired.has(item.ownerId + '/' + item.postId)).map(item => item.key);
    if (keys.length) {
      await bucket.delete(keys);
      deleted = keys.length;
    }
  }
  await db.prepare('INSERT INTO comment_media_sweep(id,post_cursor) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET post_cursor=excluded.post_cursor')
    .bind(page.truncated ? page.cursor : '').run();
  return { listed: page.objects.length, eligible: expired.length, deleted };
}
