/**
 * Finds the GCash transaction reference number ("Ref No.") in OCR text from a
 * receipt screenshot. GCash reference numbers are 10 to 13 digits (13 on
 * current receipts), often shown grouped as "6028 871 884223".
 */

/** Digits only, 10 to 13 long. The database uses the same rule. */
export const GCASH_REFERENCE_PATTERN = /^[0-9]{10,13}$/;

const LABEL = /\b(?:ref(?:erence)?\.?\s*(?:no|number|#)\.?|reference)\s*[:.#]?/i;

// Characters OCR commonly reads in place of digits.
const DIGIT_LOOKALIKES: Record<string, string> = {
  O: '0', o: '0', D: '0', Q: '0',
  I: '1', l: '1', '|': '1', i: '1', '!': '1',
  Z: '2', z: '2',
  S: '5', s: '5',
  G: '6', b: '6',
  T: '7',
  B: '8',
  g: '9', q: '9',
};

/** Reads a run of digits (allowing spaces and look-alike letters) at the start of the text. */
function leadingNumber(text: string): string | null {
  const match = text.match(/^[\s:.#-]*([0-9OoDQIl|i!ZzSsGbTBgq][0-9OoDQIl|i!ZzSsGbTBgq \-]{8,24})/);
  if (!match) return null;
  // Stop at the first big gap: a long run of spaces separates columns.
  const chunk = match[1].split(/\s{3,}/)[0];
  const digits = chunk
    .replace(/[ -]/g, '')
    .split('')
    .map((ch) => (/[0-9]/.test(ch) ? ch : DIGIT_LOOKALIKES[ch] ?? ''))
    .join('');
  // Look-alike letters only count when most of the run is real digits.
  const realDigits = chunk.replace(/[^0-9]/g, '').length;
  if (realDigits < digits.length * 0.7) return null;
  return GCASH_REFERENCE_PATTERN.test(digits) ? digits : null;
}

export function extractGcashReference(ocrText: string): string | null {
  if (!ocrText) return null;
  const lines = ocrText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  // 1. A "Ref No." label followed by the number on the same or the next line.
  for (let i = 0; i < lines.length; i += 1) {
    const label = lines[i].match(LABEL);
    if (!label || label.index === undefined) continue;
    const after = lines[i].slice(label.index + label[0].length);
    const sameLine = leadingNumber(after);
    if (sameLine) return sameLine;
    if (!after.replace(/[\s:.#-]/g, '') && lines[i + 1]) {
      const nextLine = leadingNumber(lines[i + 1]);
      if (nextLine) return nextLine;
    }
  }

  // 2. No readable label: the 4-3-6 grouping GCash uses for the reference.
  const grouped = ocrText.match(/(?<![0-9])([0-9]{4})\s([0-9]{3})\s([0-9]{6})(?![0-9])/);
  if (grouped) return grouped[1] + grouped[2] + grouped[3];

  return null;
}

/** 6028871884223 -> "6028 871 884223" for display. */
export function formatGcashReference(reference: string | null | undefined): string {
  if (!reference) return '';
  if (/^[0-9]{13}$/.test(reference)) {
    return `${reference.slice(0, 4)} ${reference.slice(4, 7)} ${reference.slice(7)}`;
  }
  return reference;
}

const MONEY = /(?:₱|PHP|Php|P|£|€|F)?\s*([0-9OoSsIl]{1,3}(?:[,\s][0-9OoSsIl]{3})*|[0-9OoSsIl]+)[.,]([0-9Oo]{2})(?![0-9])/;

function parseMoney(text: string): number | null {
  const match = text.match(MONEY);
  if (!match) return null;
  const fix = (s: string) =>
    s.replace(/[Oo]/g, '0').replace(/[Ss]/g, '5').replace(/[Il]/g, '1').replace(/[,\s]/g, '');
  const whole = fix(match[1]);
  const cents = fix(match[2]);
  if (!/^[0-9]+$/.test(whole) || !/^[0-9]{2}$/.test(cents)) return null;
  const value = Number(`${whole}.${cents}`);
  return Number.isFinite(value) && value > 0 && value < 1_000_000 ? value : null;
}

/**
 * Finds the amount paid on a GCash receipt: the "Amount" line (what the
 * organizer receives) first, then "Total Amount Sent". Returns pesos, or null
 * when it cannot be read.
 */
export function extractGcashAmount(ocrText: string): number | null {
  if (!ocrText) return null;
  const lines = ocrText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const labels = [/^amount\b/i, /total\s*amount(?:\s*sent|\s*paid)?/i, /\bamount\b/i];
  for (const label of labels) {
    for (let i = 0; i < lines.length; i += 1) {
      const found = lines[i].match(label);
      if (!found || found.index === undefined) continue;
      const after = lines[i].slice(found.index + found[0].length);
      const value = parseMoney(after) ?? (after.replace(/[\s:₱P]/g, '') ? null : parseMoney(lines[i + 1] ?? ''));
      if (value !== null) return value;
    }
  }
  return null;
}
