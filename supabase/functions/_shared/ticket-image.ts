// Draws one raffle ticket as SVG for the approval email.
// The look follows the printed MPC Year-End 2026 ticket (blue curtains, gold
// light, fireworks, "RAFFLE TICKET" lettering, a numbered stub) but it is a
// fresh drawing, not a copy of the print file.
//
// Pure string building: no Deno or browser APIs, so Node tests can use it.
// Fonts are given to the renderer by family name: "Luckiest Guy",
// "Great Vibes" and "Inter" (files in public/email-assets).

export interface TicketImageInput {
  ticketNumber: number;
  buyerName: string;
  reference: string;
  /** data: URI of the college seal, or empty to leave it out. */
  sealDataUri?: string;
  eventDay?: string; // "16TH"
  eventMonthYear?: string; // "DECEMBER 2026"
  eventTime?: string; // "4 PM"
  venueLines?: string[];
}

export const TICKET_WIDTH = 1400;
export const TICKET_HEIGHT = 500;

const MAIN_W = 1060; // artwork area; the white number band and the stub follow
const BAND_W = 90;
const STUB_X = MAIN_W + BAND_W;
const H = TICKET_HEIGHT;

export function padNumber(n: number): string {
  return String(n).padStart(4, '0');
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Shortens long names so they stay inside the stub. */
function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
}

function fireworkBurst(cx: number, cy: number, radius: number, rays: number, seed: number): string {
  const parts: string[] = [];
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2 + seed;
    const inner = radius * (0.18 + (0.12 * ((i * 7 + seed * 10) % 3)) / 2);
    const outer = radius * (0.75 + 0.25 * (((i * 13) % 5) / 4));
    const x1 = cx + Math.cos(angle) * inner;
    const y1 = cy + Math.sin(angle) * inner;
    const x2 = cx + Math.cos(angle) * outer;
    const y2 = cy + Math.sin(angle) * outer;
    parts.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="url(#spark)" stroke-width="${i % 3 === 0 ? 2.4 : 1.4}" stroke-linecap="round"/>`,
    );
    parts.push(
      `<circle cx="${(x2 + Math.cos(angle) * 6).toFixed(1)}" cy="${(y2 + Math.sin(angle) * 6).toFixed(1)}" r="${i % 2 ? 1.6 : 2.6}" fill="#fff6c8"/>`,
    );
  }
  return parts.join('');
}

/** One curtain: a few vertical folds that sweep outwards at the bottom. */
function curtain(side: 'left' | 'right'): string {
  const folds: string[] = [];
  const count = 6;
  for (let i = 0; i < count; i++) {
    const w = 34;
    const top = side === 'left' ? 110 + i * w : MAIN_W - 110 - (i + 1) * w;
    const sway = side === 'left' ? -18 - i * 10 : 18 + i * 10;
    const x0 = top;
    const x1 = top + w;
    folds.push(
      `<path d="M${x0},0 L${x1},0 C${x1 + sway * 0.2},${H * 0.45} ${x1 + sway},${H * 0.8} ${x1 + sway * 1.4},${H} L${x0 + sway * 1.4},${H} C${x0 + sway},${H * 0.8} ${x0 + sway * 0.2},${H * 0.45} ${x0},0 Z" fill="url(#fold)" opacity="${(0.95 - i * 0.1).toFixed(2)}"/>`,
    );
  }
  // Gold trim along the inner edge.
  const edge = side === 'left' ? 110 + count * 34 : MAIN_W - 110 - count * 34;
  const sway = side === 'left' ? -18 - (count - 1) * 10 : 18 + (count - 1) * 10;
  folds.push(
    `<path d="M${edge},0 C${edge + sway * 0.2},${H * 0.45} ${edge + sway},${H * 0.8} ${edge + sway * 1.4},${H}" stroke="#ffcc4d" stroke-width="5" fill="none" opacity="0.9"/>`,
  );
  return folds.join('');
}

/** A half wreath of leaves around the lower side of the badge. */
function laurel(cx: number, cy: number, side: 1 | -1): string {
  const leaves: string[] = [];
  for (let i = 0; i < 6; i++) {
    // Angles in degrees, y up: the left side runs 150 -> 245, the right 30 -> -65.
    const a = side === -1 ? 150 + i * 19 : 30 - i * 19;
    const rad = (a * Math.PI) / 180;
    const r = 70;
    const x = cx + Math.cos(rad) * r;
    const y = cy - Math.sin(rad) * r;
    leaves.push(
      `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="7" ry="17" transform="rotate(${(-a).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="url(#leaf)" stroke="#0b2a6b" stroke-width="1.5"/>`,
    );
  }
  return leaves.join('');
}

export function buildTicketSvg(input: TicketImageInput): string {
  const number = padNumber(input.ticketNumber);
  const day = input.eventDay ?? '16TH';
  const monthYear = input.eventMonthYear ?? 'DECEMBER 2026';
  const time = input.eventTime ?? '4 PM';
  const venue = input.venueLines ?? ['ACADEMIC BUILDING', 'FRONTAGE', 'MARIKINA', 'POLYTECHNIC', 'COLLEGE'];
  const name = esc(clip(input.buyerName || 'Ticket holder', 22));
  const reference = esc(clip(input.reference, 24));

  const infoX = 860;
  const venueText = venue
    .map((line, i) => `<text x="${infoX + 85}" y="${292 + i * 20}" class="venue">${esc(line)}</text>`)
    .join('');

  const seal = input.sealDataUri ? `<image href="${input.sealDataUri}" x="14" y="16" width="72" height="72"/>` : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TICKET_WIDTH}" height="${H}" viewBox="0 0 ${TICKET_WIDTH} ${H}">
<defs>
  <radialGradient id="glow" cx="50%" cy="42%" r="62%">
    <stop offset="0" stop-color="#fff3b0"/>
    <stop offset="0.22" stop-color="#ffc83d"/>
    <stop offset="0.5" stop-color="#e2770f"/>
    <stop offset="0.8" stop-color="#5a2205"/>
    <stop offset="1" stop-color="#1c0b02"/>
  </radialGradient>
  <linearGradient id="fold" x1="0" x2="1" y1="0" y2="0">
    <stop offset="0" stop-color="#06133a"/>
    <stop offset="0.45" stop-color="#1f5fe0"/>
    <stop offset="0.6" stop-color="#4f8bff"/>
    <stop offset="1" stop-color="#081a4d"/>
  </linearGradient>
  <linearGradient id="letters" x1="0" x2="0" y1="0" y2="1">
    <stop offset="0" stop-color="#fffa9e"/>
    <stop offset="0.45" stop-color="#ffd21f"/>
    <stop offset="1" stop-color="#ff8a00"/>
  </linearGradient>
  <linearGradient id="spark" x1="0" x2="1" y1="0" y2="1">
    <stop offset="0" stop-color="#ffffff"/>
    <stop offset="1" stop-color="#ffc24a"/>
  </linearGradient>
  <linearGradient id="leaf" x1="0" x2="1">
    <stop offset="0" stop-color="#7fb2ff"/>
    <stop offset="1" stop-color="#2a63d6"/>
  </linearGradient>
  <radialGradient id="disc" cx="50%" cy="40%" r="60%">
    <stop offset="0" stop-color="#fff6cf"/>
    <stop offset="1" stop-color="#ffb627"/>
  </radialGradient>
  <linearGradient id="stub" x1="0" x2="0" y1="0" y2="1">
    <stop offset="0" stop-color="#1d4fc4"/>
    <stop offset="1" stop-color="#0a1f5c"/>
  </linearGradient>
  <clipPath id="main"><rect x="0" y="0" width="${MAIN_W}" height="${H}"/></clipPath>
  <style>
    .title { font-family: 'Luckiest Guy'; font-size: 118px; fill: url(#letters); stroke: #4a1c00; stroke-width: 10; paint-order: stroke; stroke-linejoin: round; }
    .year { font-family: 'Luckiest Guy'; fill: #0f3a9e; }
    .tag { font-family: 'Great Vibes'; font-size: 46px; fill: #ffffff; }
    .boxbig { font-family: 'Inter'; font-weight: 900; fill: #ffffff; text-anchor: middle; }
    .boxsmall { font-family: 'Inter'; font-weight: 700; font-size: 13px; fill: #ffffff; text-anchor: middle; letter-spacing: 1px; }
    .venue { font-family: 'Inter'; font-weight: 700; font-size: 14px; fill: #ffffff; text-anchor: middle; }
    .no { font-family: 'Inter'; font-weight: 900; fill: #0a1f5c; }
    .stubtxt { font-family: 'Inter'; font-weight: 700; fill: #ffffff; }
  </style>
</defs>

<g clip-path="url(#main)">
  <rect width="${MAIN_W}" height="${H}" fill="url(#glow)"/>
  ${fireworkBurst(330, 150, 150, 34, 0.1)}
  ${fireworkBurst(720, 140, 140, 30, 0.4)}
  ${fireworkBurst(530, 70, 80, 22, 0.2)}
  ${curtain('left')}
  ${curtain('right')}
  <rect x="0" y="0" width="100" height="${H}" fill="#06133a" opacity="0.9"/>
</g>

${seal}
<text x="50" y="${seal ? 112 : 40}" text-anchor="middle" class="stubtxt" font-size="13">MPC</text>
<text transform="translate(58 ${H - 24}) rotate(-90)" class="stubtxt" font-size="15" letter-spacing="3" opacity="0.85">MARIKINA POLYTECHNIC COLLEGE</text>

<!-- YEAR END 2026 badge -->
${laurel(500, 120, -1)}
${laurel(500, 120, 1)}
<circle cx="500" cy="112" r="56" fill="url(#disc)" stroke="#ffffff" stroke-width="3"/>
<text x="500" y="106" text-anchor="middle" class="year" font-size="24">YEAR END</text>
<text x="500" y="140" text-anchor="middle" class="year" font-size="34">2026</text>

<text x="500" y="282" text-anchor="middle" class="title">RAFFLE</text>
<text x="500" y="392" text-anchor="middle" class="title">TICKET</text>
<text x="500" y="456" text-anchor="middle" class="tag">Wrong Occasion, Right Expression</text>

<!-- Event details -->
<rect x="${infoX}" y="36" width="170" height="118" rx="12" fill="#ffffff" fill-opacity="0.18" stroke="#ffffff" stroke-opacity="0.55"/>
<text x="${infoX + 85}" y="62" class="boxsmall">MAIN EVENT</text>
<text x="${infoX + 85}" y="112" class="boxbig" font-size="46">${esc(day)}</text>
<text x="${infoX + 85}" y="138" class="boxsmall">${esc(monthYear)}</text>
<rect x="${infoX}" y="168" width="170" height="78" rx="12" fill="#ffffff" fill-opacity="0.18" stroke="#ffffff" stroke-opacity="0.55"/>
<text x="${infoX + 85}" y="222" class="boxbig" font-size="42">${esc(time)}</text>
<rect x="${infoX}" y="260" width="170" height="${24 + venue.length * 20}" rx="12" fill="#ffffff" fill-opacity="0.18" stroke="#ffffff" stroke-opacity="0.55"/>
${venueText}

<!-- White number band, like the printed ticket -->
<rect x="${MAIN_W}" y="0" width="${BAND_W}" height="${H}" fill="#ffffff"/>
<text transform="translate(${MAIN_W + 58} ${H - 40}) rotate(-90)" class="no" font-size="26">NO.</text>
<text transform="translate(${MAIN_W + 60} ${H - 100}) rotate(-90)" class="no" font-size="44" letter-spacing="4">${number}</text>

<!-- Perforation -->
<line x1="${STUB_X}" y1="0" x2="${STUB_X}" y2="${H}" stroke="#ffffff" stroke-width="4" stroke-dasharray="2 12" stroke-linecap="round"/>

<!-- Stub -->
<rect x="${STUB_X + 2}" y="0" width="${TICKET_WIDTH - STUB_X - 2}" height="${H}" fill="url(#stub)"/>
${fireworkBurst(STUB_X + 125, 150, 110, 24, 0.3)}
<text x="${STUB_X + 125}" y="72" text-anchor="middle" class="year" font-size="24" fill="#ffd21f" style="fill:#ffd21f">YEAR END 2026</text>
<text x="${STUB_X + 125}" y="134" text-anchor="middle" class="title" font-size="54" style="font-size:54px;stroke-width:6px">RAFFLE</text>
<text x="${STUB_X + 125}" y="186" text-anchor="middle" class="title" font-size="54" style="font-size:54px;stroke-width:6px">TICKET</text>
<rect x="${STUB_X + 22}" y="216" width="206" height="96" rx="14" fill="#ffffff"/>
<text x="${STUB_X + 40}" y="248" class="no" font-size="18">NO.</text>
<text x="${STUB_X + 125}" y="296" text-anchor="middle" class="no" font-size="52" letter-spacing="3">${number}</text>
<text x="${STUB_X + 125}" y="350" text-anchor="middle" class="stubtxt" font-size="17">${name}</text>
<text x="${STUB_X + 125}" y="376" text-anchor="middle" class="stubtxt" font-size="13" opacity="0.8">Ref ${reference}</text>
<text x="${STUB_X + 125}" y="438" text-anchor="middle" class="stubtxt" font-size="13" opacity="0.85">${esc(day)} ${esc(monthYear)} · ${esc(time)}</text>
<text x="${STUB_X + 125}" y="460" text-anchor="middle" class="stubtxt" font-size="12" opacity="0.7">Keep this for the draw</text>

<!-- Gold corners -->
<circle cx="0" cy="0" r="26" fill="#ffd21f"/>
<circle cx="0" cy="${H}" r="26" fill="#ffd21f"/>
<circle cx="${TICKET_WIDTH}" cy="0" r="26" fill="#ffd21f"/>
<circle cx="${TICKET_WIDTH}" cy="${H}" r="26" fill="#ffd21f"/>
</svg>`;
}
