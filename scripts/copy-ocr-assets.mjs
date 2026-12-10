// Copies the OCR engine (tesseract.js worker + WebAssembly core) and the
// English model into public/ocr, so receipts are read without loading any
// script from a third-party CDN. Runs before `dev` and `build`.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const out = join(process.cwd(), 'public', 'ocr');
mkdirSync(out, { recursive: true });

const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));
const files = [
  [join(pkgDir('tesseract.js'), 'dist', 'worker.min.js'), 'worker.min.js'],
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'].map(
    (file) => [join(pkgDir('tesseract.js-core'), file), file],
  ),
  [join(pkgDir('@tesseract.js-data/eng'), '4.0.0_best_int', 'eng.traineddata.gz'), 'eng.traineddata.gz'],
];

for (const [from, name] of files) {
  if (!existsSync(from)) throw new Error(`OCR asset missing: ${from}`);
  copyFileSync(from, join(out, name));
}
console.log(`Copied ${files.length} OCR files to public/ocr`);

// The approval email draws ticket pictures with resvg; its WebAssembly file is
// served from the app (public/email-assets) so the edge function never needs a CDN.
const emailAssets = join(process.cwd(), 'public', 'email-assets');
mkdirSync(emailAssets, { recursive: true });
const resvgWasm = require.resolve('@resvg/resvg-wasm/index_bg.wasm');
if (!existsSync(resvgWasm)) throw new Error(`Email asset missing: ${resvgWasm}`);
copyFileSync(resvgWasm, join(emailAssets, 'resvg.wasm'));
console.log('Copied resvg.wasm to public/email-assets');
