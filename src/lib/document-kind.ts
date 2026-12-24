/**
 * Whether a stored document is a PDF or a photo. The viewer drew every file as a picture, and Chrome cannot draw a PDF
 * that way: a vendor's PDF bill showed as a broken picture (Karan's PDF of 24 Dec, point 3).
 */
export type DocumentKind = 'pdf' | 'image';

/** From the address alone: a data URL says its type, a stored file has its type's ending. Undefined when it does not say. */
export function documentKindOf(url: string): DocumentKind | undefined {
  if (/^data:/i.test(url)) return /^data:application\/pdf/i.test(url) ? 'pdf' : /^data:image\//i.test(url) ? 'image' : undefined;
  const path = url.split(/[?#]/)[0];
  if (/\.pdf$/i.test(path)) return 'pdf';
  if (/\.(jpe?g|png|webp|gif|svg)$/i.test(path)) return 'image';
  return undefined;
}

/** From the file's first bytes, for an address that does not say. */
export function documentKindOfBytes(bytes: Uint8Array): DocumentKind {
  return [0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => bytes[i] === b) ? 'pdf' : 'image';
}

/** The name a document is downloaded under: its title, with the ending its type needs. */
export function downloadName(title: string | undefined, kind: DocumentKind, url: string): string {
  const base = (title ?? '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').replace(/\.(pdf|jpe?g|png|webp)$/i, '') || 'document';
  const ending = kind === 'pdf' ? 'pdf' : (/\.(jpe?g|png|webp)$/i.exec(url.split(/[?#]/)[0])?.[1] ?? /^data:image\/(png|webp)/i.exec(url)?.[1] ?? 'jpg');
  return `${base}.${ending.toLowerCase()}`;
}

/** An invoice's files, as the viewer steps through them. */
export const viewerFiles = (files: { file_url: string; file_name?: string }[]): { url: string; name?: string }[] => files.map((f) => ({ url: f.file_url, name: f.file_name }));
