import { compressAndWatermarkImage } from '@/lib/utils';
import { uploadDocumentToCloud } from '@/lib/upload-helper';

/** A vendor's credit note (client 11 Dec, item 11): a photo is compressed on the phone first, a PDF goes as it is. */
export async function uploadCreditNoteFile(file: File, opts: { siteName?: string; label: string }): Promise<string> {
  const isPdf = file.type === 'application/pdf';
  const dataUrl = isPdf
    ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      })
    : await compressAndWatermarkImage(file, opts.siteName || 'Amar Infra');
  return uploadDocumentToCloud(dataUrl, {
    fileName: `credit-note-${opts.label.replace(/[^\w-]+/g, '_')}-${Date.now()}.${isPdf ? 'pdf' : 'jpg'}`,
    folder: 'credit-notes',
  });
}
