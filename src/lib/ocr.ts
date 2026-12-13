import { extractPaymentAmount, extractPaymentReference, type PaymentMethod } from './gcashReference';
import { detectOtherPaymentApp } from './acceptedApps';

export interface ReceiptReading {
  reference: string | null;
  /** Amount paid in pesos, as printed on the receipt. */
  amount: number | null;
  text: string;
  /** Another payment app (bank, e-wallet) named on the receipt, if any. */
  otherApp: string | null;
}

const OCR_BASE = '/ocr';

/**
 * Reads the reference number and amount from a receipt screenshot, in the
 * buyer's browser. The OCR engine and model are served from this site
 * (public/ocr) and loaded only when a screenshot is chosen.
 */
export async function readReceipt(
  file: Blob,
  method: PaymentMethod,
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
    let reference = extractPaymentReference(data.text, method);
    let amount = extractPaymentAmount(data.text);
    if ((!reference || amount === null) && /r[e3]f|reference|transaction|trace|amount|total/i.test(data.text)) {
      // A label is there but its value did not read cleanly: try again on a
      // high-contrast copy (helps with dark mode and faint text).
      const contrast = await highContrast(file);
      if (contrast) {
        const second = await worker.recognize(contrast);
        reference = reference ?? extractPaymentReference(second.data.text, method);
        amount = amount ?? extractPaymentAmount(second.data.text);
        const text = `${data.text}\n${second.data.text}`;
        return { reference, amount, text, otherApp: await findOtherApp(worker, file, text) };
      }
    }
    return { reference, amount, text: data.text, otherApp: await findOtherApp(worker, file, data.text) };
  } finally {
    await worker.terminate();
  }
}

type OcrWorker = Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>;

/**
 * Bank and wallet apps put their name in a colored header with white text,
 * which a normal read skips. If the body names no other app, read the top
 * of the screenshot again with white text turned black.
 */
async function findOtherApp(worker: OcrWorker, file: Blob, text: string): Promise<string | null> {
  const inBody = detectOtherPaymentApp(text);
  if (inBody) return inBody;
  try {
    const header = await whiteTextHeader(file);
    if (!header) return null;
    const { data } = await worker.recognize(header);
    return detectOtherPaymentApp(data.text);
  } catch {
    return null;
  }
}

/** The top quarter of the screenshot, with only near-white pixels kept (as black). */
async function whiteTextHeader(file: Blob): Promise<HTMLCanvasElement | null> {
  const bitmap = await loadBitmap(file);
  if (!bitmap) return null;
  const scale = bitmap.width < 900 ? Math.min(3, 1200 / bitmap.width) : 1;
  const height = Math.round(bitmap.height * 0.25);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, bitmap.width, height, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = image.data;
  let white = 0;
  for (let i = 0; i < px.length; i += 4) {
    const isWhite = px[i] > 215 && px[i + 1] > 215 && px[i + 2] > 215;
    if (isWhite) white += 1;
    px[i] = px[i + 1] = px[i + 2] = isWhite ? 0 : 255;
  }
  // A plain white header has nothing to find this way.
  if (white > (px.length / 4) * 0.6) return null;
  ctx.putImageData(image, 0, 0);
  return canvas;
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
