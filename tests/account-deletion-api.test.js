import { describe, expect, it } from 'vitest';
import {
  FIRESTORE_DELETION_PLAN,
  STORAGE_PREFIXES,
  executeFirebaseAccountDeletion,
  scrubPollVotes,
  validateDeletionRequest,
} from '../api/_account-deletion-core.js';

const NOW = 1_800_000_000;

function validInput(overrides = {}) {
  return {
    requesterId: 'user-a',
    targetId: 'user-a',
    confirmation: 'alice',
    expectedConfirmation: 'alice',
    authTimeSeconds: NOW - 60,
    nowSeconds: NOW,
    ...overrides,
  };
}

describe('Firebase-side validateDeletionRequest (parity with Worker codes)', () => {
  it('accepts a valid request', () => {
    expect(validateDeletionRequest(validInput())).toEqual({ targetId: 'user-a' });
  });
  it('rejects another user\'s account', () => {
    expect(() => validateDeletionRequest(validInput({ targetId: 'user-b' })))
      .toThrowError(expect.objectContaining({ code: 'forbidden_target_mismatch', status: 403 }));
  });
  it('rejects re-authentication failure / staleness', () => {
    expect(() => validateDeletionRequest(validInput({ authTimeSeconds: null })))
      .toThrowError(expect.objectContaining({ code: 'reauth_required' }));
    expect(() => validateDeletionRequest(validInput({ authTimeSeconds: NOW - 301 })))
      .toThrowError(expect.objectContaining({ code: 'reauth_required' }));
  });
  it('rejects a mismatched confirmation', () => {
    expect(() => validateDeletionRequest(validInput({ confirmation: 'mallory' })))
      .toThrowError(expect.objectContaining({ code: 'confirmation_mismatch' }));
  });
});

function makeFakeAdapters() {
  // In-memory Firestore-ish store: collection -> Map(id -> data)
  const collections = new Map();
  const add = (collection, id, data) => {
    if (!collections.has(collection)) collections.set(collection, new Map());
    collections.get(collection).set(id, data);
  };
  add('users', 'user-a', { username: 'alice' });
  add('users', 'user-b', { username: 'bob' });
  add('posts', 'post-a1', { userId: 'user-a', poll: null });
  add('posts', 'post-b1', { userId: 'user-b', poll: { options: [{ text: 'x', votes: ['user-a', 'user-b'] }], totalVotes: 2 } });
  add('comments', 'c1', { userId: 'user-a', postId: 'post-b1' });
  add('comments', 'c2', { userId: 'user-b', postId: 'post-a1' });
  add('likes', 'l1', { userId: 'user-a', postId: 'post-b1' });
  add('likes', 'l2', { userId: 'user-b', postId: 'post-a1' });
  add('notifications', 'n1', { userId: 'user-a' });
  add('notifications', 'n2', { userId: 'user-b', fromUserId: 'user-a' });
  add('friendships', 'f1', { userId: 'user-a', friendId: 'user-b' });
  add('postSearchIndex', 'post-a1', {});
  const storage = new Set(['posts/user-a/p1.jpg', 'users/user-a/file.txt', 'posts/user-b/p9.jpg']);
  const authUsers = new Set(['user-a', 'user-b']);
  const calls = [];
  let failStorageOnce = false;

  const deleteWhere = async (collection, field, value) => {
    const map = collections.get(collection);
    if (!map) return 0;
    let count = 0;
    for (const [id, data] of [...map.entries()]) {
      if (data[field] === value) { map.delete(id); count += 1; }
    }
    return count;
  };

  const adapters = {
    async collectPostIds(uid) {
      return [...(collections.get('posts')?.entries() ?? [])]
        .filter(([, data]) => data.userId === uid).map(([id]) => id);
    },
    deleteWhere,
    async deleteDoc(collection, id) { collections.get(collection)?.delete(id); },
    async deleteSearchIndex(postIds) {
      let count = 0;
      for (const id of postIds) if (collections.get('postSearchIndex')?.delete(id)) count += 1;
      return count;
    },
    async deleteDependentsOfPosts(postIds) {
      let count = 0;
      for (const collection of ['comments', 'likes', 'bookmarks', 'reposts']) {
        const map = collections.get(collection);
        if (!map) continue;
        for (const [id, data] of [...map.entries()]) {
          if (postIds.includes(data.postId)) { map.delete(id); count += 1; }
        }
      }
      return count;
    },
    async removeFromConversations() { return 0; },
    async scrubPollVotes(uid) {
      let removed = 0;
      for (const [, data] of collections.get('posts') ?? []) {
        if (!data.poll) continue;
        const result = scrubPollVotes(data.poll, uid);
        data.poll = result.poll;
        removed += result.removed;
      }
      return removed;
    },
    async listStorageKeys(uid) {
      return [...storage].filter((key) => STORAGE_PREFIXES.some((p) => key.startsWith(`${p}${uid}/`)));
    },
    async deleteStorageKeys(keys) {
      calls.push('storage');
      if (failStorageOnce) { failStorageOnce = false; throw new Error('storage_unavailable'); }
      keys.forEach((key) => storage.delete(key));
      return keys.length;
    },
    async revokeSessions(uid) { calls.push(`revoke:${uid}`); },
    async deleteAuthUser(uid) {
      calls.push(`auth-delete:${uid}`);
      authUsers.delete(uid); // deleting a missing user is a no-op (idempotent)
    },
  };
  return { collections, storage, authUsers, calls, adapters, failNextStorage: () => { failStorageOnce = true; } };
}

describe('executeFirebaseAccountDeletion', () => {
  it('deletes the target user everywhere and leaves the other user intact', async () => {
    const fake = makeFakeAdapters();
    const outcome = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(outcome.status).toBe('completed');
    expect(outcome.steps.map((s) => s.step)).toEqual([
      'collect-storage', 'firestore-content', 'firestore-poll-scrub', 'storage-media', 'firebase-auth',
    ]);
    expect(fake.collections.get('users').has('user-a')).toBe(false);
    expect(fake.collections.get('users').has('user-b')).toBe(true);
    expect(fake.collections.get('posts').has('post-a1')).toBe(false);
    expect(fake.collections.get('posts').has('post-b1')).toBe(true);
    // Other user's comment on the deleted post is removed with the post;
    // the deleted user's comment on the surviving post is removed by owner.
    expect(fake.collections.get('comments').size).toBe(0);
    expect(fake.collections.get('likes').size).toBe(0);
    expect(fake.collections.get('notifications').size).toBe(0);
    expect(fake.collections.get('friendships').size).toBe(0);
    expect(fake.collections.get('postSearchIndex').size).toBe(0);
    expect([...fake.storage]).toEqual(['posts/user-b/p9.jpg']);
    expect(fake.authUsers.has('user-a')).toBe(false);
    expect(fake.authUsers.has('user-b')).toBe(true);
    const survivingPoll = fake.collections.get('posts').get('post-b1').poll;
    expect(survivingPoll.options[0].votes).toEqual(['user-b']);
    // Sessions are revoked before the Auth user is deleted, and auth is last.
    expect(fake.calls.indexOf('revoke:user-a')).toBeLessThan(fake.calls.indexOf('auth-delete:user-a'));
    expect(fake.calls[fake.calls.length - 1]).toBe('auth-delete:user-a');
  });

  it('is idempotent on a second run', async () => {
    const fake = makeFakeAdapters();
    await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    const second = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(second.status).toBe('completed');
    expect(second.steps.every((s) => s.status === 'completed')).toBe(true);
  });

  it('does not delete the Auth user when an earlier step fails, and retry completes', async () => {
    const fake = makeFakeAdapters();
    fake.failNextStorage();
    const first = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(first.status).toBe('partial');
    expect(first.failedStep).toBe('storage-media');
    expect(fake.authUsers.has('user-a')).toBe(true);
    expect(fake.calls).not.toContain('auth-delete:user-a');

    const retry = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(retry.status).toBe('completed');
    expect(fake.authUsers.has('user-a')).toBe(false);
    expect([...fake.storage]).toEqual(['posts/user-b/p9.jpg']);
  });
});

describe('deletion plan coverage', () => {
  it('covers the Firestore collections that reference a user', () => {
    const covered = new Set(FIRESTORE_DELETION_PLAN.map(([collection]) => collection));
    for (const collection of ['comments', 'likes', 'commentLikes', 'bookmarks', 'reposts',
      'friendships', 'notifications', 'stories', 'storyViews', 'storyReactions',
      'postViews', 'postProfileClicks', 'pushSubscriptions']) {
      expect(covered.has(collection)).toBe(true);
    }
    expect(STORAGE_PREFIXES).toContain('posts/');
    expect(STORAGE_PREFIXES).toContain('profiles/');
  });
});
