export type ImagePreviewResult = { width: number; height: number; blob: Blob | null; encodeMs: number };

type PreviewLane = { worker: Worker | null; queue: Promise<unknown>; pending: number };

const lanes: PreviewLane[] = [];

function getPreviewLane(): PreviewLane {
  const maxWorkers = navigator.hardwareConcurrency >= 4 ? 2 : 1;
  const idle = lanes.find(lane => lane.pending === 0);
  if (idle) return idle;
  if (lanes.length < maxWorkers) {
    const lane: PreviewLane = { worker: null, queue: Promise.resolve(), pending: 0 };
    lanes.push(lane);
    return lane;
  }
  return lanes.reduce((least, lane) => lane.pending < least.pending ? lane : least);
}

export async function prepareImageOffThread(file: File, maxDimension: number, quality: number): Promise<ImagePreviewResult | null> {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') return null;
  const lane = getPreviewLane();
  lane.pending++;
  const result = lane.queue.then(() => {
    try {
      lane.worker ??= new Worker(new URL('./imagePreview.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return null;
    }
    const current = lane.worker;
    return new Promise<ImagePreviewResult | null>(resolve => {
      const cleanup = () => {
        clearTimeout(timeout);
        current.removeEventListener('error', fail);
        current.removeEventListener('message', receive);
      };
      const fail = () => {
        cleanup();
        current.terminate();
        lane.worker = null;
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
  const completed = result.finally(() => { lane.pending--; });
  lane.queue = completed.catch((): null => null);
  return completed;
}
