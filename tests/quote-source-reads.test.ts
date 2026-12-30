import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolvePostQuoteSources } from '../src/db';

vi.mock('../src/firebase.ts', () => ({ app: {}, auth: { currentUser: null }, db: {} }));

describe('quote source reads', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('batches current sources and reuses matching references', async () => {
    const fetchContent = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
      posts: [
        { id: 'public-source', userId: 'author', visibility: 'public', text: 'Current text' },
        { id: 'second-source', userId: 'second-author', visibility: 'public', text: 'Second text' },
      ],
    }));
    vi.stubGlobal('fetch', fetchContent);

    const results = await resolvePostQuoteSources([
      { quotedPostId: 'public-source' },
      { quotedPostId: 'public-source' },
      { quotedPostId: 'second-source' },
      {},
    ]);

    expect(fetchContent).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchContent.mock.calls[0][1].body))).toEqual({
      action: 'posts-by-id',
      ids: ['public-source', 'second-source'],
    });
    const [source, duplicate, second, ordinary] = results;
    expect(source).toMatchObject({ id: 'public-source', text: 'Current text' });
    expect(duplicate).toBe(source);
    expect(second).toMatchObject({ id: 'second-source', text: 'Second text' });
    expect(ordinary).toBeNull();
  });

  it('omits a private source and skips a reference marked unavailable at publication', async () => {
    const fetchContent = vi.fn(async () => Response.json({
      posts: [{ id: 'private-source', userId: 'author', visibility: 'private', text: 'Private text' }],
    }));
    vi.stubGlobal('fetch', fetchContent);

    await expect(resolvePostQuoteSources([
      { quotedPostId: 'private-source' },
      { quotedPostId: 'previously-unavailable', quoteUnavailableAtPublication: true },
    ])).resolves.toEqual([null, null]);
    expect(fetchContent).toHaveBeenCalledTimes(1);
  });
});
