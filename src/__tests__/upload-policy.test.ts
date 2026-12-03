import { describe, it, expect } from 'vitest';
import { MAX_UPLOAD_BYTES, checkUpload, isServableKey, sniffFileType, storageKey } from '@/lib/server/upload-policy';

const dataUrl = (bytes: number[] | Buffer, claimed = 'image/jpeg') =>
  `data:${claimed};base64,${Buffer.from(bytes as number[]).toString('base64')}`;

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const WEBP = [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPVP8 ')];
const PDF = [...Buffer.from('%PDF-1.7\n')];

describe('what can be uploaded', () => {
  it('accepts photos and PDFs, by their content', () => {
    expect(sniffFileType(Uint8Array.from(JPEG))?.mime).toBe('image/jpeg');
    expect(sniffFileType(Uint8Array.from(PNG))?.mime).toBe('image/png');
    expect(sniffFileType(Uint8Array.from(WEBP))?.mime).toBe('image/webp');
    expect(sniffFileType(Uint8Array.from(PDF))?.mime).toBe('application/pdf');
  });

  it('refuses a page or script dressed up as a photo, whatever name or type it claims', () => {
    for (const body of ['<html><script>alert(1)</script>', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'MZ\x90\x00']) {
      expect(checkUpload(dataUrl(Buffer.from(body), 'image/png'))).toMatchObject({ ok: false, status: 415 });
    }
  });

  it(`refuses files over ${MAX_UPLOAD_BYTES / 1024 / 1024} MB, and anything that is not a file`, () => {
    const big = Buffer.alloc(MAX_UPLOAD_BYTES + 1024);
    Buffer.from(JPEG).copy(big);
    expect(checkUpload(dataUrl(big))).toMatchObject({ ok: false, status: 413 });
    expect(checkUpload('https://example.com/photo.jpg')).toMatchObject({ ok: false, status: 400 });
    expect(checkUpload(undefined)).toMatchObject({ ok: false, status: 400 });
    expect(checkUpload(dataUrl(JPEG)).ok).toBe(true);
  });

  it('stores each file under a name nobody can guess, and serves only names of that shape', () => {
    const type = { mime: 'image/jpeg', ext: 'jpg' } as const;
    const a = storageKey('Site Evidence!', type, new Date('2026-12-03T00:00:00Z'));
    const b = storageKey('Site Evidence!', type, new Date('2026-12-03T00:00:00Z'));
    expect(a).toMatch(/^siteevidence\/2026-12\/[0-9a-f-]{36}\.jpg$/);
    expect(a).not.toBe(b);
    expect(isServableKey(a)).toBe(true);
    expect(isServableKey('site-evidence/1764000000000-slip_photo.jpg')).toBe(true); // older uploads
    for (const bad of ['../etc/passwd', 'site-evidence/../../x', '/abs/path.jpg', 'a/b/c/d.jpg', '']) {
      expect(isServableKey(bad)).toBe(false);
    }
  });
});
