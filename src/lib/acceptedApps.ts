/**
 * Only GCash and Maya receipts are accepted. Other apps can pay a QR Ph code
 * too (banks, ShopeePay, GoTyme...), so the receipt text is checked for the
 * name of another app before an order is sent.
 */
const OTHER_APPS: Array<[name: string, pattern: RegExp]> = [
  ['GoTyme', /\bgo\s?tyme\b/i],
  ['ShopeePay', /\bshopee\s?pay\b|\bshopee\b/i],
  ['GrabPay', /\bgrab\s?pay\b/i],
  ['Coins.ph', /\bcoins\.?ph\b/i],
  ['PayPal', /\bpay\s?pal\b/i],
  ['SeaBank', /\b(?:sea|mari)\s?bank\b/i],
  ['UnionBank', /\bunion\s?bank\b/i],
  ['BPI', /\bBPI\b/],
  ['BDO', /\bBDO\b/],
  ['Metrobank', /\bmetro\s?bank\b/i],
  ['LANDBANK', /\bland\s?bank\b/i],
  ['Security Bank', /\bsecurity\s?bank\b/i],
  ['RCBC', /\bRCBC\b/],
  ['PNB', /\bPNB\b|\bphilippine national bank\b/i],
  ['China Bank', /\bchina\s?bank\b/i],
  ['EastWest', /\beast\s?west\b/i],
  ['Tonik', /\btonik\b/i],
  ['Palawan', /\bpalawan\s?(?:pay|express)\b/i],
  ['Cebuana', /\bcebuana\b/i],
  ['M Lhuillier', /\blhuillier\b/i],
  ['UNO Digital Bank', /\buno\s?(?:digital\s?)?bank\b/i],
  ['DiskarTech', /\bdiskartech\b/i],
];

/** The other payment app named on this receipt, or null if none is found. */
export function detectOtherPaymentApp(ocrText: string | null | undefined): string | null {
  if (!ocrText) return null;
  for (const [name, pattern] of OTHER_APPS) {
    if (pattern.test(ocrText)) return name;
  }
  return null;
}

export function otherAppMessage(app: string): string {
  return `This looks like a ${app} receipt. We only accept GCash and Maya. Pay with GCash or Maya, then upload that receipt.`;
}
