type CountState = {
  confirmed: number;
  pending: Map<string, 0 | 1 | -1>;
  completed: Set<string>;
  tail: Promise<void>;
  revision: number;
};

const counts = new Map<string, CountState>();
let revision = 0;

function normalize(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function displayed(state: CountState): number {
  let count = state.confirmed;
  for (const delta of state.pending.values()) count += delta;
  return Math.max(0, count);
}

export function getCommentCount(postId: string, fallback?: number): number {
  const state = counts.get(postId);
  return state ? displayed(state) : normalize(fallback);
}

function countElements(postId: string): NodeListOf<HTMLElement> {
  return document.querySelectorAll<HTMLElement>(`[data-comment-count-for="${CSS.escape(postId)}"]`);
}

function renderCount(postId: string, count: number): void {
  const text = String(count);
  for (const element of countElements(postId)) {
    if (element.textContent !== text) element.textContent = text;
  }
}

export function beginCommentCountRead(): number {
  return ++revision;
}

export function reconcileCommentCounts(posts: unknown[], request: number): void {
  if (!counts.size) return;
  for (const post of posts) {
    if (!post || typeof post !== 'object' || !('id' in post) || typeof post.id !== 'string') continue;
    const state = counts.get(post.id);
    // A request that overlaps a mutation can already include that mutation.
    if (!state || state.pending.size || request < state.revision) continue;
    const before = displayed(state);
    state.confirmed = normalize('commentsCount' in post ? post.commentsCount : undefined);
    state.revision = request;
    if (before !== displayed(state)) renderCount(post.id, displayed(state));
  }
}

export function mutateCommentCount<T>(
  postId: string,
  operationId: string,
  delta: 1 | -1,
  write: () => Promise<{ value: T; change: 0 | 1 | -1; count?: number }>,
): Promise<T> | undefined {
  let state = counts.get(postId);
  if (!state) {
    const initial = countElements(postId)[0]?.textContent;
    state = { confirmed: normalize(Number(initial)), pending: new Map(), completed: new Set(), tail: Promise.resolve(), revision };
    counts.set(postId, state);
  }
  if (state.pending.has(operationId)) return;

  const current = state;
  current.pending.set(operationId, current.completed.has(operationId) ? 0 : delta);
  current.revision = ++revision;
  renderCount(postId, displayed(current));

  // Serialize writes for a post so a returned server count cannot include a
  // later operation that still has a pending delta.
  const result = current.tail.then(async () => {
    try {
      const outcome = await write();
      current.confirmed = normalize(outcome.count ?? current.confirmed + outcome.change);
      current.completed.add(operationId);
      return outcome.value;
    } finally {
      current.pending.delete(operationId);
      current.revision = ++revision;
      renderCount(postId, displayed(current));
    }
  });
  current.tail = result.then(() => {}, () => {});
  return result;
}
