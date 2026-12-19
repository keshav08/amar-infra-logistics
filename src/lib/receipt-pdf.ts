import { MAX_UPLOAD_BYTES, dataUrlBytes } from './upload-limit';

/** A photo of the receipt documents, compressed on the phone, with its size in pixels. */
export interface ReceiptPage {
  dataUrl: string;
  width: number;
  height: number;
}

/** More photos than this make a PDF too big to upload, and are more than one delivery needs. */
export const MAX_RECEIPT_PAGES = 12;

/** The width and height of an image given as a data URL (in the browser). */
export function imageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/** Whether a data URL holds more than the server accepts for one file. */
export function isTooBigToUpload(dataUrl: string): boolean {
  return dataUrlBytes(dataUrl) > MAX_UPLOAD_BYTES;
}

/** Joins the photos of the receipt documents into one PDF, a page per photo sized to it, as a data URL. */
export async function photosToPdf(pages: ReceiptPage[]): Promise<string> {
  if (pages.length === 0) throw new Error('Add at least one photo.');
  const { jsPDF } = await import('jspdf');
  // Points, at 0.75 a pixel; the orientation must match or jsPDF swaps the sides
  const size = (p: ReceiptPage) => [p.width * 0.75, p.height * 0.75];
  const orientation = (p: ReceiptPage) => (p.width > p.height ? 'landscape' : 'portrait');
  const [first] = pages;
  const doc = new jsPDF({ unit: 'pt', format: size(first), orientation: orientation(first) });
  pages.forEach((page, i) => {
    if (i > 0) doc.addPage(size(page), orientation(page));
    const [w, h] = size(page);
    doc.addImage(page.dataUrl, 'JPEG', 0, 0, w, h);
  });
  return `data:application/pdf;base64,${btoa(doc.output())}`;
}
