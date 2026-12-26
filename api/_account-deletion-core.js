/**
 * Account deletion (退会) — Firebase side.
 *
 * Companion to worker/accountDeletion.ts (Cloudflare D1 / R2 / Better Auth).
 * This module deletes, for exactly one uid:
 *   - Firestore documents owned by or referencing the user (see
 *     FIRESTORE_DELETION_PLAN below),
 *   - Firebase Storage objects under the user's owner prefixes,
 *   - the Firebase Auth user itself — always LAST, after every data step
 *     succeeded, and only after revoking refresh tokens, so a deleted
 *     account cannot sign in again.
 *
 * The validation codes intentionally match worker/accountDeletion.ts:
 * `unauthorized`, `forbidden_target_mismatch`, `confirmation_mismatch`,
 * `reauth_required`. Recent re-authentication is proven by the ID token's
 * `auth_time` claim: the client re-authenticates (password re-entry or
 * provider popup) immediately before calling, which refreshes auth_time.
 *
 * Idempotency / resumability: every operation is delete-by-owner and
 * tolerates missing documents; deleting a missing Storage object is a
 * no-op; deleting an already-deleted Auth user is treated as success.
 * If a step fails, execution stops before the Auth step and the client can
 * retry the whole request with the same login.
 *
 * Retention: moderation-related Firestore data does not exist (moderation
 * lives in D1 and is retained per the design memo). Backups (Firestore
 * PITR / export backups) are not synchronously purged; the design memo
 * records that deleted data ages out with the backup retention window.
 */

export const REAUTH_MAX_AGE_SECONDS = 300;

export class AccountDeletionError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function validateDeletionRequest({ requesterId, targetId, confirmation, expectedConfirmation, authTimeSeconds, nowSeconds }) {
  if (!requesterId) throw new AccountDeletionError('unauthorized', 401);
  if (!targetId || targetId !== requesterId) {
    throw new AccountDeletionError('forbidden_target_mismatch', 403);
  }
  if (typeof confirmation !== 'string' || confirmation.trim() === ''
    || confirmation.trim() !== expectedConfirmation) {
    throw new AccountDeletionError('confirmation_mismatch', 400);
  }
  if (typeof authTimeSeconds !== 'number' || !Number.isFinite(authTimeSeconds)) {
    throw new AccountDeletionError('reauth_required', 401);
  }
  const age = nowSeconds - authTimeSeconds;
  if (age < -60 || age > REAUTH_MAX_AGE_SECONDS) {
    throw new AccountDeletionError('reauth_required', 401);
  }
  return { targetId };
}

/** Remove `uid` from embedded poll vote arrays; returns a new object. */
export function scrubPollVotes(poll, uid) {
  if (!poll || typeof poll !== 'object') return { poll, removed: 0 };
  const clone = JSON.parse(JSON.stringify(poll));
  let removed = 0;
  const options = Array.isArray(clone.options)
    ? clone.options
    : clone.options && typeof clone.options === 'object'
      ? Object.values(clone.options)
      : [];
  for (const option of options) {
    if (!option || typeof option !== 'object' || !Array.isArray(option.votes)) continue;
    const before = option.votes.length;
    option.votes = option.votes.filter((vote) => vote !== uid);
    removed += before - option.votes.length;
  }
  if (removed > 0 && typeof clone.totalVotes === 'number') {
    clone.totalVotes = Math.max(0, clone.totalVotes - removed);
  }
  return { poll: clone, removed };
}

/**
 * Firestore deletion plan: [collection, field] pairs deleted by equality on
 * the target uid, executed before the user's own posts/profile so dependent
 * lookups (post ids for search-index cleanup) are collected first by the
 * adapter. `friendships` historically used three field spellings
 * (userId / friendId / requester), all are covered.
 */
export const FIRESTORE_DELETION_PLAN = [
  ['comments', 'userId'],
  ['likes', 'userId'],
  ['commentLikes', 'userId'],
  ['bookmarks', 'userId'],
  ['reposts', 'userId'],
  ['friendships', 'userId'],
  ['friendships', 'friendId'],
  ['friendships', 'requester'],
  ['notifications', 'userId'],
  ['notifications', 'fromUserId'],
  ['stories', 'authorId'],
  ['storyViews', 'viewerId'],
  ['storyViews', 'authorId'],
  ['storyReactions', 'senderId'],
  ['postViews', 'viewerId'],
  ['postProfileClicks', 'viewerId'],
  ['pushSubscriptions', 'userId'],
];

export const STORAGE_PREFIXES = ['posts/', 'profiles/', 'stories/', 'users/', 'comments/'];

export const FIRESTORE_STEP_NAMES = [
  'collect-storage',
  'firestore-content',
  'firestore-poll-scrub',
  'storage-media',
  'firebase-auth',
];

/**
 * Adapters interface (implemented by api/account-delete.js with the Admin
 * SDK, and by in-memory fakes in tests):
 * {
 *   collectPostIds(uid): Promise<string[]>,
 *   deleteWhere(collection, field, value): Promise<number>,
 *   deleteDoc(collection, id): Promise<void>,
 *   deleteSearchIndex(postIds): Promise<number>,
 *   removeFromConversations(uid): Promise<number>,
 *   scrubPollVotes(uid): Promise<number>,
 *   listStorageKeys(uid): Promise<string[]>,
 *   deleteStorageKeys(keys): Promise<number>,
 *   revokeSessions(uid): Promise<void>,
 *   deleteAuthUser(uid): Promise<void>,
 * }
 */
export async function executeFirebaseAccountDeletion(adapters, targetId) {
  const steps = [];
  const runStep = async (step, fn) => {
    try {
      const counts = await fn();
      steps.push({ step, status: 'completed', counts });
      return true;
    } catch (cause) {
      steps.push({
        step,
        status: 'failed',
        counts: {},
        errorCode: cause instanceof Error ? cause.message.slice(0, 80) : 'step_failed',
      });
      return false;
    }
  };

  let storageKeys = [];
  if (!await runStep('collect-storage', async () => {
    storageKeys = await adapters.listStorageKeys(targetId);
    return { storageKeys: storageKeys.length };
  })) return { status: 'partial', targetId, steps, failedStep: 'collect-storage' };

  if (!await runStep('firestore-content', async () => {
    const counts = {};
    const postIds = await adapters.collectPostIds(targetId);
    counts.searchIndex = await adapters.deleteSearchIndex(postIds);
    for (const [collection, field] of FIRESTORE_DELETION_PLAN) {
      counts[`${collection}.${field}`] = await adapters.deleteWhere(collection, field, targetId);
    }
    // Comments/likes/bookmarks left by OTHER users on the deleted user's
    // posts are removed with those posts (adapter deletes by postId).
    counts.dependentsOnUserPosts = await adapters.deleteDependentsOfPosts(postIds);
    counts.posts = await adapters.deleteWhere('posts', 'userId', targetId);
    counts.conversationsScrubbed = await adapters.removeFromConversations(targetId);
    await adapters.deleteDoc('pushSubscriptionRateLimits', targetId);
    await adapters.deleteDoc('users', targetId);
    counts.users = 1;
    return counts;
  })) return { status: 'partial', targetId, steps, failedStep: 'firestore-content' };

  if (!await runStep('firestore-poll-scrub', async () => ({
    pollVotesRemoved: await adapters.scrubPollVotes(targetId),
  }))) return { status: 'partial', targetId, steps, failedStep: 'firestore-poll-scrub' };

  if (!await runStep('storage-media', async () => ({
    storageObjects: await adapters.deleteStorageKeys(storageKeys),
  }))) return { status: 'partial', targetId, steps, failedStep: 'storage-media' };

  if (!await runStep('firebase-auth', async () => {
    await adapters.revokeSessions(targetId);
    await adapters.deleteAuthUser(targetId);
    return { authUser: 1 };
  })) return { status: 'partial', targetId, steps, failedStep: 'firebase-auth' };

  return { status: 'completed', targetId, steps };
}
