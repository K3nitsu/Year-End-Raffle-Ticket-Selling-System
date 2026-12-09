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
