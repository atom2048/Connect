import type { ImagePreviewResult } from './imagePreview.ts';

self.addEventListener('message', async (event: MessageEvent<{ file: File; maxDimension: number; quality: number }>) => {
  const { file, maxDimension, quality } = event.data;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const { width, height } = bitmap;
      const scale = Math.min(1, maxDimension / Math.max(width, height));
      const result: ImagePreviewResult = { width, height, blob: null, encodeMs: 0 };
      if (scale < 1 || file.size > 350 * 1024) {
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('preview_canvas_unavailable');
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const started = performance.now();
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
        result.encodeMs = performance.now() - started;
        if (blob.type === 'image/webp' && blob.size > 0 && blob.size < file.size) result.blob = blob;
      }
      self.postMessage(result);
    } finally {
      bitmap.close();
    }
  } catch {
    self.postMessage(null);
  }
});
