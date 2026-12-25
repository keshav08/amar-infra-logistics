import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** The PDF viewer fetches these from public/pdfjs. They must be the installed pdfjs-dist's own: update them with it. */
describe('PDF reader files', () => {
  it.each([
    ['wasm', ['jbig2.wasm', 'jbig2_nowasm_fallback.js', 'openjpeg.wasm', 'openjpeg_nowasm_fallback.js', 'qcms_bg.wasm']],
    ['standard_fonts', fs.readdirSync('node_modules/pdfjs-dist/standard_fonts')],
    ['iccs', fs.readdirSync('node_modules/pdfjs-dist/iccs')],
  ])('public/pdfjs/%s is the same as the installed package', (folder, names) => {
    for (const name of names) {
      const copy = path.join('public/pdfjs', folder, name);
      expect(fs.existsSync(copy), copy).toBe(true);
      expect(fs.readFileSync(copy).equals(fs.readFileSync(path.join('node_modules/pdfjs-dist', folder, name))), copy).toBe(true);
    }
  });
});
