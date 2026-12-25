import { timingSafeEqual } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);

function authorized(req, secret) {
  const expected = Buffer.from('Bearer ' + (secret || ''));
  const actual = Buffer.from(typeof req.headers.authorization === 'string' ? req.headers.authorization : '');
  return Boolean(secret) && expected.length === actual.length && timingSafeEqual(actual, expected);
}

export function createCommentMediaCleanupHandler(db, secret) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    if (!authorized(req, secret)) return res.status(404).json({ error: 'not_found' });
    const candidates = req.body?.candidates;
    if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > 32
      || !candidates.every(item => validId(item?.ownerId) && validId(item?.commentId))) {
      return res.status(422).json({ error: 'invalid_candidates' });
    }
    const unique = [...new Map(candidates.map(item => [`${item.ownerId}/${item.commentId}`, item])).values()];
    try {
      const abandoned = await db.runTransaction(async tx => {
        const commentIds = [...new Set(unique.map(item => item.commentId))];
        const comments = await tx.getAll(...commentIds.map(id => db.collection('comments').doc(id)));
        const live = new Set(comments.filter(doc => doc.exists).map(doc => doc.id));
        const missing = unique.filter(item => !live.has(item.commentId));
        for (const { ownerId, commentId } of missing) {
          // Deny reusing this submission ID before allowing the Worker to delete its files.
          const marker = db.collection('users').doc(ownerId).collection('retiredCommentMedia').doc(commentId);
          tx.set(marker, { retiredAt: FieldValue.serverTimestamp() }, { merge: true });
        }
        return missing.map(({ ownerId, commentId }) => ({ ownerId, commentId }));
      });
      return res.status(200).json({ abandoned });
    } catch (error) {
      console.error('comment_media_cleanup_failed', { code: error?.code || 'unknown' });
      return res.status(503).json({ error: 'cleanup_unavailable' });
    }
  };
}
