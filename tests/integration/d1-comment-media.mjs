import assert from 'node:assert/strict';

const port = Number(process.env.CONNECT_D1_INTEGRATION_PORT || 8796);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
const origin = `http://127.0.0.1:${port}`;
const seed = Date.now().toString(36);
const headers = (cookie, extra = {}) => ({ Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...extra });

async function send(path, body, cookie, status) {
  const response = await fetch(origin + path, {
    method: 'POST', headers: headers(cookie, { 'Content-Type': 'application/json' }), body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, status, `${path} ${JSON.stringify(result)}`);
  return result;
}

async function register(name) {
  const response = await fetch(origin + '/api/auth/sign-up/email', {
    method: 'POST', headers: headers(null, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ name, email: `${name}-${seed}@example.test`, password: 'local-fixture-password' }),
  });
  const account = await response.json();
  assert.equal(response.status, 200, JSON.stringify(account));
  const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  assert.ok(cookie, 'Better Auth must issue a session cookie');
  return { cookie, id: account.user.id };
}

const alice = await register('alice');
const bob = await register('bob');
const publicPost = (await send('/api/posts', { body: 'public fixture' }, alice.cookie, 201)).post;
const privatePost = (await send('/api/posts', { body: 'private fixture', visibility: 'private' }, alice.cookie, 201)).post;
const profilePath = '/api/profiles/' + encodeURIComponent(alice.id);
const metadata = await fetch(origin + profilePath + '?includePosts=false');
assert.equal(metadata.status, 200);
assert.equal(metadata.headers.get('x-connect-db-reads'), '1');
const projection = await metadata.json();
assert.equal(projection.profile.id, alice.id);
assert.equal(Object.hasOwn(projection.profile, 'email'), false);
assert.deepEqual(projection.posts, []);
assert.equal(projection.nextCursor, null);
const ownerMetadata = await fetch(origin + profilePath + '?includePosts=false', { headers: headers(alice.cookie) });
assert.equal((await ownerMetadata.json()).profile.email, `alice-${seed}@example.test`);
const publicProfile = await fetch(origin + profilePath).then(response => response.json());
assert.equal(Object.hasOwn(publicProfile.profile, 'email'), false);
assert.ok(publicProfile.posts.some(post => post.id === publicPost.id));
const publicSearch = await fetch(origin + '/api/search?tab=users&query=alice').then(response => response.json());
const matchingProfile = publicSearch.profiles.find(profile => profile.id === alice.id);
assert.ok(matchingProfile);
assert.equal(Object.hasOwn(matchingProfile, 'email'), false);
const postPath = `/api/posts/${publicPost.id}`;
const privatePath = `/api/posts/${privatePost.id}`;
const parent = await send(postPath + '/comments', { body: 'parent' }, alice.cookie, 201);
assert.equal((await fetch(origin + privatePath, { headers: headers(bob.cookie) })).status, 404);
const ownerDetail = await fetch(origin + privatePath, { headers: headers(alice.cookie) });
assert.equal(ownerDetail.status, 200, 'opening a private D1 post must not fall back to Firestore');
assert.equal((await ownerDetail.json()).commentsSource, 'd1');
await send(privatePath + '/comments', { body: 'permission check' }, bob.cookie, 404);
await send(postPath + '/comments', { body: 'guest' }, null, 401);
const privateComment = await send(privatePath + '/comments', { body: 'owner only' }, alice.cookie, 201);
await send(postPath + '/comments', { body: 'wrong parent', parentCommentId: privateComment.id }, bob.cookie, 409);
const blob = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=', 'base64')], { type: 'image/png' });
const protectedPostMedia = `/media/posts/${alice.id}/${crypto.randomUUID()}.png`;
assert.equal((await fetch(origin + protectedPostMedia, { method: 'PUT', headers: headers(alice.cookie), body: blob })).status, 201);
await send('/api/posts', { visibility: 'private', media: [{ kind: 'image', url: protectedPostMedia }] }, alice.cookie, 201);
await send('/api/posts', { media: [{ kind: 'image', url: protectedPostMedia }] }, bob.cookie, 422);
await send('/api/posts', { body: 'wrong quote source', quotedPostId: privatePost.id }, bob.cookie, 404);
assert.equal((await fetch(origin + protectedPostMedia)).status, 404);
assert.equal((await fetch(origin + protectedPostMedia, { headers: headers(alice.cookie) })).status, 200);
const replyId = crypto.randomUUID();
const keys = Array.from({ length: 2 }, (_, index) => `d1-comment-media/${bob.id}/${publicPost.id}/${replyId}/image_${index}.png`);
for (const key of keys) {
  const response = await fetch(origin + '/media/' + key, { method: 'PUT', headers: headers(bob.cookie), body: blob });
  assert.equal(response.status, 201, await response.text());
  assert.equal((await fetch(origin + '/media/' + key)).status, 404, 'unreferenced upload must be inaccessible');
}
const input = { id: replyId, body: '', parentCommentId: parent.id, mediaKeys: keys };
const reply = await send(postPath + '/comments', input, bob.cookie, 201);
assert.equal(reply.parentCommentId, parent.id);
assert.deepEqual(reply.media.map(item => item.key), keys);
assert.deepEqual(await send(postPath + '/comments', input, bob.cookie, 200), reply);
const saved = await fetch(origin + postPath, { headers: headers(alice.cookie) }).then(response => response.json());
assert.equal(saved.comments.filter(item => item.id === replyId).length, 1);
assert.deepEqual(saved.comments.find(item => item.id === replyId).media.map(item => item.key), keys);
assert.equal((await fetch(origin + reply.media[0].url)).status, 200);

const privateMediaPath = `/media/d1-comment-media/${alice.id}/${privatePost.id}/${crypto.randomUUID()}/image_1.png`;
const privateId = privateMediaPath.split('/').at(-2);
assert.equal((await fetch(origin + privateMediaPath, { method: 'PUT', headers: headers(alice.cookie), body: blob })).status, 201);
await send(privatePath + '/comments', { id: privateId, mediaKeys: [privateMediaPath.slice('/media/'.length)] }, alice.cookie, 201);
assert.equal((await fetch(origin + privateMediaPath, { headers: headers(alice.cookie) })).status, 200);
assert.equal((await fetch(origin + privateMediaPath, { headers: headers(bob.cookie) })).status, 404);
assert.equal((await fetch(origin + privateMediaPath)).status, 404);
console.log('D1/R2 integration passed with Better Auth sessions, two account scopes, image-only nested replies and idempotent retry');
