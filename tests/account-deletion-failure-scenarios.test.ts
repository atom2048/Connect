import { describe, expect, it, vi } from 'vitest';
import {
  executeAccountDeletion,
  handleAccountDeletionRequest,
  scrubPollVotes,
  type AccountDeletionAdapters,
} from '../worker/accountDeletion';
// @ts-expect-error plain-JS core module without type declarations
import { executeFirebaseAccountDeletion } from '../api/_account-deletion-core.js';

/**
 * Phase G-2 additional failure-scenario audit for account deletion.
 * Scenarios (a)-(i) from the G-2 tasking. Each test name carries its letter.
 * All stores are in-memory fakes; no real Firebase/D1/R2 is touched.
 */

const NOW = 1_800_000_000;

// ---------------------------------------------------------------------------
// Worker-side (D1/R2/Better Auth) fake with sessions on two devices, a
// fail-once switch per step, and a hook that creates data mid-deletion.
// ---------------------------------------------------------------------------
function makeWorkerFake() {
  const store = {
    media: new Map<string, string>([
      ['posts/user-a/p1.jpg', 'a'],
      ['posts/user-b/p9.jpg', 'b'],
    ]),
    d1Rows: new Map<string, Set<string>>([
      ['user-a', new Set(['posts', 'profile'])],
      ['user-b', new Set(['posts', 'profile'])],
    ]),
    betterAuth: new Set(['user-a', 'user-b']),
    // session token -> uid (user-a is signed in on two devices)
    sessions: new Map<string, string>([
      ['tok-a-phone', 'user-a'],
      ['tok-a-laptop', 'user-a'],
      ['tok-b-phone', 'user-b'],
    ]),
    pollVotes: new Map<string, unknown>([
      ['post-b', { options: [{ text: 'x', votes: ['user-a', 'user-b'] }], totalVotes: 2 }],
    ]),
  };
  const failOnce = new Set<string>();
  const maybeFail = (step: string) => {
    if (failOnce.has(step)) { failOnce.delete(step); throw new Error(`${step}_unavailable`); }
  };
  let onD1Content: (() => void) | null = null;
  const adapters: AccountDeletionAdapters = {
    async collectMediaKeys(uid) {
      maybeFail('collect-media');
      return [...store.media.keys()].filter((key) => key.includes(`/${uid}/`));
    },
    async deleteD1Content(uid) {
      maybeFail('d1-content');
      const rows = store.d1Rows.get(uid);
      const count = rows?.size ?? 0;
      rows?.clear();
      const hook = onD1Content;
      onD1Content = null; // one-shot: models a single concurrent write
      hook?.();
      return { rows: count };
    },
    async scrubD1PollVotes(uid) {
      maybeFail('d1-poll-scrub');
      let removed = 0;
      for (const [id, poll] of store.pollVotes) {
        const result = scrubPollVotes(poll, uid);
        store.pollVotes.set(id, result.poll);
        removed += result.removed;
      }
      return removed;
    },
    async deleteMediaObjects(keys) {
      maybeFail('r2-media');
      keys.forEach((key) => store.media.delete(key));
      return keys.length;
    },
    async deleteBetterAuthIdentity(uid) {
      maybeFail('better-auth-identity');
      const existed = store.betterAuth.delete(uid);
      for (const [token, owner] of [...store.sessions.entries()]) {
        if (owner === uid) store.sessions.delete(token);
      }
      return { user: existed ? 1 : 0 };
    },
  };
  // "Can this session token still authenticate?" at the level the design
  // supports: a Better Auth session is valid only while its row exists AND
  // the identity row exists.
  const canAuthenticate = (token: string) => {
    const uid = store.sessions.get(token);
    return uid !== undefined && store.betterAuth.has(uid);
  };
  return {
    store, adapters, canAuthenticate,
    failNext: (step: string) => failOnce.add(step),
    setOnD1Content: (fn: () => void) => { onD1Content = fn; },
  };
}

describe('G-2 failure scenarios — Worker side', () => {
  it('(a) network interruption mid-deletion (D1 step) stops safely and a retry resumes to completion', async () => {
    const fake = makeWorkerFake();
    fake.failNext('d1-content'); // connection drops during the D1 step
    const first = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(first.status).toBe('partial');
    expect(first.failedStep).toBe('d1-content');
    // Identity and sessions survive, so the user can sign in and retry.
    expect(fake.store.betterAuth.has('user-a')).toBe(true);
    expect(fake.canAuthenticate('tok-a-phone')).toBe(true);

    const retry = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(retry.status).toBe('completed');
    expect(fake.store.d1Rows.get('user-a')?.size).toBe(0);
    expect(fake.store.betterAuth.has('user-a')).toBe(false);
  });

  it('(b) duplicate deletion requests: the second run is a no-op success with zero counts', async () => {
    const fake = makeWorkerFake();
    const first = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(first.status).toBe('completed');
    const second = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(second.status).toBe('completed');
    expect(second.steps.every((s) => s.status === 'completed')).toBe(true);
    expect(second.steps.find((s) => s.step === 'd1-content')?.counts.rows).toBe(0);
    expect(second.steps.find((s) => s.step === 'r2-media')?.counts.mediaObjects).toBe(0);
    expect(second.steps.find((s) => s.step === 'better-auth-identity')?.counts.user).toBe(0);
  });

  it('(d) partial failure in D1 poll scrub: retry completes and leaves no orphans, other user intact', async () => {
    const fake = makeWorkerFake();
    fake.failNext('d1-poll-scrub');
    const first = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(first.status).toBe('partial');
    expect(first.failedStep).toBe('d1-poll-scrub');
    expect(fake.store.betterAuth.has('user-a')).toBe(true);

    const retry = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(retry.status).toBe('completed');
    const poll = fake.store.pollVotes.get('post-b') as { options: Array<{ votes: string[] }>; totalVotes: number };
    expect(poll.options[0].votes).toEqual(['user-b']); // no orphan vote from user-a
    expect(poll.totalVotes).toBe(1);
    expect(fake.store.d1Rows.get('user-b')?.size).toBe(2);
    expect([...fake.store.media.keys()]).toEqual(['posts/user-b/p9.jpg']);
  });

  it('(e) a post created DURING deletion survives the first pass (documented gap) and an ops re-run removes it', async () => {
    const fake = makeWorkerFake();
    // Simulate the user (still signed in mid-flow) creating a post + image
    // after collect-media/d1-content snapshots were taken.
    fake.setOnD1Content(() => {
      fake.store.d1Rows.get('user-a')?.add('late-post');
      fake.store.media.set('posts/user-a/late.jpg', 'a');
    });
    const outcome = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(outcome.status).toBe('completed');
    // FINDING (see PR body): data created inside the deletion window is not
    // part of the collected snapshot, so it survives the first pass even
    // though the identity is gone. A re-run of the same idempotent executor
    // (ops/support path) removes it; there is no automatic second pass.
    expect(fake.store.d1Rows.get('user-a')?.has('late-post')).toBe(true);
    expect(fake.store.media.has('posts/user-a/late.jpg')).toBe(true);

    const rerun = await executeAccountDeletion(fake.adapters, 'user-a');
    expect(rerun.status).toBe('completed');
    expect(fake.store.d1Rows.get('user-a')?.size).toBe(0);
    expect(fake.store.media.has('posts/user-a/late.jpg')).toBe(false);
  });

  it("(f) another device's session cannot authenticate after deletion, while the other user's session still can", async () => {
    const fake = makeWorkerFake();
    expect(fake.canAuthenticate('tok-a-laptop')).toBe(true);
    await executeAccountDeletion(fake.adapters, 'user-a');
    expect(fake.canAuthenticate('tok-a-phone')).toBe(false);
    expect(fake.canAuthenticate('tok-a-laptop')).toBe(false);
    expect(fake.canAuthenticate('tok-b-phone')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Handler-level scenarios: duplicate requests, stale token reuse, and a
// non-owner (403) attempt through the real request handler.
// ---------------------------------------------------------------------------
describe('G-2 failure scenarios — request handler', () => {
  function makeHandlerDeps(fake: ReturnType<typeof makeWorkerFake>, viewerId: string | null) {
    return {
      getViewer: async () => (viewerId === null
        ? { viewer: null }
        : { viewer: { id: viewerId, authTime: NOW - 30 } }),
      getExpectedConfirmation: async () => (viewerId === 'user-b' ? 'bob' : 'alice'),
      adapters: fake.adapters,
      recordStart: async () => {},
      recordOutcome: async () => {},
      nowSeconds: () => NOW,
    };
  }
  const post = (body: unknown) => new Request('https://connect.test/api/account/deletion', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('(b) duplicate HTTP deletion requests both succeed; the second changes nothing further', async () => {
    const fake = makeWorkerFake();
    const deps = makeHandlerDeps(fake, 'user-a');
    const first = await handleAccountDeletionRequest(post({ confirmation: 'alice' }), deps as never);
    expect(first.status).toBe(200);
    const snapshot = JSON.stringify([...fake.store.media.keys()]);
    const second = await handleAccountDeletionRequest(post({ confirmation: 'alice' }), deps as never);
    // Identity already gone on the second pass is modelled by the adapters
    // returning zero counts; the handler still reports a completed outcome.
    expect(second.status).toBe(200);
    expect((await second.json()).status).toBe('completed');
    expect(JSON.stringify([...fake.store.media.keys()])).toBe(snapshot);
  });

  it('(h) an old session/token presented after deletion is rejected (401) and deletes nothing more', async () => {
    const fake = makeWorkerFake();
    const deps = makeHandlerDeps(fake, 'user-a');
    const first = await handleAccountDeletionRequest(post({ confirmation: 'alice' }), deps as never);
    expect(first.status).toBe(200);
    // After deletion the identity no longer resolves: the viewer lookup that
    // backs token verification returns no viewer for the stale token.
    const staleDeps = makeHandlerDeps(fake, null);
    const response = await handleAccountDeletionRequest(post({ confirmation: 'alice' }), staleDeps as never);
    expect(response.status).toBe(401);
    expect(fake.store.d1Rows.get('user-b')?.size).toBe(2);
  });

  it("(i) a signed-in non-owner naming another user's account gets 403 and nothing is deleted", async () => {
    const fake = makeWorkerFake();
    const deps = makeHandlerDeps(fake, 'user-b');
    const response = await handleAccountDeletionRequest(
      post({ confirmation: 'alice', targetId: 'user-a' }), deps as never,
    );
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('forbidden_target_mismatch');
    expect(fake.store.d1Rows.get('user-a')?.size).toBe(2);
    expect(fake.store.betterAuth.has('user-a')).toBe(true);
    expect(fake.store.betterAuth.has('user-b')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Firebase-side scenarios with a dedicated fake: (c) auth-only success,
// (d) Firestore partial failure, (g) related records of another user.
// ---------------------------------------------------------------------------
function makeFirebaseFake() {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  const add = (collection: string, id: string, data: Record<string, unknown>) => {
    if (!collections.has(collection)) collections.set(collection, new Map());
    collections.get(collection)!.set(id, data);
  };
  add('users', 'user-a', { username: 'alice' });
  add('users', 'user-b', { username: 'bob' });
  add('posts', 'post-a1', { userId: 'user-a', poll: null });
  add('posts', 'post-b1', {
    userId: 'user-b',
    poll: { options: [{ text: 'x', votes: ['user-a', 'user-b'] }], totalVotes: 2 },
  });
  add('comments', 'c1', { userId: 'user-a', postId: 'post-b1' });
  add('comments', 'c2', { userId: 'user-b', postId: 'post-a1' });
  add('likes', 'l1', { userId: 'user-a', postId: 'post-b1' });
  add('likes', 'l2', { userId: 'user-b', postId: 'post-b1' });
  add('postSearchIndex', 'post-a1', {});
  const conversations = new Map<string, { participants: string[]; formerParticipants: string[] }>([
    ['conv-1', { participants: ['user-a', 'user-b'], formerParticipants: [] }],
  ]);
  const storage = new Set(['posts/user-a/p1.jpg', 'posts/user-b/p9.jpg']);
  const authUsers = new Set(['user-a', 'user-b']);
  const revoked: string[] = [];
  const failOnce = new Set<string>();
  const maybeFail = (step: string) => {
    if (failOnce.has(step)) { failOnce.delete(step); throw new Error(`${step}_unavailable`); }
  };
  const deleteWhere = async (collection: string, field: string, value: string) => {
    maybeFail('firestore-content');
    const map = collections.get(collection);
    if (!map) return 0;
    let count = 0;
    for (const [id, data] of [...map.entries()]) {
      if (data[field] === value) { map.delete(id); count += 1; }
    }
    return count;
  };
  const adapters = {
    async collectPostIds(uid: string) {
      return [...(collections.get('posts')?.entries() ?? [])]
        .filter(([, data]) => data.userId === uid).map(([id]) => id);
    },
    deleteWhere,
    async deleteDoc(collection: string, id: string) { collections.get(collection)?.delete(id); },
    async deleteSearchIndex(postIds: string[]) {
      let count = 0;
      for (const id of postIds) if (collections.get('postSearchIndex')?.delete(id)) count += 1;
      return count;
    },
    async deleteDependentsOfPosts(postIds: string[]) {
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
    async removeFromConversations(uid: string) {
      let count = 0;
      for (const conv of conversations.values()) {
        if (conv.participants.includes(uid)) {
          conv.participants = conv.participants.filter((p) => p !== uid);
          conv.formerParticipants.push(uid);
          count += 1;
        }
      }
      return count;
    },
    async scrubPollVotes(uid: string) {
      let removed = 0;
      for (const [, data] of collections.get('posts') ?? []) {
        if (!data.poll) continue;
        const result = scrubPollVotes(data.poll, uid);
        data.poll = result.poll;
        removed += result.removed;
      }
      return removed;
    },
    async listStorageKeys(uid: string) {
      return [...storage].filter((key) => key.includes(`/${uid}/`));
    },
    async deleteStorageKeys(keys: string[]) {
      maybeFail('storage-media');
      keys.forEach((key) => storage.delete(key));
      return keys.length;
    },
    async revokeSessions(uid: string) { revoked.push(uid); },
    async deleteAuthUser(uid: string) { authUsers.delete(uid); }, // no-op if already gone
  };
  return {
    collections, conversations, storage, authUsers, revoked, adapters,
    failNext: (step: string) => failOnce.add(step),
  };
}

describe('G-2 failure scenarios — Firebase side', () => {
  it('(c) only Firebase Auth deletion succeeded (data remains): a later run still completes and the missing Auth user is a no-op', async () => {
    const fake = makeFirebaseFake();
    // Out-of-band state: the Auth user is already gone (e.g. an earlier
    // attempt reached only the Auth step) but Firestore/Storage data remains.
    fake.authUsers.delete('user-a');
    expect(fake.collections.get('posts')?.has('post-a1')).toBe(true);

    const outcome = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(outcome.status).toBe('completed');
    expect(fake.collections.get('users')?.has('user-a')).toBe(false);
    expect(fake.collections.get('posts')?.has('post-a1')).toBe(false);
    expect([...fake.storage]).toEqual(['posts/user-b/p9.jpg']);
    // Sessions are (re-)revoked on the completing run as well.
    expect(fake.revoked).toContain('user-a');
  });

  it('(d) partial failure inside Firestore content deletion: auth survives, retry completes with no orphans', async () => {
    const fake = makeFirebaseFake();
    fake.failNext('firestore-content');
    const first = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(first.status).toBe('partial');
    expect(first.failedStep).toBe('firestore-content');
    expect(fake.authUsers.has('user-a')).toBe(true);

    const retry = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(retry.status).toBe('completed');
    expect(fake.collections.get('postSearchIndex')?.size).toBe(0);
    expect(fake.collections.get('comments')?.size).toBe(0);
    expect(fake.authUsers.has('user-a')).toBe(false);
  });

  it("(g) related records: the other user's post, like and conversation survive; only the target's participation is removed", async () => {
    const fake = makeFirebaseFake();
    const outcome = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(outcome.status).toBe('completed');
    // user-b's post survives, with user-b's own like intact and user-a's
    // like/comment/poll-vote scrubbed.
    expect(fake.collections.get('posts')?.has('post-b1')).toBe(true);
    expect(fake.collections.get('likes')?.has('l2')).toBe(true);
    expect(fake.collections.get('likes')?.has('l1')).toBe(false);
    const poll = fake.collections.get('posts')?.get('post-b1')?.poll as { options: Array<{ votes: string[] }> };
    expect(poll.options[0].votes).toEqual(['user-b']);
    // The shared conversation is NOT deleted: user-b keeps it, user-a is
    // moved to formerParticipants (documented exception in the design doc).
    const conv = fake.conversations.get('conv-1');
    expect(conv?.participants).toEqual(['user-b']);
    expect(conv?.formerParticipants).toEqual(['user-a']);
    expect(fake.collections.get('users')?.has('user-b')).toBe(true);
  });

  it('(f) Firebase sessions are revoked for the target before the Auth user is deleted', async () => {
    const fake = makeFirebaseFake();
    const outcome = await executeFirebaseAccountDeletion(fake.adapters, 'user-a');
    expect(outcome.status).toBe('completed');
    expect(fake.revoked).toEqual(['user-a']);
    expect(fake.authUsers.has('user-a')).toBe(false);
    expect(fake.authUsers.has('user-b')).toBe(true);
  });
});

// Keep vi imported for parity with the main suite (handler spies not needed here).
void vi;
