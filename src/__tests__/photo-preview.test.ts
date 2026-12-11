import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

/**
 * Client 11 Dec, item 4: the requirement photo was clipped at 288 px with no way to open it, and the GRN showed cropped
 * thumbnails. Both now show the whole photo and open it full screen, with zoom, before the form is sent.
 */
describe('a photo just uploaded can be checked full screen', () => {
  it('on the requirement: the whole photo, and "Preview full screen" opens the lightbox', () => {
    const form = readFileSync('src/components/requirement/RequirementForm.tsx', 'utf8');
    expect(form).toContain('className="w-full max-h-72 object-contain mx-auto"');
    expect(form).not.toMatch(/overflow-hidden[^"]*max-h-72/);
    expect(form).toContain('Preview full screen');
    expect(form).toMatch(/const previewPhoto = \(\) => mediaUrl && openLightbox\(/);
  });

  it('on the GRN: every photo whole (not cropped), each opening full screen', () => {
    const receive = readFileSync('src/components/grn/ChallanReceiveView.tsx', 'utf8');
    expect(receive).not.toContain('object-cover');
    expect(receive).toContain('aria-label={`Preview photo ${i + 1} full screen`}');
    expect(receive).toMatch(/openLightbox\(\{ url: docs\.pages\[i\]\.dataUrl/);
  });
});
