import { describe, expect, it } from 'vitest';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { buildTicketSvg, TICKET_WIDTH } from '../../supabase/functions/_shared/ticket-image';

describe('ticket picture', () => {
  it('prints the padded number on the band and the stub', () => {
    const svg = buildTicketSvg({ ticketNumber: 751, buyerName: 'Juan', reference: 'YR-1' });
    expect(svg.match(/>0751</g)?.length).toBe(2);
  });

  it('escapes the buyer name and shortens long ones', () => {
    const svg = buildTicketSvg({
      ticketNumber: 760,
      buyerName: '<b>Ana & "Co"</b> with a very long family name',
      reference: 'YR-1',
    });
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;Ana &amp; &quot;Co&quot;');
    expect(svg).toContain('…');
  });

  it('renders to a PNG with the bundled fonts', async () => {
    // node:fs without @types/node in this browser-focused tsconfig.
    const fsModule = 'node:fs';
    const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
      readFileSync: (path: string) => Uint8Array;
    };
    await initWasm(readFileSync('node_modules/@resvg/resvg-wasm/index_bg.wasm'));
    const dir = 'public/email-assets/';
    const fonts = ['LuckiestGuy.ttf', 'GreatVibes.ttf', 'Inter-Bold.otf', 'Inter-Black.otf'].map(
      (file) => new Uint8Array(readFileSync(dir + file)),
    );
    const svg = buildTicketSvg({ ticketNumber: 875, buyerName: 'Juan Dela Cruz', reference: 'YR-ABC123' });
    const png = new Resvg(svg, {
      font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: 'Inter' },
      fitTo: { mode: 'width', value: TICKET_WIDTH / 2 },
    })
      .render()
      .asPng();
    expect(Array.from(png.subarray(1, 4))).toEqual([0x50, 0x4e, 0x47]);
    expect(png.length).toBeGreaterThan(20_000);
  });
});
