const SNAPSHOT_FIELDS = ['quotedPost', 'quotedPostSnapshot'];

function snapshotsIn(data) {
  return Object.fromEntries(SNAPSHOT_FIELDS.filter(field => data?.[field] != null).map(field => [field, data[field]]));
}

export async function archiveLegacyQuoteSnapshots(db, { FieldValue, FieldPath, apply = false, pageSize = 100 } = {}) {
  const posts = db.collection('posts');
  const order = posts.orderBy(FieldPath.documentId()).limit(pageSize);
  let next;
  const counts = { scanned: 0, candidates: 0, archived: 0 };

  do {
    const page = await (next ? order.startAfter(next) : order).get();
    if (page.empty) break;
    counts.scanned += page.docs.length;
    for (const candidate of page.docs) {
      if (!Object.keys(snapshotsIn(candidate.data())).length) continue;
      counts.candidates++;
      if (!apply) continue;
      const archived = await db.runTransaction(async transaction => {
        const current = await transaction.get(candidate.ref);
        const snapshots = snapshotsIn(current.data());
        if (!Object.keys(snapshots).length) return false;
        const { seconds, nanoseconds } = current.updateTime;
        const archive = db.collection('legacyPostQuoteSnapshots').doc(current.id)
          .collection('revisions').doc(`${seconds}-${nanoseconds}`);
        transaction.create(archive, {
          ...snapshots,
          sourceUpdateTime: current.updateTime,
          archivedAt: FieldValue.serverTimestamp(),
        });
        transaction.update(current.ref, Object.fromEntries(Object.keys(snapshots).map(field => [field, FieldValue.delete()])));
        return true;
      });
      if (archived) counts.archived++;
    }
    next = page.docs.at(-1);
    if (page.docs.length < pageSize) break;
  } while (next);

  return counts;
}
