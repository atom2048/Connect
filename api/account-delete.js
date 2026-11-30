import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, adminDb, adminStorage } from './_firebase-admin.js';
import { setApiHeaders, verifyFirebaseUser } from './_auth.js';
import {
  AccountDeletionError,
  STORAGE_PREFIXES,
  executeFirebaseAccountDeletion,
  scrubPollVotes,
  validateDeletionRequest,
} from './_account-deletion-core.js';

/**
 * POST /api/account-delete  { confirmation: string }
 *
 * Firebase-side account deletion. The caller is identified by the verified
 * Firebase ID token; the target is always the caller (a body targetId that
 * does not match is rejected). The Cloudflare-side deletion
 * (POST /api/account/deletion on the Worker) must complete first — the
 * client orchestrates that order — because this endpoint removes the
 * Firebase Auth user last and the user needs that login to retry a partial
 * Cloudflare failure.
 *
 * Admin SDK access bypasses firestore.rules / storage.rules by design;
 * authorization is enforced here, not by rules.
 */

const BATCH_LIMIT = 450;

async function deleteQueryInBatches(query, { recursive = false } = {}) {
  let total = 0;
  for (;;) {
    const snap = await query.limit(BATCH_LIMIT).get();
    if (snap.empty) return total;
    if (recursive) {
      // e.g. stories carry a `views` subcollection that a plain document
      // delete would orphan; recursiveDelete removes the whole subtree.
      for (const doc of snap.docs) await adminDb.recursiveDelete(doc.ref);
    } else {
      const batch = adminDb.batch();
      snap.docs.forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    }
    total += snap.size;
    if (snap.size < BATCH_LIMIT) return total;
  }
}

function createAdapters() {
  return {
    async collectPostIds(uid) {
      const snap = await adminDb.collection('posts').where('userId', '==', uid).get();
      return snap.docs.map((doc) => doc.id);
    },
    async deleteWhere(collection, field, value) {
      return deleteQueryInBatches(
        adminDb.collection(collection).where(field, '==', value),
        { recursive: collection === 'stories' },
      );
    },
    async deleteDoc(collection, id) {
      await adminDb.collection(collection).doc(id).delete();
    },
    async deleteSearchIndex(postIds) {
      let count = 0;
      for (const postId of postIds) {
        await adminDb.collection('postSearchIndex').doc(postId).delete();
        count += 1;
      }
      return count;
    },
    async deleteDependentsOfPosts(postIds) {
      let count = 0;
      for (let i = 0; i < postIds.length; i += 10) {
        const chunk = postIds.slice(i, i + 10);
        if (!chunk.length) continue;
        for (const collection of ['comments', 'likes', 'bookmarks', 'reposts']) {
          count += await deleteQueryInBatches(
            adminDb.collection(collection).where('postId', 'in', chunk),
          );
        }
      }
      return count;
    },
    async removeFromConversations(uid) {
      // DM is retired; historical conversations keep the other participant's
      // record with the deleted user removed from `participants`.
      const snap = await adminDb.collection('conversations')
        .where('participants', 'array-contains', uid).limit(500).get();
      for (const doc of snap.docs) {
        const participants = (doc.data().participants || []).filter((id) => id !== uid);
        await doc.ref.update({
          participants,
          formerParticipants: FieldValue.arrayUnion(uid),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      return snap.size;
    },
    async scrubPollVotes(uid) {
      const snap = await adminDb.collection('posts').where('poll', '!=', null).limit(1000).get();
      let removed = 0;
      for (const doc of snap.docs) {
        const result = scrubPollVotes(doc.data().poll, uid);
        if (result.removed > 0) {
          await doc.ref.update({ poll: result.poll });
          removed += result.removed;
        }
      }
      return removed;
    },
    async listStorageKeys(uid) {
      const bucket = adminStorage.bucket();
      const keys = [];
      for (const prefix of STORAGE_PREFIXES) {
        const [files] = await bucket.getFiles({ prefix: `${prefix}${uid}/` });
        files.forEach((file) => keys.push(file.name));
      }
      return keys;
    },
    async deleteStorageKeys(keys) {
      const bucket = adminStorage.bucket();
      let deleted = 0;
      for (const key of keys) {
        // ignoreNotFound keeps retries idempotent.
        await bucket.file(key).delete({ ignoreNotFound: true });
        deleted += 1;
      }
      return deleted;
    },
    async revokeSessions(uid) {
      await adminAuth.revokeRefreshTokens(uid);
    },
    async deleteAuthUser(uid) {
      try {
        await adminAuth.deleteUser(uid);
      } catch (error) {
        if (error?.code === 'auth/user-not-found') return; // idempotent retry
        throw error;
      }
    },
  };
}

export default async function handler(req, res) {
  setApiHeaders(res, 'POST');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  let payload;
  try {
    payload = await verifyFirebaseUser(req);
  } catch {
    return res.status(401).json({ error: 'unauthorized' });
  }
  const uid = payload.sub;
  const body = typeof req.body === 'object' && req.body ? req.body : {};

  try {
    const userSnap = await adminDb.collection('users').doc(uid).get();
    const username = userSnap.exists ? String(userSnap.data()?.username || '') : '';
    validateDeletionRequest({
      requesterId: uid,
      targetId: typeof body.targetId === 'string' ? body.targetId : uid,
      confirmation: body.confirmation,
      expectedConfirmation: username || uid,
      authTimeSeconds: typeof payload.auth_time === 'number' ? payload.auth_time : null,
      nowSeconds: Math.floor(Date.now() / 1000),
    });
  } catch (error) {
    if (error instanceof AccountDeletionError) {
      return res.status(error.status).json({ error: error.code });
    }
    throw error;
  }

  const outcome = await executeFirebaseAccountDeletion(createAdapters(), uid);
  return res.status(outcome.status === 'completed' ? 200 : 500).json({
    status: outcome.status,
    steps: outcome.steps,
    failedStep: outcome.failedStep ?? null,
  });
}
