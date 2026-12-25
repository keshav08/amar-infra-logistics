import type { jsPDF } from 'jspdf';

/** Opens the phone's share sheet with the PDF (WhatsApp, mail); where a browser cannot share a file it is downloaded. */
export async function sharePdf(doc: jsPDF, fileName: string, title: string): Promise<void> {
  const file = new File([doc.output('blob')], fileName, { type: 'application/pdf' });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (err) {
      // Closed without sending: nothing more to do
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }
  doc.save(fileName);
}

/** Saves a file made in the browser. */
export function saveFile({ name, type, bytes }: { name: string; type: string; bytes: Uint8Array }): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
