import { auth } from './firebase';
import { reauthenticateCurrentUser } from './auth';

export type AccountDeletionPhaseResult = {
  ok: boolean;
  phase: 'reauth' | 'cloudflare' | 'firebase' | 'done';
  error: string | null;
  /** Set when a data phase partially failed; the same call can be retried. */
  failedStep?: string | null;
  steps?: unknown;
};

type DeletionDeps = {
  reauthenticate: (password?: string) => Promise<{ error: string | null }>;
  getIdToken: () => Promise<string>;
  post: (path: string, token: string, body: unknown) => Promise<{ ok: boolean; status: number; payload: { status?: string; error?: string; failedStep?: string | null; steps?: unknown } | null }>;
  clearLocalState: (uid: string) => void;
  signOut: () => Promise<void>;
};

async function defaultPost(path: string, token: string, body: unknown) {
  const response = await fetch(path, {
    method: 'POST',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch((): null => null) as { status?: string; error?: string; failedStep?: string | null; steps?: unknown } | null;
  return { ok: response.ok, status: response.status, payload };
}

function defaultClearLocalState(uid: string): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.includes(uid)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch { /* storage may be unavailable; server-side deletion already done */ }
}

const defaultDeps: DeletionDeps = {
  reauthenticate: reauthenticateCurrentUser,
  getIdToken: async () => {
    if (!auth.currentUser) throw new Error('ログインが必要です');
    return auth.currentUser.getIdToken(true);
  },
  post: defaultPost,
  clearLocalState: defaultClearLocalState,
  signOut: async () => {
    const { signOut } = await import('firebase/auth');
    await signOut(auth).catch((): void => {});
  },
};

/**
 * Orchestrate a full account deletion:
 *   1. Re-authenticate (refreshes the ID token `auth_time`).
 *   2. Cloudflare side (Worker: D1 + R2 + Better Auth rows). If this fails,
 *      stop — the Firebase login still exists so the user can retry.
 *   3. Firebase side (Vercel function: Firestore + Storage + Firebase Auth
 *      user, deleted last). If this partially fails, retrying the whole
 *      flow is safe: every server step is idempotent.
 *   4. Clear per-user local state and sign out locally.
 */
export async function requestAccountDeletion(
  input: { confirmation: string; password?: string },
  deps: DeletionDeps = defaultDeps,
): Promise<AccountDeletionPhaseResult> {
  const uid = auth.currentUser?.uid || '';
  const reauth = await deps.reauthenticate(input.password);
  if (reauth.error) return { ok: false, phase: 'reauth', error: reauth.error };

  const token = await deps.getIdToken();
  const body = { confirmation: input.confirmation };

  const cloudflare = await deps.post('/api/account/deletion', token, body);
  if (!cloudflare.ok || cloudflare.payload?.status !== 'completed') {
    return {
      ok: false,
      phase: 'cloudflare',
      error: cloudflare.payload?.error || 'サーバー側データの削除が完了しませんでした。時間をおいて再試行してください。',
      failedStep: cloudflare.payload?.failedStep ?? null,
      steps: cloudflare.payload?.steps,
    };
  }

  const firebase = await deps.post('/api/account-delete', token, body);
  if (!firebase.ok || firebase.payload?.status !== 'completed') {
    return {
      ok: false,
      phase: 'firebase',
      error: firebase.payload?.error || 'アカウントの削除が完了しませんでした。再ログイン後にもう一度お試しください。',
      failedStep: firebase.payload?.failedStep ?? null,
      steps: firebase.payload?.steps,
    };
  }

  if (uid) deps.clearLocalState(uid);
  await deps.signOut();
  return { ok: true, phase: 'done', error: null };
}
