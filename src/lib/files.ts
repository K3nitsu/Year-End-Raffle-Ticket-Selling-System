export const MAX_PROOF_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export interface FileMeta {
  name: string;
  size: number;
  type: string;
}

/** Returns an error message, or null when the file is acceptable. */
export function validateProofFile(file: FileMeta): string | null {
  if (!file || !file.name) return 'Choose a payment screenshot to upload.';
  if (!ALLOWED_PROOF_TYPES.includes(file.type as (typeof ALLOWED_PROOF_TYPES)[number])) {
    return 'Upload a JPEG, PNG or WebP image.';
  }
  if (file.size <= 0) return 'The selected file is empty.';
  if (file.size > MAX_PROOF_BYTES) return 'The image must be 5 MB or smaller.';
  return null;
}

export function proofExtension(type: string): string {
  switch (type) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return 'jpg';
  }
}

/** Safe storage name: random, no user-supplied path characters. */
export function safeProofPath(file: FileMeta, uuid: string): string {
  const id = uuid.replace(/[^a-zA-Z0-9-]/g, '');
  return `${new Date().toISOString().slice(0, 7)}/${id}.${proofExtension(file.type)}`;
}

/**
 * Reads the first bytes of a file and returns its real image type, or null
 * when it is not a JPEG, PNG or WebP image. The browser's file.type only
 * comes from the file name, so a renamed file would pass that check.
 */
export function detectImageType(bytes: Uint8Array): (typeof ALLOWED_PROOF_TYPES)[number] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export async function sniffImageType(file: Blob): Promise<(typeof ALLOWED_PROOF_TYPES)[number] | null> {
  try {
    const head = await file.slice(0, 16).arrayBuffer();
    return detectImageType(new Uint8Array(head));
  } catch {
    return null;
  }
}
