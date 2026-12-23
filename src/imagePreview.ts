export type ImagePreviewResult = { width: number; height: number; blob: Blob | null; encodeMs: number };

let worker: Worker | null = null;
let queue: Promise<unknown> = Promise.resolve();

export async function prepareImageOffThread(file: File, maxDimension: number, quality: number): Promise<ImagePreviewResult | null> {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') return null;
  const result = queue.then(() => {
    try {
      worker ??= new Worker(new URL('./imagePreview.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return null;
    }
    const current = worker;
    return new Promise<ImagePreviewResult | null>(resolve => {
      const cleanup = () => {
        clearTimeout(timeout);
        current.removeEventListener('error', fail);
        current.removeEventListener('message', receive);
      };
      const fail = () => {
        cleanup();
        current.terminate();
        if (worker === current) worker = null;
        resolve(null);
      };
      const receive = (event: MessageEvent<ImagePreviewResult | null>) => {
        cleanup();
        resolve(event.data);
      };
      const timeout = setTimeout(fail, 15_000);
      current.addEventListener('error', fail);
      current.addEventListener('message', receive);
      try { current.postMessage({ file, maxDimension, quality }); }
      catch { fail(); }
    });
  });
  queue = result.catch((): null => null);
  return result;
}
