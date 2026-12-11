import { compressAndWatermarkImage } from '@/lib/utils';
import { uploadDocumentToCloud } from '@/lib/upload-helper';

/** An advance's payment slip: a photo is compressed on the phone first, a PDF goes as it is. Returns its address. */
export async function uploadAdvanceSlip(file: File, opts: { siteName?: string; label: string }): Promise<string> {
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
    fileName: `advance-${opts.label}-${Date.now()}.${isPdf ? 'pdf' : 'jpg'}`,
    folder: 'advance-proofs',
  });
}
