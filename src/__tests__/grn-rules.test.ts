import { describe, it, expect } from 'vitest';
import { REQUIRED_GRN_PHOTO_SLOTS, missingRequiredGrnPhotos } from '@/lib/grn-rules';

describe('missingRequiredGrnPhotos', () => {
  it('requires the site slip, the vendor bill and the vehicle front photo', () => {
    expect([...REQUIRED_GRN_PHOTO_SLOTS]).toEqual(['site_slip', 'bill', 'vehicle_photo_front']);
  });

  it('lists every required photo when nothing has been uploaded', () => {
    expect(missingRequiredGrnPhotos({})).toEqual(['site_slip', 'bill', 'vehicle_photo_front']);
  });

  it('lists only the required photos that are still missing', () => {
    expect(missingRequiredGrnPhotos({ site_slip: 'data:image/jpeg;base64,AAA' })).toEqual([
      'bill',
      'vehicle_photo_front',
    ]);
  });

  it('treats a removed photo (undefined or empty) as missing', () => {
    expect(
      missingRequiredGrnPhotos({ site_slip: undefined, bill: '', vehicle_photo_front: 'data:image/jpeg;base64,AAA' })
    ).toEqual(['site_slip', 'bill']);
  });

  it('is satisfied once all required photos exist, whatever the optional ones are', () => {
    const photo = 'data:image/jpeg;base64,AAA';
    expect(
      missingRequiredGrnPhotos({ site_slip: photo, bill: photo, vehicle_photo_front: photo })
    ).toEqual([]);
  });
});

import { isRequiredGrnPhoto } from '@/lib/grn-rules';

describe('isRequiredGrnPhoto', () => {
  it('marks only the three mandatory slots as required', () => {
    expect(isRequiredGrnPhoto('bill')).toBe(true);
    expect(isRequiredGrnPhoto('vehicle_photo_back')).toBe(false);
    expect(isRequiredGrnPhoto('receipt_register')).toBe(false);
  });
});

import { DOCUMENT_REQUIRED_MESSAGE, grnPhotosRequired, receiptProofFields, receiptProofProblem } from '@/lib/grn-rules';

describe('receiptProofProblem', () => {
  const photo = 'data:image/jpeg;base64,AAA';
  it('the separate photos (the default) need the three required ones', () => {
    expect(receiptProofProblem({ attachments: {} })).toMatch(/site_slip, bill, vehicle_photo_front/);
    expect(receiptProofProblem({ attachments: { site_slip: photo, bill: photo, vehicle_photo_front: photo } })).toBeNull();
  });
  it("with the Director's setting off, the PDF (or older phones' separate photos) is optional; no document still needs a reason", () => {
    expect(receiptProofProblem({ proof: 'one_file', attachments: {}, photosRequired: false })).toBeNull();
    expect(receiptProofProblem({ attachments: {}, photosRequired: false })).toBeNull();
    expect(receiptProofProblem({ attachments: { bill: photo }, photosRequired: false })).toBeNull();
    expect(receiptProofProblem({ proof: 'none', attachments: {}, photosRequired: false })).toMatch(/why/);
  });
  it('the setting is on unless the Director turned it off, including on settings saved before it existed', () => {
    expect(grnPhotosRequired({})).toBe(true);
    expect(grnPhotosRequired({ grn_photos_required: true })).toBe(true);
    expect(grnPhotosRequired({ grn_photos_required: false })).toBe(false);
  });
  it('one file needs that file, and no photos', () => {
    // It does not point to "No document available", which is not offered while the document is required
    expect(receiptProofProblem({ proof: 'one_file', attachments: {} })).toBe('Add the documents as one PDF (or photos).');
    expect(receiptProofProblem({ proof: 'one_file', attachments: {}, documentsFile: '/api/files/x.pdf' })).toBeNull();
  });
  it('no document is refused while the Director requires it, whatever the reason (QA 1112, C5)', () => {
    expect(receiptProofProblem({ proof: 'none', attachments: {}, noPhotoReason: 'Driver had no bill copy' })).toBe(DOCUMENT_REQUIRED_MESSAGE);
    expect(receiptProofProblem({ proof: 'none', attachments: {}, noPhotoReason: 'Driver had no bill copy', photosRequired: true })).toBe(
      DOCUMENT_REQUIRED_MESSAGE
    );
  });
  it('with the document optional, no photo needs a reason of a few words', () => {
    expect(receiptProofProblem({ proof: 'none', attachments: {}, noPhotoReason: '  ', photosRequired: false })).toMatch(/why/);
    expect(receiptProofProblem({ proof: 'none', attachments: {}, noPhotoReason: 'Driver had no bill copy', photosRequired: false })).toBeNull();
  });
  it('keeps only the fields of the option chosen', () => {
    expect(receiptProofFields({ proof: 'none', attachments: {}, documentsFile: 'x', noPhotoReason: ' Late night ' })).toEqual({ receipt_proof: 'none', no_photo_reason: 'Late night' });
    expect(receiptProofFields({ proof: 'one_file', attachments: {}, documentsFile: 'x', noPhotoReason: 'y' })).toEqual({ receipt_proof: 'one_file', documents_file: 'x' });
    expect(receiptProofFields({ attachments: {} })).toEqual({ receipt_proof: 'photos' });
  });
});

describe('the PDF made on the phone from photos', () => {
  it('stays within what the server accepts for one file', async () => {
    const { MAX_RECEIPT_FILE_BYTES, isTooBigToUpload } = await import('@/lib/receipt-pdf');
    const { MAX_UPLOAD_BYTES } = await import('@/lib/server/upload-policy');
    expect(MAX_RECEIPT_FILE_BYTES).toBe(MAX_UPLOAD_BYTES);
    const base64Of = (bytes: number) => 'A'.repeat(Math.ceil((bytes * 4) / 3));
    expect(isTooBigToUpload(`data:application/pdf;base64,${base64Of(MAX_UPLOAD_BYTES - 1024)}`)).toBe(false);
    expect(isTooBigToUpload(`data:application/pdf;base64,${base64Of(MAX_UPLOAD_BYTES + 1024)}`)).toBe(true);
  });
});
