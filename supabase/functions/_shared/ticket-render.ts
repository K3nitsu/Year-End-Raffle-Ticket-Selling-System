// Turns ticket SVGs into PNG attachments for the approval email.
// The renderer (resvg, WebAssembly), fonts and seal are served by the web app
// under /email-assets, so nothing is loaded from a third-party CDN.
// Any failure here returns no pictures: the email still goes out with the
// numbers in the text.
import { initWasm, Resvg } from 'npm:@resvg/resvg-wasm@2.6.2';
import { buildTicketSvg, padNumber } from './ticket-image.ts';

const FONT_FILES = ['LuckiestGuy.ttf', 'GreatVibes.ttf', 'Inter-Bold.otf', 'Inter-Black.otf'];
const RENDER_WIDTH = 800;

interface Assets {
  fonts: Uint8Array[];
  sealDataUri: string;
}

let assetsPromise: Promise<Assets> | null = null;

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function loadAssets(appBaseUrl: string): Promise<Assets> {
  if (!assetsPromise) {
    const base = appBaseUrl.replace(/\/+$/, '') + '/email-assets/';
    assetsPromise = (async () => {
      const [wasm, seal, ...fonts] = await Promise.all([
        fetchBytes(base + 'resvg.wasm'),
        fetchBytes(base + 'seal.png'),
        ...FONT_FILES.map((file) => fetchBytes(base + file)),
      ]);
      await initWasm(wasm);
      return { fonts, sealDataUri: 'data:image/png;base64,' + toBase64(seal) };
    })();
    // A failed load is retried on the next email instead of being cached.
    assetsPromise.catch(() => {
      assetsPromise = null;
    });
  }
  return assetsPromise;
}

export interface TicketAttachment {
  name: string;
  content: string; // base64 PNG, the shape Brevo expects
}

export async function renderTicketAttachments(
  appBaseUrl: string,
  ticketNumbers: number[],
  buyerName: string,
  reference: string,
): Promise<{ attachments: TicketAttachment[]; error?: string }> {
  if (ticketNumbers.length === 0) return { attachments: [] };
  try {
    const assets = await loadAssets(appBaseUrl);
    const attachments: TicketAttachment[] = [];
    for (const ticketNumber of ticketNumbers) {
      const svg = buildTicketSvg({ ticketNumber, buyerName, reference, sealDataUri: assets.sealDataUri });
      const resvg = new Resvg(svg, {
        font: { fontBuffers: assets.fonts, loadSystemFonts: false, defaultFontFamily: 'Inter' },
        fitTo: { mode: 'width', value: RENDER_WIDTH },
      });
      const image = resvg.render();
      const png = image.asPng();
      image.free();
      resvg.free();
      attachments.push({ name: `raffle-ticket-${padNumber(ticketNumber)}.png`, content: toBase64(png) });
    }
    return { attachments };
  } catch (error) {
    return { attachments: [], error: error instanceof Error ? error.message : 'Ticket pictures could not be drawn.' };
  }
}
