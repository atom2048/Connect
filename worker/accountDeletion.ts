/**
 * Account deletion (退会) — Cloudflare side.
 *
 * Scope of this module: everything that lives in Cloudflare D1 / R2 plus the
 * Better Auth identity rows that share the same D1 database. The Firebase
 * side (Firestore documents, Firebase Storage objects and the Firebase Auth
 * user) is handled by the Vercel function in `api/account-delete.js`, which
 * shares the step vocabulary and validation codes defined here. The client
 * orchestrates Cloudflare first and Firebase last, so the Firebase Auth user
 * — the credential the user retries with — is only removed after every data
 * store has confirmed deletion. See
 * ~/workspace/seo-aeo-geo/connect/policy-drafts/ACCOUNT_DELETION_DESIGN.md
 * (kept outside the repo) for the full design memo.
 *
 * Invariants:
 * - Authorization: the authenticated viewer may only delete their own
 *   account. `requesterId !== targetId` is rejected before any store is
 *   touched, and every adapter statement binds the target uid, so one user's
 *   rows can never match another user's deletion.
 * - Re-authentication: callers must present an identity whose `auth_time`
 *   (Firebase ID token claim, refreshed by reauthenticateWithCredential /
 *   reauthenticateWithPopup on the client) is at most
 *   REAUTH_MAX_AGE_SECONDS old. Better Auth sessions carry no auth_time and
 *   therefore cannot authorize deletion on their own.
 * - Confirmation: the user must type their own username. A single click can
 *   never start deletion.
 * - Idempotency: every step is a DELETE-by-owner / prefix delete. Re-running
 *   a completed step is a no-op that reports zero counts.
 * - Resumability: steps run in a fixed order and the identity step runs
 *   last. If a step fails, execution stops, the job row records which step
 *   failed, and the whole operation can be retried with the same (still
 *   valid) login. Media keys are collected by R2 prefix listing, not from
 *   database rows, so media cleanup still works after the rows are gone.
 * - Audit / retention: `account_deletion_jobs` keeps only the uid, step
 *   names, per-step counts, timestamps and a status. It never stores email,
 *   display name, post bodies or media keys. Completed job rows are the
 *   deletion audit log and are retained for 365 days (cleanup is an
 *   operator task documented in the design memo); failed/partial rows are
 *   retained until resolved. Moderation audit rows in D1
 *   (moderation_audit / moderation_snapshots) are operational records and
 *   are intentionally NOT deleted here; the design memo documents that
 *   policy and its retention limit.
 */

export const REAUTH_MAX_AGE_SECONDS = 300;

export const DELETION_STEP_NAMES = [
  'collect-media',
  'd1-content',
  'd1-poll-scrub',
  'r2-media',
  'better-auth-identity',
] as const;

export type DeletionStepName = (typeof DELETION_STEP_NAMES)[number];

export type DeletionStepResult = {
  step: DeletionStepName;
  status: 'completed' | 'failed';
  counts: Record<string, number>;
  errorCode?: string;
};

export type DeletionOutcome = {
  status: 'completed' | 'partial';
  targetId: string;
  steps: DeletionStepResult[];
  failedStep?: DeletionStepName;
};

export class AccountDeletionError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/**
 * Pure request validation shared (by contract) with api/_account-deletion-core.js.
 * Throws AccountDeletionError with a stable machine-readable code.
 */
export function validateDeletionRequest(input: {
  requesterId: string | null | undefined;
  targetId: string | null | undefined;
  confirmation: unknown;
  expectedConfirmation: string;
  authTimeSeconds: number | null | undefined;
  nowSeconds: number;
}): { targetId: string } {
  const { requesterId, targetId } = input;
  if (!requesterId) throw new AccountDeletionError('unauthorized', 401);
  if (!targetId || targetId !== requesterId) {
    // Deleting anyone else's account through this endpoint is impossible by
    // construction: the target is never taken from the request body in the
    // handler, and this check guards direct executor callers too.
    throw new AccountDeletionError('forbidden_target_mismatch', 403);
  }
  if (typeof input.confirmation !== 'string' || input.confirmation.trim() === ''
    || input.confirmation.trim() !== input.expectedConfirmation) {
    throw new AccountDeletionError('confirmation_mismatch', 400);
  }
  if (typeof input.authTimeSeconds !== 'number' || !Number.isFinite(input.authTimeSeconds)) {
    throw new AccountDeletionError('reauth_required', 401);
  }
  const age = input.nowSeconds - input.authTimeSeconds;
  if (age < -60 || age > REAUTH_MAX_AGE_SECONDS) {
    throw new AccountDeletionError('reauth_required', 401);
  }
  return { targetId };
}

/** Remove `uid` from embedded poll vote arrays; returns a new object. */
export function scrubPollVotes<T>(poll: T, uid: string): { poll: T; removed: number } {
  if (!poll || typeof poll !== 'object') return { poll, removed: 0 };
  const clone = JSON.parse(JSON.stringify(poll)) as Record<string, unknown>;
  let removed = 0;
  const options = Array.isArray(clone.options)
    ? clone.options
    : clone.options && typeof clone.options === 'object'
      ? Object.values(clone.options as Record<string, unknown>)
      : [];
  for (const option of options) {
    if (!option || typeof option !== 'object') continue;
    const record = option as Record<string, unknown>;
    if (Array.isArray(record.votes)) {
      const before = record.votes.length;
      record.votes = record.votes.filter((vote) => vote !== uid);
      removed += before - (record.votes as unknown[]).length;
    }
  }
  if (removed > 0 && typeof clone.totalVotes === 'number') {
    clone.totalVotes = Math.max(0, clone.totalVotes - removed);
  }
  return { poll: clone as T, removed };
}

/** R2 prefixes that can contain objects owned by one user. */
export function mediaPrefixesForUser(uid: string): string[] {
  return [`posts/${uid}/`, `profiles/${uid}/`, `stories/${uid}/`, `users/${uid}/`, `comments/${uid}/`];
}

export interface AccountDeletionAdapters {
  collectMediaKeys(uid: string): Promise<string[]>;
  deleteD1Content(uid: string): Promise<Record<string, number>>;
  scrubD1PollVotes(uid: string): Promise<number>;
  deleteMediaObjects(keys: string[]): Promise<number>;
  deleteBetterAuthIdentity(uid: string): Promise<Record<string, number>>;
  recordStep?(result: DeletionStepResult & { targetId: string }): Promise<void>;
}

/**
 * Execute the Cloudflare-side deletion in a fixed, resumable order.
 * Stops at the first failed step; the identity step is only reached when
 * every data step succeeded, so a partial failure never locks the user out
 * of retrying.
 */
export async function executeAccountDeletion(
  adapters: AccountDeletionAdapters,
  targetId: string,
): Promise<DeletionOutcome> {
  const steps: DeletionStepResult[] = [];
  const runStep = async (
    step: DeletionStepName,
    fn: () => Promise<Record<string, number>>,
  ): Promise<boolean> => {
    try {
      const counts = await fn();
      const result: DeletionStepResult = { step, status: 'completed', counts };
      steps.push(result);
      await adapters.recordStep?.({ ...result, targetId }).catch(() => {});
      return true;
    } catch (cause) {
      const result: DeletionStepResult = {
        step,
        status: 'failed',
        counts: {},
        errorCode: cause instanceof Error ? cause.message.slice(0, 80) : 'step_failed',
      };
      steps.push(result);
      await adapters.recordStep?.({ ...result, targetId }).catch(() => {});
      return false;
    }
  };

  let mediaKeys: string[] = [];
  if (!await runStep('collect-media', async () => {
    mediaKeys = await adapters.collectMediaKeys(targetId);
    return { mediaKeys: mediaKeys.length };
  })) return { status: 'partial', targetId, steps, failedStep: 'collect-media' };

  if (!await runStep('d1-content', () => adapters.deleteD1Content(targetId))) {
    return { status: 'partial', targetId, steps, failedStep: 'd1-content' };
  }
  if (!await runStep('d1-poll-scrub', async () => ({ pollVotesRemoved: await adapters.scrubD1PollVotes(targetId) }))) {
    return { status: 'partial', targetId, steps, failedStep: 'd1-poll-scrub' };
  }
  if (!await runStep('r2-media', async () => ({ mediaObjects: await adapters.deleteMediaObjects(mediaKeys) }))) {
    return { status: 'partial', targetId, steps, failedStep: 'r2-media' };
  }
  if (!await runStep('better-auth-identity', () => adapters.deleteBetterAuthIdentity(targetId))) {
    return { status: 'partial', targetId, steps, failedStep: 'better-auth-identity' };
  }
  return { status: 'completed', targetId, steps };
}

// ---------------------------------------------------------------------------
// D1 / R2 adapters (production)
// ---------------------------------------------------------------------------

type D1RunResult = { meta?: { changes?: number } };

interface MinimalD1 {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<D1RunResult>;
      all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
  };
}

interface MinimalR2 {
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: Array<{ key: string }>; truncated: boolean; cursor?: string }>;
  delete(key: string | string[]): Promise<void>;
}

/**
 * Ordered D1 deletions. Every statement binds exactly one uid (the target),
 * in either direction of a relationship, so no other user's rows can match.
 * Posts are deleted after their dependent rows; the posts_fts trigger in
 * migration 0000 removes the FTS rows when a post row is deleted.
 * moderation_audit / moderation_snapshots / post_reports rows about OTHER
 * users' posts are operational records and are retained per policy; rows
 * where the deleting user is the reporter/appealing user are removed.
 */
export const D1_CONTENT_DELETIONS: Array<{ table: string; sql: string }> = [
  { table: 'post_ai_consents', sql: 'DELETE FROM post_ai_consents WHERE author_id = ?' },
  { table: 'ai_author_preferences', sql: 'DELETE FROM ai_author_preferences WHERE user_id = ?' },
  { table: 'ai_user_daily_quota', sql: 'DELETE FROM ai_user_daily_quota WHERE user_id = ?' },
  { table: 'comments_by_user', sql: 'DELETE FROM comments WHERE author_id = ?' },
  { table: 'comments_on_user_posts', sql: 'DELETE FROM comments WHERE post_id IN (SELECT id FROM posts WHERE author_id = ?)' },
  { table: 'likes_by_user', sql: 'DELETE FROM likes WHERE user_id = ?' },
  { table: 'likes_on_user_posts', sql: 'DELETE FROM likes WHERE post_id IN (SELECT id FROM posts WHERE author_id = ?)' },
  { table: 'bookmarks_by_user', sql: 'DELETE FROM bookmarks WHERE user_id = ?' },
  { table: 'bookmarks_on_user_posts', sql: 'DELETE FROM bookmarks WHERE post_id IN (SELECT id FROM posts WHERE author_id = ?)' },
  { table: 'notifications_for_user', sql: 'DELETE FROM notifications WHERE user_id = ?' },
  { table: 'notifications_by_actor', sql: 'DELETE FROM notifications WHERE actor_id = ?' },
  { table: 'friendships', sql: 'DELETE FROM friendships WHERE requester_id = ? OR addressee_id = ?' },
  { table: 'blocks', sql: 'DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?' },
  { table: 'push_subscriptions', sql: 'DELETE FROM push_subscriptions WHERE user_id = ?' },
  { table: 'post_reports_by_user', sql: 'DELETE FROM post_reports WHERE reporter_id = ?' },
  { table: 'moderation_appeals_by_user', sql: 'DELETE FROM moderation_appeals WHERE user_id = ?' },
  { table: 'posts', sql: 'DELETE FROM posts WHERE author_id = ?' },
  { table: 'profiles', sql: 'DELETE FROM profiles WHERE id = ?' },
];

export function createD1R2Adapters(db: MinimalD1, media: MinimalR2 | undefined): AccountDeletionAdapters {
  return {
    async collectMediaKeys(uid) {
      if (!media) return [];
      const keys: string[] = [];
      for (const prefix of mediaPrefixesForUser(uid)) {
        let cursor: string | undefined;
        do {
          const page = await media.list({ prefix, cursor });
          page.objects.forEach((object) => keys.push(object.key));
          cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
      }
      // Media referenced from post bodies but stored under a non-prefixed
      // legacy key is covered by the Firestore-side storage cleanup; R2 keys
      // are always owner-prefixed in the current upload path.
      const rows = await db.prepare('SELECT media_json FROM posts WHERE author_id = ?')
        .bind(uid).all<{ media_json?: string | null }>().catch(() => ({ results: [] as Array<{ media_json?: string | null }> }));
      for (const row of rows.results ?? []) {
        if (!row.media_json) continue;
        try {
          const items = JSON.parse(row.media_json) as Array<Record<string, unknown>>;
          for (const item of items) {
            for (const field of ['storagePath', 'previewStoragePath', 'objectKey']) {
              const value = item?.[field];
              if (typeof value === 'string' && value.includes(`/${uid}/`)) keys.push(value);
            }
          }
        } catch { /* malformed legacy media json cannot block deletion */ }
      }
      return [...new Set(keys)];
    },

    async deleteD1Content(uid) {
      const counts: Record<string, number> = {};
      for (const entry of D1_CONTENT_DELETIONS) {
        const bindings = entry.sql.split('?').length - 1;
        const result = await db.prepare(entry.sql).bind(...Array(bindings).fill(uid)).run();
        counts[entry.table] = Number(result.meta?.changes ?? 0);
      }
      return counts;
    },

    async scrubD1PollVotes(uid) {
      const rows = await db.prepare('SELECT id, poll_json FROM posts WHERE poll_json IS NOT NULL')
        .bind().all<{ id: string; poll_json: string }>().catch(() => ({ results: [] as Array<{ id: string; poll_json: string }> }));
      let removed = 0;
      for (const row of rows.results ?? []) {
        let parsed: unknown;
        try { parsed = JSON.parse(row.poll_json); } catch { continue; }
        const result = scrubPollVotes(parsed, uid);
        if (result.removed > 0) {
          await db.prepare('UPDATE posts SET poll_json = ? WHERE id = ? AND poll_json = ?')
            .bind(JSON.stringify(result.poll), row.id, row.poll_json).run();
          removed += result.removed;
        }
      }
      return removed;
    },

    async deleteMediaObjects(keys) {
      if (!media || keys.length === 0) return 0;
      // R2 delete is idempotent: deleting a missing key succeeds silently.
      for (let i = 0; i < keys.length; i += 100) {
        await media.delete(keys.slice(i, i + 100));
      }
      return keys.length;
    },

    async deleteBetterAuthIdentity(uid) {
      const counts: Record<string, number> = {};
      const statements: Array<{ table: string; sql: string }> = [
        { table: 'session', sql: 'DELETE FROM session WHERE user_id = ?' },
        { table: 'account', sql: 'DELETE FROM account WHERE user_id = ?' },
        { table: 'user', sql: 'DELETE FROM user WHERE id = ?' },
      ];
      for (const entry of statements) {
        const result = await db.prepare(entry.sql).bind(uid).run();
        counts[entry.table] = Number(result.meta?.changes ?? 0);
      }
      return counts;
    },
  };
}

// ---------------------------------------------------------------------------
// Job / audit persistence (D1 account_deletion_jobs, migration 0010)
// ---------------------------------------------------------------------------

export async function recordDeletionJobStart(db: MinimalD1, uid: string): Promise<void> {
  const nowMs = Date.now();
  await db.prepare(`INSERT INTO account_deletion_jobs(uid, status, steps_json, attempt_count, requested_at, updated_at)
    VALUES(?, 'in_progress', '[]', 1, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET status = 'in_progress',
      attempt_count = account_deletion_jobs.attempt_count + 1, updated_at = excluded.updated_at`)
    .bind(uid, nowMs, nowMs).run();
}

export async function recordDeletionJobOutcome(db: MinimalD1, outcome: DeletionOutcome): Promise<void> {
  const nowMs = Date.now();
  await db.prepare(`UPDATE account_deletion_jobs SET status = ?, steps_json = ?, updated_at = ?,
      completed_at = CASE WHEN ? = 'completed' THEN ? ELSE completed_at END WHERE uid = ?`)
    .bind(outcome.status, JSON.stringify(outcome.steps), nowMs, outcome.status, nowMs, outcome.targetId).run()
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// HTTP handler: POST /api/account/deletion
// Body: { confirmation: string } — the confirmation must equal the caller's
// own username, resolved server-side from D1 profiles (falling back to the
// Firestore-side username check is unnecessary: a missing D1 profile falls
// back to the viewer's display name is NOT accepted; if no profile row
// exists the expected confirmation is the uid itself, which the settings
// screen shows only to the signed-in owner).
// The target is always the authenticated viewer; a target id in the body is
// ignored by design and additionally rejected by validateDeletionRequest if
// it does not match.
// ---------------------------------------------------------------------------

export interface AccountDeletionHandlerDeps {
  getViewer(request: Request): Promise<{ viewer: { id: string; authTime?: number } | null }>;
  getExpectedConfirmation(uid: string): Promise<string>;
  adapters: AccountDeletionAdapters;
  recordStart(uid: string): Promise<void>;
  recordOutcome(outcome: DeletionOutcome): Promise<void>;
  nowSeconds(): number;
}

export async function handleAccountDeletionRequest(
  request: Request,
  deps: AccountDeletionHandlerDeps,
): Promise<Response> {
  const json = (body: unknown, status: number) => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const { viewer } = await deps.getViewer(request);
  if (!viewer) return json({ error: 'unauthorized' }, 401);
  let body: { confirmation?: unknown; targetId?: unknown } = {};
  try { body = await request.json() as typeof body; } catch { return json({ error: 'invalid_body' }, 400); }
  try {
    const expected = await deps.getExpectedConfirmation(viewer.id);
    validateDeletionRequest({
      requesterId: viewer.id,
      targetId: typeof body.targetId === 'string' ? body.targetId : viewer.id,
      confirmation: body.confirmation,
      expectedConfirmation: expected,
      authTimeSeconds: viewer.authTime,
      nowSeconds: deps.nowSeconds(),
    });
  } catch (cause) {
    if (cause instanceof AccountDeletionError) return json({ error: cause.code }, cause.status);
    throw cause;
  }
  await deps.recordStart(viewer.id).catch(() => {});
  const outcome = await executeAccountDeletion(deps.adapters, viewer.id);
  await deps.recordOutcome(outcome).catch(() => {});
  return json(
    { status: outcome.status, steps: outcome.steps, failedStep: outcome.failedStep ?? null },
    outcome.status === 'completed' ? 200 : 500,
  );
}
