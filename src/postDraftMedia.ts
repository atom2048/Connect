import type { Attachment } from './types/domain.ts';

type DraftMedia = { images: File[]; video: File | null; imageAlts?: string[]; uploaded?: Attachment[] };

let database: Promise<IDBDatabase> | undefined;

function draftMediaDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('connect-post-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('media');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

async function draftMediaTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await draftMediaDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('media', mode);
    const request = operation(transaction.objectStore('media'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function saveDraftMedia(userId: string, draftId: string, media: DraftMedia): Promise<unknown> {
  if (!media.images.length && !media.video) return deleteDraftMedia(userId, draftId);
  return draftMediaTransaction('readwrite', store => store.put(media, JSON.stringify([userId, draftId])));
}

export function readDraftMedia(userId: string, draftId: string): Promise<DraftMedia | undefined> {
  return draftMediaTransaction('readonly', store => store.get(JSON.stringify([userId, draftId])));
}

export function deleteDraftMedia(userId: string, draftId: string): Promise<undefined> {
  return draftMediaTransaction('readwrite', store => store.delete(JSON.stringify([userId, draftId])));
}
