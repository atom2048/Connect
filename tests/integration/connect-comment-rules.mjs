import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { initializeApp as initializeAdminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, Timestamp as AdminTimestamp, FieldValue, FieldPath } from 'firebase-admin/firestore';
import { commitFirebaseComment, firebaseCommentEndpoint } from '../../worker/firebaseComments.ts';
import { archiveLegacyQuoteSnapshots } from '../../functions/lib/legacy-quote-archive.js';
import { publishScheduledPost, publishScheduledPosts, scheduledPostTaskTime } from '../../functions/lib/scheduled-posts.js';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectStorageEmulator, getStorage, ref as storageRef, uploadBytes, getMetadata } from 'firebase/storage';
import { connectAuthEmulator, getAuth, signInAnonymously } from 'firebase/auth';
import { collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, serverTimestamp, setDoc, updateDoc, Timestamp, where, query, writeBatch } from 'firebase/firestore';

const projectId = 'demo-connect-ux';
const createClient = async name => {
  const app = initializeApp({ projectId, apiKey: 'demo-key', storageBucket: projectId + '.appspot.com' }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const { user } = await signInAnonymously(auth);
  const storage = getStorage(app);
  if (process.env.FIREBASE_STORAGE_EMULATOR_HOST) connectStorageEmulator(storage, '127.0.0.1', 9199);
  return { app, db, storage, uid: user.uid, token: await user.getIdToken() };
};
const adminApp = initializeAdminApp({ projectId });
const admin = getAdminFirestore(adminApp);
const { createContentHandler } = await import('../../api/content.js');
const legacyBucket = projectId + '.appspot.com';
process.env.FIREBASE_STORAGE_BUCKET = legacyBucket;
const signRequests = [];
const handleContent = createContentHandler(admin,
  request => getAdminAuth(adminApp).verifyIdToken(request.headers.authorization.slice(7)),
  async (bucket, path) => {
    signRequests.push({ bucket, path });
    return `https://storage.googleapis.com/${bucket}/${path}`;
  });
const server = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  request.body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  response.status = code => { response.statusCode = code; return response; };
  response.json = body => response.end(JSON.stringify(body));
  await handleContent(request, response);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const content = async (token, body, status = 200) => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status);
  return response.json();
};
const owner = await createClient('owner');
const replyAuthor = await createClient('reply');
try {
  await setDoc(doc(owner.db, 'posts', 'public-post'), { userId: owner.uid, text: 'public', visibility: 'public', createdAt: serverTimestamp(), commentsCount: 0 });
  await setDoc(doc(owner.db, 'posts', 'private-post'), { userId: owner.uid, text: 'private', visibility: 'private', createdAt: serverTimestamp() });
  await setDoc(doc(owner.db, 'scheduledPosts', 'scheduled'), { userId: owner.uid, text: 'scheduled', visibility: 'public', scheduledAt: Timestamp.fromMillis(Date.now() + 600_000), publishedAt: null, createdAt: serverTimestamp() });
  const legacyUrl = path => `https://firebasestorage.googleapis.com/v0/b/${legacyBucket}/o/${encodeURIComponent(path)}?alt=media`;
  const postObject = `posts/${owner.uid}/legacy-object.bin`;
  const commentObject = `comments/${owner.uid}/legacy-object.bin`;
  const privatePost = admin.doc('posts/private-post');
  const legacyPrivateComment = admin.doc('comments/legacy-private');
  await privatePost.update({ attachments: [{ url: legacyUrl(postObject) }] });
  await legacyPrivateComment.create({ postId: privatePost.id, userId: owner.uid, attachments: [{ url: legacyUrl(commentObject) }] });
  const legacyMediaRequest = { action: 'legacy-media', postId: privatePost.id, source: legacyUrl(postObject) };
  await content(null, legacyMediaRequest, 404);
  await content(replyAuthor.token, legacyMediaRequest, 404);
  await content(owner.token, { ...legacyMediaRequest, source: legacyUrl(postObject + 'other') }, 404);
  await content(owner.token, { ...legacyMediaRequest, postId: 'public-post', commentId: legacyPrivateComment.id, source: legacyUrl(commentObject) }, 404);
  assert.equal(signRequests.length, 0);
  assert.equal((await content(owner.token, legacyMediaRequest)).url, `https://storage.googleapis.com/${legacyBucket}/${postObject}`);
  await content(owner.token, { ...legacyMediaRequest, commentId: legacyPrivateComment.id, source: legacyUrl(commentObject) });
  assert.deepEqual(signRequests, [{ bucket: legacyBucket, path: postObject }, { bucket: legacyBucket, path: commentObject }]);
  await legacyPrivateComment.update({ deletedAt: FieldValue.serverTimestamp() });
  await content(owner.token, { ...legacyMediaRequest, commentId: legacyPrivateComment.id, source: legacyUrl(commentObject) }, 404);
  if (process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    for (const collection of ['posts', 'comments']) {
      const path = `${collection}/${owner.uid}/legacy-object.bin`;
      const ownerRef = storageRef(owner.storage, path);
      await uploadBytes(ownerRef, new Uint8Array([1, 2, 3]), { contentType: 'image/png' });
      assert.equal((await getMetadata(ownerRef)).size, 3);
      await assert.rejects(getMetadata(storageRef(replyAuthor.storage, path)), { code: 'storage/unauthorized' });
    }
  }
  const legacyQuote = admin.doc('posts/legacy-quote');
  await legacyQuote.create({
    userId: owner.uid, text: 'This is an old quote', createdAt: AdminTimestamp.now(),
    visibility: 'public', quotedPostId: 'private-post', quotedPostSnapshot: { text: 'archived private content' },
  });
  await assert.rejects(getDoc(doc(replyAuthor.db, 'posts', legacyQuote.id)), { code: 'permission-denied' });
  const archiveOptions = { FieldPath, FieldValue, pageSize: 2 };
  const audit = await archiveLegacyQuoteSnapshots(admin, archiveOptions);
  assert.equal(audit.candidates, 1);
  assert.equal(audit.archived, 0);
  const migration = await archiveLegacyQuoteSnapshots(admin, { ...archiveOptions, apply: true });
  assert.equal(migration.archived, 1);
  const archivedDocument = await admin.collection('legacyPostQuoteSnapshots').doc(legacyQuote.id).collection('revisions').get();
  assert.equal(archivedDocument.docs[0].data().quotedPostSnapshot.text, 'archived private content');
  await assert.rejects(getDoc(doc(replyAuthor.db, archivedDocument.docs[0].ref.path)), { code: 'permission-denied' });
  const sanitizedQuote = (await getDoc(doc(replyAuthor.db, 'posts', legacyQuote.id))).data();
  assert.equal(sanitizedQuote.quotedPostId, 'private-post');
  assert.ok(!('quotedPostSnapshot' in sanitizedQuote));
  assert.equal((await archiveLegacyQuoteSnapshots(admin, { ...archiveOptions, apply: true })).archived, 0);
  await legacyQuote.delete();
  const writeMs = [];
  const save = (client, postId, parentId, text, attachments = [], userId = client.uid) => {
    const comment = doc(collection(client.db, 'comments'));
    const batch = writeBatch(client.db);
    batch.set(comment, { postId, parentId, text, attachments, userId, createdAt: serverTimestamp() });
    if (postId === 'public-post') batch.update(doc(client.db, 'posts', postId), { commentsCount: 1 });
    const started = performance.now();
    return batch.commit().then(() => {
      writeMs.push(Math.round(performance.now() - started));
      return comment.id;
    });
  };
  const friendshipId = [owner.uid, replyAuthor.uid].sort().join('_');
  const request = { userId: owner.uid, requester: owner.uid, friendId: replyAuthor.uid, status: 'pending' };
  const requestRef = doc(owner.db, 'friendships', friendshipId);
  await setDoc(requestRef, request);
  await assert.rejects(updateDoc(requestRef, { status: 'accepted' }), { code: 'permission-denied' });
  await updateDoc(doc(replyAuthor.db, 'friendships', friendshipId), { status: 'accepted', acceptEventId: 'accepted-by-recipient' });
  await setDoc(doc(owner.db, 'posts', 'friends-post'), { userId: owner.uid, text: 'friends', visibility: 'friends', createdAt: serverTimestamp() });
  await save(replyAuthor, 'friends-post', null, 'accepted friend');
  const root = await save(owner, 'public-post', null, 'text only');
  await assert.rejects(getDoc(doc(replyAuthor.db, 'posts', 'private-post')), { code: 'permission-denied' });
  await assert.rejects(getDocs(collection(replyAuthor.db, 'posts')), { code: 'permission-denied' });
  assert.equal((await getDoc(doc(replyAuthor.db, 'posts', 'friends-post'))).exists(), true);
  const privateComment = await save(owner, 'private-post', null, 'owner only');
  await assert.rejects(getDoc(doc(replyAuthor.db, 'comments', privateComment)), { code: 'permission-denied' });
  await assert.rejects(getDocs(query(collection(replyAuthor.db, 'comments'), where('postId', '==', 'private-post'))), { code: 'permission-denied' });
  assert.ok((await getDocs(query(collection(replyAuthor.db, 'comments'), where('postId', '==', 'public-post')))).size >= 1);
  const guestFeed = await content(null, { action: 'feed' });
  assert.deepEqual(guestFeed.posts.map(item => item.id), ['public-post']);
  const authenticatedFeed = await content(replyAuthor.token, { action: 'feed' });
  assert.ok(authenticatedFeed.posts.some(item => item.id === 'friends-post'));
  assert.ok(authenticatedFeed.posts.every(item => item.id !== 'private-post'));
  const friendLookup = await content(replyAuthor.token, { action: 'posts-by-id', ids: ['private-post', 'public-post'] });
  assert.deepEqual(friendLookup.posts.map(item => item.id), ['public-post']);
  const ownerLookup = await content(owner.token, { action: 'profile-comments', authorId: owner.uid });
  assert.ok(ownerLookup.comments.some(item => item.id === privateComment));
  const friendProfile = await content(replyAuthor.token, { action: 'profile-comments', authorId: owner.uid });
  assert.ok(friendProfile.comments.every(item => item.id !== privateComment));
  await content('invalid', { action: 'feed' }, 401);
  const image = { kind: 'image', name: 'fixture.png', storagePath: 'fixture', url: '/media/fixture' };
  const reply = await save(replyAuthor, 'public-post', root, '', [image]);
  const nested = await save(owner, 'public-post', reply, 'with attachments', [image, { ...image, name: 'second.png' }]);
  assert.equal((await getDoc(doc(owner.db, 'comments', nested))).data().attachments.length, 2);
  await assert.rejects(save(replyAuthor, 'private-post', null, 'denied'), { code: 'permission-denied' });
  await assert.rejects(save(replyAuthor, 'public-post', 'missing-parent', 'denied'), { code: 'permission-denied' });
  await assert.rejects(save(replyAuthor, 'public-post', root, 'forged owner', [], owner.uid), { code: 'permission-denied' });
  await assert.rejects(getDoc(doc(replyAuthor.db, 'scheduledPosts', 'scheduled')), { code: 'permission-denied' });
  await assert.rejects(save(replyAuthor, 'scheduled', null, 'before publication'), { code: 'permission-denied' });
  const endpoint = firebaseCommentEndpoint(projectId);
  const emulatorEndpoint = { ...endpoint, url: endpoint.url.replace('https://firestore.googleapis.com', 'http://127.0.0.1:8080') };
  const relayId = 'worker-image-reply';
  const media = [0, 1].map(index => {
    const key = `comment-media/${replyAuthor.uid}/public-post/${relayId}/asset-${index}.png`;
    return { key, url: '/media/' + key, kind: 'image', mimeType: 'image/png', size: 33 };
  });
  const input = { id: relayId, postId: 'public-post', userId: replyAuthor.uid, body: '', parentCommentId: nested, images: media };
  const bearer = 'Bearer ' + replyAuthor.token;
  const originalCount = (await admin.doc('posts/public-post').get()).data().commentsCount;
  const [first, second] = await Promise.all([
    commitFirebaseComment(emulatorEndpoint, bearer, input),
    commitFirebaseComment(emulatorEndpoint, bearer, input),
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 201]);
  assert.ok(first.ok && second.ok && first.createdAt === second.createdAt);
  const relayed = (await getDoc(doc(owner.db, 'comments', relayId))).data();
  assert.equal(relayed.parentId, nested);
  assert.deepEqual(relayed.attachments.map(item => item.storagePath), media.map(item => item.key));
  assert.equal((await admin.doc('posts/public-post').get()).data().commentsCount, originalCount + 1);
  assert.equal((await commitFirebaseComment(emulatorEndpoint, bearer, { ...input, body: 'changed' })).status, 409);
  assert.equal((await commitFirebaseComment(emulatorEndpoint, bearer, {
    ...input, id: 'private-relay', postId: 'private-post', parentCommentId: null, images: [], body: 'restricted',
  })).status, 403);
  assert.equal((await admin.doc('comments/private-relay').get()).exists, false);
  const quoteRef = doc(owner.db, 'scheduledPosts', 'quote-1');
  await setDoc(quoteRef, {
    userId: owner.uid, text: 'scheduled quote', visibility: 'public', quotedPostId: 'public-post',
    scheduledAt: Timestamp.fromMillis(Date.now() + 600_000), createdAt: serverTimestamp(), publishedAt: null,
  });
  const pendingRef = admin.doc('scheduledPosts/quote-1');
  const firstDue = (await pendingRef.get()).data().scheduledAt.toMillis();
  assert.equal(scheduledPostTaskTime(firstDue, Date.now()), firstDue);
  assert.equal((await publishScheduledPost(admin, AdminTimestamp, { id: 'quote-1', ref: pendingRef }, { expectedDueAt: firstDue })).status, 'pending');
  await updateDoc(quoteRef, { scheduledAt: Timestamp.fromMillis(Date.now() + 900_000) });
  assert.equal((await publishScheduledPost(admin, AdminTimestamp, { id: 'quote-1', ref: pendingRef }, { expectedDueAt: firstDue })).status, 'obsolete');
  await updateDoc(doc(owner.db, 'posts', 'public-post'), { visibility: 'private' });
  await admin.doc('scheduledPosts/quote-1').update({ scheduledAt: AdminTimestamp.fromMillis(Date.now() - 1) });
  await publishScheduledPosts(admin, AdminTimestamp);
  const published = (await admin.doc('posts/quote-1').get()).data();
  assert.equal((await publishScheduledPost(admin, AdminTimestamp, { id: 'quote-1', ref: pendingRef })).status, 'obsolete');
  assert.equal(published.quoteUnavailableAtPublication, true);
  assert.ok(published.publishedAt.toMillis() > published.createdAt.toMillis());
  assert.ok(published.publishedAt.toMillis() >= published.scheduledAt.toMillis());
  assert.equal((await admin.doc('scheduledPosts/quote-1').get()).exists, false);
  assert.equal((await admin.doc('posts/scheduled').get()).exists, false);
  console.log(JSON.stringify({ firestoreEmulatorBatchCommitMs: writeMs }));
  console.log('Firestore integration passed: text, image, nested media, permissions, REST relay idempotence, rescheduling and quote publication');
} finally {
  server.close();
  await Promise.all([deleteApp(owner.app), deleteApp(replyAuthor.app), deleteAdminApp(adminApp)]);
}
