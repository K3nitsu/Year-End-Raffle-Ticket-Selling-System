import { extractGcashReference } from './gcashReference';

export interface ReceiptReading {
  reference: string | null;
  text: string;
}

const OCR_BASE = '/ocr';

/**
 * Reads the GCash reference number from a receipt screenshot, in the
 * buyer's browser. The OCR engine and model are served from this site
 * (public/ocr) and loaded only when a screenshot is chosen.
 */
export async function readReceiptReference(
  file: Blob,
  onProgress?: (fraction: number) => void,
): Promise<ReceiptReading> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    workerPath: `${OCR_BASE}/worker.min.js`,
    corePath: OCR_BASE,
    langPath: OCR_BASE,
    gzip: true,
    workerBlobURL: false,
    logger: (message: { status: string; progress: number }) => {
      if (message.status === 'recognizing text') onProgress?.(message.progress);
    },
  });
  try {
    const image = await upscaleIfSmall(file);
    const { data } = await worker.recognize(image);
    let reference = extractGcashReference(data.text);
    if (!reference && /r[e3]f|reference/i.test(data.text)) {
      // The label is there but the number did not read cleanly: try again on a
      // high-contrast copy (helps with dark mode and faint text).
      const contrast = await highContrast(file);
      if (contrast) {
        const second = await worker.recognize(contrast);
        reference = extractGcashReference(second.data.text);
        return { reference, text: `${data.text}\n${second.data.text}` };
      }
    }
    return { reference, text: data.text };
  } finally {
    await worker.terminate();
  }
}

async function loadBitmap(file: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file);
  } catch {
    return null;
  }
}

/** Small screenshots read badly; scale them up so text is at least ~20px high. */
async function upscaleIfSmall(file: Blob): Promise<Blob | HTMLCanvasElement> {
  const bitmap = await loadBitmap(file);
  if (!bitmap || bitmap.width >= 900) return file;
  const scale = Math.min(3, 1200 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Grayscale, auto-inverted to dark text on white, with stretched contrast. */
async function highContrast(file: Blob): Promise<HTMLCanvasElement | null> {
  const bitmap = await loadBitmap(file);
  if (!bitmap) return null;
  const scale = bitmap.width < 900 ? Math.min(3, 1200 / bitmap.width) : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = image.data;
  let total = 0;
  for (let i = 0; i < px.length; i += 4) {
    const gray = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    px[i] = gray;
    total += gray;
  }
  const invert = total / (px.length / 4) < 110; // mostly dark: dark mode
  for (let i = 0; i < px.length; i += 4) {
    let gray = px[i];
    if (invert) gray = 255 - gray;
    gray = gray < 150 ? 0 : 255;
    px[i] = px[i + 1] = px[i + 2] = gray;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
