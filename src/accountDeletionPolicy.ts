/**
 * Pure policy helpers for the account-deletion flow (no Firebase imports, so
 * the confirmation rules are unit-testable). The server re-validates every
 * rule here; these helpers only drive the UI state.
 */

/** What the settings screen must disclose before deletion starts. */
export const ACCOUNT_DELETION_IMPACT: string[] = [
  'プロフィール（表示名・ユーザー名・自己紹介・プロフィール画像・カバー画像）',
  'あなたの投稿・コメントと、それらに付いた画像・動画・添付ファイル',
  'あなたが付けたいいね・ブックマーク・リポスト',
  '友達関係（あなたの側からも相手の側からも解除されます）',
  'あなた宛て・あなたが送った通知と、この端末を含むPush通知の登録',
  'ストーリーとその閲覧・リアクション記録',
  'ログイン情報そのもの（削除後は同じアカウントで再ログインできません）',
];

export const ACCOUNT_DELETION_NOTICES: string[] = [
  '削除は取り消せません。削除したデータは復元できません。',
  '他の人の投稿に残した投票（アンケート）の票は取り除かれます。',
  'モデレーション（通報対応）の運用記録など、法令・運用上必要な記録は一定期間保持される場合があります。',
  '同じメールアドレスで再登録することは可能ですが、過去のデータは引き継がれません。',
];

/** The typed confirmation is the account's own username (without leading @). */
export function normalizeConfirmation(value: string): string {
  return value.trim().replace(/^@/, '');
}

export function isConfirmationValid(input: string, username: string): boolean {
  const expected = normalizeConfirmation(username || '');
  if (!expected) return false;
  return normalizeConfirmation(input || '') === expected;
}

/** Password re-entry is required only for email/password accounts. */
export function hasPasswordProvider(providerIds: string[]): boolean {
  return providerIds.includes('password');
}

export function primaryProviderId(providerIds: string[]): string {
  return providerIds.find((id) => id !== 'password') || providerIds[0] || '';
}

export function isDeletionFormReady(input: {
  confirmation: string;
  username: string;
  acknowledged: boolean;
  requiresPassword: boolean;
  password: string;
}): boolean {
  if (!input.acknowledged) return false;
  if (!isConfirmationValid(input.confirmation, input.username)) return false;
  if (input.requiresPassword && input.password.length === 0) return false;
  return true;
}
