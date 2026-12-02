import type { GRNAttachments } from '@/types';

/** Photo proofs a GRN cannot be saved without: the site slip, the vendor bill and the vehicle front. */
export const REQUIRED_GRN_PHOTO_SLOTS = ['site_slip', 'bill', 'vehicle_photo_front'] as const satisfies readonly (keyof GRNAttachments)[];

/** Required GRN photo slots that have no photo yet (a removed photo counts as missing). */
export function missingRequiredGrnPhotos(attachments: GRNAttachments): (keyof GRNAttachments)[] {
  return REQUIRED_GRN_PHOTO_SLOTS.filter((slot) => !attachments[slot]);
}

export function isRequiredGrnPhoto(slot: keyof GRNAttachments): boolean {
  return (REQUIRED_GRN_PHOTO_SLOTS as readonly (keyof GRNAttachments)[]).includes(slot);
}
