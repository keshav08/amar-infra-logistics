import { describe, it, expect } from 'vitest';
import fs from 'node:fs';

const read = (file: string) => fs.readFileSync(`${process.cwd()}/src/components/${file}`, 'utf8');

describe('photos are stored as files, not inside the records', () => {
  // A photo kept inline adds ~200 KB to every phone that syncs the record; a few dozen receipts fill a phone's storage
  it.each([
    ['grn/ChallanReceiveView.tsx', 'receipt photos'],
    ['returns/PurchaseReturnModal.tsx', 'return photos'],
    ['requirement/RequirementForm.tsx', 'indent slip photos'],
    ['invoice/InvoiceUploadPanel.tsx', 'invoice scans'],
    ['payment/PaymentTaskQueue.tsx', 'payment proofs'],
    ['po/advance-slip.ts', 'advance payment slips (the pay form and the advance fields)'],
    ['payment/credit-note-file.ts', "vendors' credit notes"],
  ])('%s uploads its %s', (file) => {
    const source = read(file);
    const compressAt = source.indexOf('compressAndWatermarkImage(');
    expect(compressAt).toBeGreaterThan(-1);
    expect(source.indexOf('uploadDocumentToCloud(', compressAt)).toBeGreaterThan(compressAt);
  });
});
