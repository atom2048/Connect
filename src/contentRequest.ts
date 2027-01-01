import { beginCommentCountRead, reconcileCommentCounts } from './commentCounts.ts';

export type ContentCursor = { id: string; seconds: number; nanoseconds: number };
type ContentPage = { posts?: unknown[]; comments?: unknown[]; cursor?: ContentCursor | null };
type Viewer = { uid: string; getIdToken(): Promise<string> } | null;

let initialReadStarted = false;
let primedFeed: { viewerId: string; request: Promise<ContentPage> } | undefined;

async function requestContent(input: Record<string, unknown>, user: Viewer): Promise<ContentPage> {
  const countRead = beginCommentCountRead();
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (user) headers.set('Authorization', `Bearer ${await user.getIdToken()}`);
  const response = await fetch('/api/content', { method: 'POST', headers, body: JSON.stringify(input), cache: 'no-store' });
  if (!response.ok) {
    const error = new Error('投稿の取得に失敗しました') as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const payload: ContentPage = await response.json();
  if (Array.isArray(payload.posts)) reconcileCommentCounts(payload.posts, countRead);
  return payload;
}

export function primeInitialFeed(user: Viewer): void {
  if (initialReadStarted || primedFeed) return;
  const request = requestContent({ action: 'feed', cursor: null, limit: 10 }, user);
  const primed = { viewerId: user?.uid ?? '', request };
  primedFeed = primed;
  const clear = (): void => {
    if (primedFeed === primed) primedFeed = undefined;
  };
  void request.catch(clear);
  setTimeout(clear, 8_000);
}

export async function readContent(input: Record<string, unknown>, user: Viewer): Promise<ContentPage> {
  if (input.action === 'feed' && input.cursor === null && input.limit === 10) {
    initialReadStarted = true;
    const primed = primedFeed;
    primedFeed = undefined;
    if (primed && primed.viewerId === (user?.uid ?? '')) {
      try {
        return await primed.request;
      } catch { /* Retry through the normal content request. */ }
    }
  }
  return requestContent(input, user);
}
