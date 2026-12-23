export function isQuoteSourceAvailable(post, comment, postId, commentId, now) {
  if (!post || post.deletedAt || post.moderationStatus === 'removed'
    || (post.visibility || 'public') !== 'public' || post.publishedAt === null
    || (post.scheduledAt?.toMillis?.() || 0) > now) return false;
  return !commentId || Boolean(comment && !comment.deletedAt && comment.postId === postId);
}

const TASK_WAKE_INTERVAL_MS = 14 * 24 * 60 * 60 * 1000;

export function scheduledPostTaskTime(dueAt, now) {
  const wakeup = (Math.floor(now / TASK_WAKE_INTERVAL_MS) + 1) * TASK_WAKE_INTERVAL_MS;
  return Math.min(dueAt, wakeup);
}

async function canQuoteWithoutBlock(transaction, db, authorId, sourceAuthorIds) {
  const ids = new Set(sourceAuthorIds.filter(id => id && id !== authorId));
  const blocks = db.collection('userBlocks');
  const pairs = [...ids].flatMap(id => [[authorId, id], [id, authorId]]);
  if (!pairs.length) return true;
  const entries = await transaction.getAll(...pairs.map(([left, right]) => blocks.doc(`${left}_${right}`)));
  return entries.every((entry, index) => !entry.exists
    || entry.get('blockerId') !== pairs[index][0] || entry.get('blockedId') !== pairs[index][1]);
}

export async function publishScheduledPost(db, Timestamp, { id, ref }, { expectedDueAt, clock = Date.now } = {}) {
  return db.runTransaction(async transaction => {
    const current = (await transaction.get(ref)).data();
    const publishedAt = clock();
    const dueAt = current?.scheduledAt?.toMillis?.();
    if (!current || current.deletedAt || current.moderationStatus === 'removed'
      || current.publishedAt !== null || !Number.isSafeInteger(dueAt)
      || (expectedDueAt !== undefined && expectedDueAt !== dueAt)) return { status: 'obsolete' };
    if (dueAt > publishedAt) return { status: 'pending', dueAt };
    const postId = current.quotedPostId;
    const commentId = current.quotedCommentId;
    let quoteUnavailableAtPublication = false;
    if (postId) {
      const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
      const source = validId(postId) ? (await transaction.get(db.collection('posts').doc(postId))).data() : null;
      const comment = source && validId(commentId) ? (await transaction.get(db.collection('comments').doc(commentId))).data() : null;
      quoteUnavailableAtPublication = !isQuoteSourceAvailable(source, comment, postId, commentId, publishedAt)
        || !await canQuoteWithoutBlock(transaction, db, current.userId, [source?.userId, comment?.userId]);
    }
    transaction.create(db.collection('posts').doc(id), {
      ...current, publishedAt: Timestamp.fromMillis(publishedAt), quoteUnavailableAtPublication,
    });
    transaction.delete(ref);
    return { status: 'published' };
  });
}

export async function publishScheduledPosts(db, Timestamp, clock = Date.now) {
  const dueAt = Timestamp.fromMillis(clock());
  const due = await db.collection('scheduledPosts').where('scheduledAt', '<=', dueAt).orderBy('scheduledAt').limit(50).get();
  for (const snapshot of due.docs) {
    await publishScheduledPost(db, Timestamp, snapshot, { clock });
  }
}
