import { describe, expect, it, vi } from 'vitest';
import {
  AccountDeletionError,
  createD1R2Adapters,
  executeAccountDeletion,
  handleAccountDeletionRequest,
  mediaPrefixesForUser,
  scrubPollVotes,
  validateDeletionRequest,
  type AccountDeletionAdapters,
} from '../worker/accountDeletion';
import {
  ACCOUNT_DELETION_IMPACT,
  hasPasswordProvider,
  isConfirmationValid,
  isDeletionFormReady,
} from '../src/accountDeletionPolicy';

const NOW = 1_800_000_000;

function validInput(overrides: Record<string, unknown> = {}) {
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

describe('validateDeletionRequest', () => {
  it('accepts a fresh re-authentication with matching confirmation', () => {
    expect(validateDeletionRequest(validInput())).toEqual({ targetId: 'user-a' });
  });

  it('rejects deleting another user before touching any store', () => {
    expect(() => validateDeletionRequest(validInput({ targetId: 'user-b' })))
      .toThrowError(expect.objectContaining({ code: 'forbidden_target_mismatch', status: 403 }));
  });

  it('rejects a wrong typed confirmation', () => {
    expect(() => validateDeletionRequest(validInput({ confirmation: 'bob' })))
      .toThrowError(expect.objectContaining({ code: 'confirmation_mismatch' }));
  });

  it('rejects stale or missing re-authentication (reauth failure deletes nothing)', () => {
    expect(() => validateDeletionRequest(validInput({ authTimeSeconds: NOW - 301 })))
      .toThrowError(expect.objectContaining({ code: 'reauth_required' }));
    expect(() => validateDeletionRequest(validInput({ authTimeSeconds: undefined })))
      .toThrowError(expect.objectContaining({ code: 'reauth_required' }));
  });

  it('rejects unauthenticated callers', () => {
    expect(() => validateDeletionRequest(validInput({ requesterId: null })))
      .toThrowError(expect.objectContaining({ code: 'unauthorized' }));
  });
});

// --- In-memory fake adapters: two users, only the target may be touched. ---
function makeFakeAdapters() {
  const store = {
    media: new Map<string, string>([
      ['posts/user-a/p1.jpg', 'a'],
      ['profiles/user-a/avatar.jpg', 'a'],
      ['posts/user-b/p9.jpg', 'b'],
    ]),
    d1Rows: new Map<string, Set<string>>([
      ['user-a', new Set(['posts', 'profile', 'likes'])],
      ['user-b', new Set(['posts', 'profile', 'likes'])],
    ]),
    betterAuth: new Set(['user-a', 'user-b']),
    pollVotes: new Map<string, unknown>([
      ['post-b', { options: [{ text: 'x', votes: ['user-a', 'user-b'] }], totalVotes: 2 }],
    ]),
  };
  const calls: string[] = [];
  let failR2Once = false;
  const adapters: AccountDeletionAdapters = {
    async collectMediaKeys(uid) {
      calls.push('collect');
      return [...store.media.keys()].filter((key) => key.includes(`/${uid}/`));
    },
    async deleteD1Content(uid) {
      calls.push('d1');
      const rows = store.d1Rows.get(uid);
      const count = rows?.size ?? 0;
      rows?.clear();
      return { rows: count };
    },
    async scrubD1PollVotes(uid) {
      calls.push('poll');
      let removed = 0;
      for (const [id, poll] of store.pollVotes) {
        const result = scrubPollVotes(poll, uid);
        store.pollVotes.set(id, result.poll);
        removed += result.removed;
      }
      return removed;
    },
    async deleteMediaObjects(keys) {
      calls.push('r2');
      if (failR2Once) { failR2Once = false; throw new Error('r2_unavailable'); }
      keys.forEach((key) => store.media.delete(key));
      return keys.length;
    },
    async deleteBetterAuthIdentity(uid) {
      calls.push('auth');
      const existed = store.betterAuth.delete(uid);
      return { user: existed ? 1 : 0 };
    },
  };
  return { store, adapters, calls, failNextR2: () => { failR2Once = true; } };
}

describe('executeAccountDeletion (Cloudflare side)', () => {
  it('deletes all of the target user data and leaves the other user untouched', async () => {
    const { store, adapters, calls } = makeFakeAdapters();
    const outcome = await executeAccountDeletion(adapters, 'user-a');
    expect(outcome.status).toBe('completed');
    expect(outcome.steps.map((s) => s.step)).toEqual([
      'collect-media', 'd1-content', 'd1-poll-scrub', 'r2-media', 'better-auth-identity',
    ]);
    expect(store.d1Rows.get('user-a')?.size).toBe(0);
    expect(store.d1Rows.get('user-b')?.size).toBe(3);
    expect([...store.media.keys()]).toEqual(['posts/user-b/p9.jpg']);
    expect(store.betterAuth.has('user-a')).toBe(false);
    expect(store.betterAuth.has('user-b')).toBe(true);
    const poll = store.pollVotes.get('post-b') as { options: Array<{ votes: string[] }>; totalVotes: number };
    expect(poll.options[0].votes).toEqual(['user-b']);
    expect(poll.totalVotes).toBe(1);
    // Identity is deleted strictly last.
    expect(calls[calls.length - 1]).toBe('auth');
  });

  it('is idempotent: a second run completes with zero remaining data', async () => {
    const { adapters } = makeFakeAdapters();
    await executeAccountDeletion(adapters, 'user-a');
    const second = await executeAccountDeletion(adapters, 'user-a');
    expect(second.status).toBe('completed');
    expect(second.steps.every((s) => s.status === 'completed')).toBe(true);
    expect(second.steps.find((s) => s.step === 'better-auth-identity')?.counts.user).toBe(0);
  });

  it('stops before the identity step on partial failure and resumes on retry', async () => {
    const { store, adapters, calls, failNextR2 } = makeFakeAdapters();
    failNextR2();
    const first = await executeAccountDeletion(adapters, 'user-a');
    expect(first.status).toBe('partial');
    expect(first.failedStep).toBe('r2-media');
    // Auth identity must survive a partial failure so the user can retry.
    expect(store.betterAuth.has('user-a')).toBe(true);
    expect(calls).not.toContain('auth');

    const retry = await executeAccountDeletion(adapters, 'user-a');
    expect(retry.status).toBe('completed');
    expect(store.betterAuth.has('user-a')).toBe(false);
    expect([...store.media.keys()]).toEqual(['posts/user-b/p9.jpg']);
  });
});

describe('handleAccountDeletionRequest', () => {
  function makeDeps(overrides: Record<string, unknown> = {}) {
    const { adapters } = makeFakeAdapters();
    const executed = vi.fn(async (uid: string) => executeAccountDeletion(adapters, uid));
    return {
      executed,
      deps: {
        getViewer: async () => ({ viewer: { id: 'user-a', authTime: NOW - 30 } }),
        getExpectedConfirmation: async () => 'alice',
        adapters: {
          ...adapters,
          deleteBetterAuthIdentity: async (uid: string) => { await executed(uid); return adapters.deleteBetterAuthIdentity(uid); },
        },
        recordStart: async () => {},
        recordOutcome: async () => {},
        nowSeconds: () => NOW,
        ...overrides,
      },
    };
  }
  const post = (body: unknown) => new Request('https://connect.test/api/account/deletion', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('completes for the owner with fresh re-authentication', async () => {
    const { deps } = makeDeps();
    const response = await handleAccountDeletionRequest(post({ confirmation: 'alice' }), deps as never);
    expect(response.status).toBe(200);
    expect((await response.json()).status).toBe('completed');
  });

  it('rejects a body targetId that names another user and deletes nothing', async () => {
    const { deps, executed } = makeDeps();
    const response = await handleAccountDeletionRequest(
      post({ confirmation: 'alice', targetId: 'user-b' }), deps as never,
    );
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('forbidden_target_mismatch');
    expect(executed).not.toHaveBeenCalled();
  });

  it('rejects stale re-authentication with 401', async () => {
    const { deps } = makeDeps({
      getViewer: async () => ({ viewer: { id: 'user-a', authTime: NOW - 10_000 } }),
    });
    const response = await handleAccountDeletionRequest(post({ confirmation: 'alice' }), deps as never);
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe('reauth_required');
  });

  it('rejects unauthenticated requests', async () => {
    const { deps } = makeDeps({ getViewer: async () => ({ viewer: null }) });
    const response = await handleAccountDeletionRequest(post({ confirmation: 'alice' }), deps as never);
    expect(response.status).toBe(401);
  });
});

describe('createD1R2Adapters', () => {
  it('binds only the target uid in every D1 statement and lists only owner prefixes in R2', async () => {
    const statements: Array<{ sql: string; bindings: unknown[] }> = [];
    const fakeDb = {
      prepare(sql: string) {
        return {
          bind(...bindings: unknown[]) {
            statements.push({ sql, bindings });
            return {
              async run() { return { meta: { changes: 1 } }; },
              async all() {
                if (sql.includes('poll_json')) {
                  return { results: [{ id: 'post-b', poll_json: JSON.stringify({ options: [{ text: 'x', votes: ['user-a', 'user-b'] }], totalVotes: 2 }) }] };
                }
                return { results: [{ media_json: JSON.stringify([{ storagePath: 'posts/user-a/extra.jpg' }]) }] };
              },
              async first() { return null; },
            };
          },
        };
      },
    };
    const listedPrefixes: string[] = [];
    const deletedKeys: string[] = [];
    const fakeR2 = {
      async list(options: { prefix: string }) {
        listedPrefixes.push(options.prefix);
        return { objects: [{ key: `${options.prefix}file.jpg` }], truncated: false };
      },
      async delete(keys: string | string[]) {
        deletedKeys.push(...(Array.isArray(keys) ? keys : [keys]));
      },
    };
    const adapters = createD1R2Adapters(fakeDb as never, fakeR2 as never);
    const outcome = await executeAccountDeletion(adapters, 'user-a');
    expect(outcome.status).toBe('completed');
    expect(listedPrefixes).toEqual(mediaPrefixesForUser('user-a'));
    expect(listedPrefixes.every((prefix) => prefix.includes('/user-a/'))).toBe(true);
    const deleteStatements = statements.filter((s) => s.sql.startsWith('DELETE'));
    expect(deleteStatements.length).toBeGreaterThan(10);
    expect(deleteStatements.every((s) => s.bindings.every((b) => b === 'user-a'))).toBe(true);
    expect(deletedKeys).toContain('posts/user-a/extra.jpg');
    expect(deletedKeys.every((key) => key.includes('/user-a/'))).toBe(true);
  });
});

describe('client deletion policy helpers', () => {
  it('requires acknowledgement, exact username and (for password accounts) a password', () => {
    expect(isDeletionFormReady({ confirmation: 'alice', username: 'alice', acknowledged: true, requiresPassword: true, password: 'x' })).toBe(true);
    expect(isDeletionFormReady({ confirmation: 'alice', username: 'alice', acknowledged: false, requiresPassword: true, password: 'x' })).toBe(false);
    expect(isDeletionFormReady({ confirmation: 'alice', username: 'alice', acknowledged: true, requiresPassword: true, password: '' })).toBe(false);
    expect(isDeletionFormReady({ confirmation: '@alice', username: 'alice', acknowledged: true, requiresPassword: false, password: '' })).toBe(true);
    expect(isConfirmationValid('bob', 'alice')).toBe(false);
    expect(hasPasswordProvider(['password'])).toBe(true);
    expect(hasPasswordProvider(['google.com'])).toBe(false);
    expect(ACCOUNT_DELETION_IMPACT.length).toBeGreaterThanOrEqual(6);
  });
});

describe('AccountDeletionError shape', () => {
  it('carries a stable code and HTTP status', () => {
    const error = new AccountDeletionError('reauth_required', 401);
    expect(error.code).toBe('reauth_required');
    expect(error.status).toBe(401);
  });
});
