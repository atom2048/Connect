import type { CommentImage } from './commentMedia';

const validId = (value: string) => /^[A-Za-z0-9_-]{1,160}$/.test(value);

export type FirebaseCommentRequest = {
  id: string; postId: string; userId: string; body: string; parentCommentId: string | null; images: CommentImage[];
};

type FirestoreValue = {
  stringValue?: string; integerValue?: string; timestampValue?: string;
  nullValue?: null; arrayValue?: { values: FirestoreValue[] }; mapValue?: { fields: Record<string, FirestoreValue> };
};

type FirestoreDocument = { name?: string; fields?: Record<string, FirestoreValue> };

export function firebaseCommentEndpoint(projectId: string) {
  const database = `projects/${encodeURIComponent(projectId)}/databases/(default)`;
  return { database, url: `https://firestore.googleapis.com/v1/${database}/documents` };
}

function buildCommentWrite(database: string, input: FirebaseCommentRequest) {
  const { id, postId, userId, body, parentCommentId, images } = input;
  const name = `${database}/documents/comments/${id}`;
  return {
    writes: [
      {
        update: { name, fields: {
          postId: { stringValue: postId },
          userId: { stringValue: userId },
          text: { stringValue: body },
          parentId: parentCommentId === null ? { nullValue: null } : { stringValue: parentCommentId },
          likesCount: { integerValue: '0' },
          attachments: { arrayValue: { values: images.map(image => ({ mapValue: { fields: {
            id: { stringValue: image.key.split('/').at(-1) || '' },
            storagePath: { stringValue: image.key },
            kind: { stringValue: 'image' },
            url: { stringValue: image.url },
            mimeType: { stringValue: image.mimeType },
            size: { integerValue: String(image.size) },
          } } })) } },
        } },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: false },
      },
      {
        transform: { document: `${database}/documents/posts/${postId}`,
          fieldTransforms: [{ fieldPath: 'commentsCount', increment: { integerValue: '1' } }] },
        currentDocument: { exists: true },
      },
    ],
  };
}

export async function commitFirebaseComment(
  endpoint: ReturnType<typeof firebaseCommentEndpoint>,
  authorization: string,
  input: FirebaseCommentRequest,
) {
  if (!validId(input.id) || !validId(input.postId) || !validId(input.userId)
    || (input.parentCommentId !== null && !validId(input.parentCommentId))) {
    return { ok: false as const, status: 422, code: 'invalid_comment' };
  }
  const headers = { Authorization: authorization, 'Content-Type': 'application/json' };
  const send = (url: string, init: RequestInit) => fetch(url, { ...init, headers, signal: AbortSignal.timeout(6000) });
  const getExisting = async () => {
    const response = await send(`${endpoint.url}/comments/${input.id}`, { method: 'GET' });
    return response.ok ? await response.json() as FirestoreDocument : null;
  };
  let response: Response | null = null;
  try { response = await send(`${endpoint.url}:commit`, { method: 'POST', body: JSON.stringify(buildCommentWrite(endpoint.database, input)) }); }
  catch { /* Resolve a possibly committed request by its stable document ID. */ }
  if (response?.ok) {
    const accepted = await (response.json() as Promise<{ writeResults?: Array<{ transformResults?: Array<{ timestampValue?: string }> }> }>).catch((): null => null);
    const committedAt = Date.parse(accepted?.writeResults?.[0]?.transformResults?.[0]?.timestampValue || '');
    if (Number.isFinite(committedAt)) return { ok: true as const, status: 201, createdAt: committedAt };
  }
  const doc = await getExisting().catch((): null => null);
  if (doc) {
    const fields = doc.fields || {};
    const storedKeys = (fields.attachments?.arrayValue?.values || []).map(item => item.mapValue?.fields.storagePath?.stringValue);
    if (fields.userId?.stringValue !== input.userId || fields.postId?.stringValue !== input.postId
      || fields.text?.stringValue !== input.body || (fields.parentId?.stringValue ?? null) !== input.parentCommentId
      || JSON.stringify(storedKeys) !== JSON.stringify(input.images.map(image => image.key))) {
      return { ok: false as const, status: 409, code: 'comment_id_in_use' };
    }
    const createdAt = Date.parse(fields.createdAt?.timestampValue || '');
    if (Number.isFinite(createdAt)) return { ok: true as const, status: response?.ok ? 201 : 200, createdAt };
  }
  if (response && [400, 401, 403, 404, 409, 412].includes(response.status)) {
    return { ok: false as const, status: response.status === 401 ? 401 : response.status === 403 ? 403 : 409, code: 'firestore_comment_rejected' };
  }
  return { ok: false as const, status: 503, code: 'firestore_comment_commit_unknown' };
}
