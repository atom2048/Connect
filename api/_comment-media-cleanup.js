import { timingSafeEqual } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';

const managedPostId = /^p-[a-f0-9]{64}(?:-r[1-9][0-9]{0,12})?-0$/;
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
    const type = req.body?.type || 'comment';
    const isPost = type === 'post';
    const idField = isPost ? 'postId' : 'commentId';
    const candidates = req.body?.candidates;
    if ((type !== 'comment' && !isPost) || !Array.isArray(candidates) || candidates.length < 1 || candidates.length > 32
      || !candidates.every(item => validId(item?.ownerId) && validId(item?.[idField]) && (!isPost || managedPostId.test(item[idField])))) {
      return res.status(422).json({ error: 'invalid_candidates' });
    }
    const unique = [...new Map(candidates.map(item => [item.ownerId + '/' + item[idField], {
      ownerId: item.ownerId, [idField]: item[idField],
    }])).values()];
    try {
      const abandoned = await db.runTransaction(async tx => {
        const ids = [...new Set(unique.map(item => item[idField]))];
        const collections = isPost ? ['posts', 'scheduledPosts'] : ['comments'];
        const documents = await tx.getAll(...collections.flatMap(name => ids.map(id => db.collection(name).doc(id))));
        const live = new Set(documents.filter(doc => doc.exists).map(doc => doc.id));
        const missing = unique.filter(item => !live.has(item[idField]));
        const markerPath = isPost ? 'retiredPostMedia' : 'retiredCommentMedia';
        const markers = missing.map(item => db.collection('users').doc(item.ownerId).collection(markerPath).doc(item[idField]));
        const existing = isPost && markers.length ? await tx.getAll(...markers) : [];
        for (const [index, marker] of markers.entries()) {
          // A post retry derives the same replacement ID from this immutable timestamp.
          if (!existing[index]?.exists) tx.set(marker, { retiredAt: FieldValue.serverTimestamp() }, { merge: true });
        }
        return missing;
      });
      return res.status(200).json({ abandoned });
    } catch (error) {
      console.error('comment_media_cleanup_failed', { code: error?.code || 'unknown' });
      return res.status(503).json({ error: 'cleanup_unavailable' });
    }
  };
}
