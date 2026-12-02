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
