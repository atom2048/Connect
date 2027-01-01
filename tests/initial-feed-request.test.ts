import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const first = { action: 'feed', cursor: null, limit: 10 };
const user = (uid: string) => ({ uid, getIdToken: async () => 'fixture-' + uid });

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('initial feed request', () => {
  it('shares the first request with the viewer who started it', async () => {
    const fetchContent = vi.fn(async (_url: string, _request: RequestInit) => Response.json({ posts: [{ id: 'one' }] }));
    vi.stubGlobal('fetch', fetchContent);
    const { primeInitialFeed, readContent } = await import('../src/contentRequest.ts');
    primeInitialFeed(user('one'));
    const result = await readContent(first, user('one'));
    expect(result.posts).toEqual([{ id: 'one' }]);
    expect(fetchContent).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchContent.mock.calls[0]?.[1].headers).get('Authorization')).toBe('Bearer fixture-one');
  });

  it('uses a fresh request when the viewer changes', async () => {
    const fetchContent = vi.fn(async (_url: string, request: RequestInit) => Response.json({
      posts: [{ id: new Headers(request.headers).get('Authorization') }],
    }));
    vi.stubGlobal('fetch', fetchContent);
    const { primeInitialFeed, readContent } = await import('../src/contentRequest.ts');
    primeInitialFeed(user('previous'));
    expect((await readContent(first, user('current'))).posts).toEqual([{ id: 'Bearer fixture-current' }]);
    expect(fetchContent).toHaveBeenCalledTimes(2);
  });

  it('retries normally after a failed prime', async () => {
    const fetchContent = vi.fn(async () => Response.json({ posts: [] })).mockResolvedValueOnce(new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetchContent);
    const { primeInitialFeed, readContent } = await import('../src/contentRequest.ts');
    primeInitialFeed(null);
    expect((await readContent(first, null)).posts).toEqual([]);
    expect(fetchContent).toHaveBeenCalledTimes(2);
  });

  it('does not initiate another request if the page started first', async () => {
    const fetchContent = vi.fn(async () => Response.json({ posts: [] }));
    vi.stubGlobal('fetch', fetchContent);
    const { primeInitialFeed, readContent } = await import('../src/contentRequest.ts');
    const initial = readContent(first, null);
    primeInitialFeed(null);
    await initial;
    expect(fetchContent).toHaveBeenCalledTimes(1);
  });

  it('does not substitute a primed first page for a later page', async () => {
    const fetchContent = vi.fn(async (_url: string, request: RequestInit) => {
      const body = JSON.parse(String(request.body));
      return Response.json({ posts: [{ id: body.cursor?.id ?? 'first' }] });
    });
    vi.stubGlobal('fetch', fetchContent);
    const { primeInitialFeed, readContent } = await import('../src/contentRequest.ts');
    primeInitialFeed(null);
    const later = { ...first, cursor: { id: 'later', seconds: 23, nanoseconds: 0 } };
    expect((await readContent(later, null)).posts).toEqual([{ id: 'later' }]);
    expect((await readContent(first, null)).posts).toEqual([{ id: 'first' }]);
    expect(fetchContent).toHaveBeenCalledTimes(2);
  });
});
