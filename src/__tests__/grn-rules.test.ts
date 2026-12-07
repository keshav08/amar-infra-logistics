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

import { grnPhotosRequired, receiptProofFields, receiptProofProblem } from '@/lib/grn-rules';

describe('receiptProofProblem', () => {
  const photo = 'data:image/jpeg;base64,AAA';
  it('the separate photos (the default) need the three required ones', () => {
    expect(receiptProofProblem({ attachments: {} })).toMatch(/site_slip, bill, vehicle_photo_front/);
    expect(receiptProofProblem({ attachments: { site_slip: photo, bill: photo, vehicle_photo_front: photo } })).toBeNull();
  });
  it("with the Director's setting off, the separate photos are optional; one file and no photo keep their rules", () => {
    expect(receiptProofProblem({ attachments: {}, photosRequired: false })).toBeNull();
    expect(receiptProofProblem({ attachments: { bill: photo }, photosRequired: false })).toBeNull();
    expect(receiptProofProblem({ proof: 'one_file', attachments: {}, photosRequired: false })).toMatch(/one photo or PDF/);
    expect(receiptProofProblem({ proof: 'none', attachments: {}, photosRequired: false })).toMatch(/why/);
  });
  it('the setting is on unless the Director turned it off, including on settings saved before it existed', () => {
    expect(grnPhotosRequired({})).toBe(true);
    expect(grnPhotosRequired({ grn_photos_required: true })).toBe(true);
    expect(grnPhotosRequired({ grn_photos_required: false })).toBe(false);
  });
  it('one file needs that file, and no photos', () => {
    expect(receiptProofProblem({ proof: 'one_file', attachments: {} })).toMatch(/one photo or PDF/);
    expect(receiptProofProblem({ proof: 'one_file', attachments: {}, documentsFile: '/api/files/x.pdf' })).toBeNull();
  });
  it('no photo needs a reason of a few words', () => {
    expect(receiptProofProblem({ proof: 'none', attachments: {}, noPhotoReason: '  ' })).toMatch(/why/);
    expect(receiptProofProblem({ proof: 'none', attachments: {}, noPhotoReason: 'Driver had no bill copy' })).toBeNull();
  });
  it('keeps only the fields of the option chosen', () => {
    expect(receiptProofFields({ proof: 'none', attachments: {}, documentsFile: 'x', noPhotoReason: ' Late night ' })).toEqual({ receipt_proof: 'none', no_photo_reason: 'Late night' });
    expect(receiptProofFields({ proof: 'one_file', attachments: {}, documentsFile: 'x', noPhotoReason: 'y' })).toEqual({ receipt_proof: 'one_file', documents_file: 'x' });
    expect(receiptProofFields({ attachments: {} })).toEqual({ receipt_proof: 'photos' });
  });
});
