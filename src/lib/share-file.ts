import type { jsPDF } from 'jspdf';

/** Opens the phone's share sheet with the PDF (WhatsApp, mail); where a browser cannot share a file it is downloaded. */
export async function sharePdf(doc: jsPDF, fileName: string, title: string): Promise<void> {
  if (!(await shareFile(new File([doc.output('blob')], fileName, { type: 'application/pdf' }), title))) doc.save(fileName);
}

/** True once the share sheet has dealt with the file, closed without sending included; false where it cannot. */
async function shareFile(file: File, title: string): Promise<boolean> {
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return true;
    } catch (err) {
      // Closed without sending: nothing more to do
      if (err instanceof DOMException && err.name === 'AbortError') return true;
    }
  }
  return false;
}

/**
 * Saves a stored bill, slip or photo. The app opened from an iPhone's or iPad's home screen has no downloads of its own,
 * so there it goes to the share sheet, which has "Save to Files".
 */
export async function saveDocument(file: { name: string; type: string; bytes: Uint8Array }, title: string): Promise<void> {
  const fromHomeScreen = (navigator as { standalone?: boolean }).standalone === true;
  if (fromHomeScreen && (await shareFile(new File([file.bytes as Uint8Array<ArrayBuffer>], file.name, { type: file.type }), title))) return;
  saveFile(file);
}

/** Saves a file held in the browser. */
export function saveFile({ name, type, bytes }: { name: string; type: string; bytes: Uint8Array }): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Safari reads the file only after the tap is over
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
