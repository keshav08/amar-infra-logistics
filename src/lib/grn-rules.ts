import type { AppSettings, GRNAttachments, ReceiptProof } from '@/types';

/** Photo proofs a GRN cannot be saved without: the site slip, the vendor bill and the vehicle front. */
export const REQUIRED_GRN_PHOTO_SLOTS = ['site_slip', 'bill', 'vehicle_photo_front'] as const satisfies readonly (keyof GRNAttachments)[];

/** Required GRN photo slots that have no photo yet (a removed photo counts as missing). */
export function missingRequiredGrnPhotos(attachments: GRNAttachments): (keyof GRNAttachments)[] {
  return REQUIRED_GRN_PHOTO_SLOTS.filter((slot) => !attachments[slot]);
}

export function isRequiredGrnPhoto(slot: keyof GRNAttachments): boolean {
  return (REQUIRED_GRN_PHOTO_SLOTS as readonly (keyof GRNAttachments)[]).includes(slot);
}

/** Whether the Director's setting requires the receipt documents (the PDF, or a reason for none): on unless turned off. */
export function grnPhotosRequired(settings: Pick<AppSettings, 'grn_photos_required'>): boolean {
  return settings.grn_photos_required !== false;
}

/** A reason shorter than this says nothing ("na", "-"). */
export const MIN_NO_PHOTO_REASON_LENGTH = 5;

export interface ReceiptProofInput {
  /** Defaults to the separate photos. */
  proof?: ReceiptProof;
  attachments: GRNAttachments;
  /** With 'one_file': the photo or PDF of all the documents. */
  documentsFile?: string;
  /** With 'none': why there is no photo. */
  noPhotoReason?: string;
  /** The Director's setting: false makes the separate photos optional. Defaults to required. */
  photosRequired?: boolean;
}

/**
 * What stops a receipt being saved for want of its paperwork, or null. One file (the PDF of the documents, as the
 * app asks for now) needs that file; no document needs a reason; the separate photos, which older versions of the
 * app send, need the required three. With the Director's setting off, the file or the photos are optional.
 */
export function receiptProofProblem(input: ReceiptProofInput): string | null {
  const proof = input.proof ?? 'photos';
  if (proof === 'one_file') {
    if (input.documentsFile || input.photosRequired === false) return null;
    return 'Add the documents as one PDF (or photos), or choose "No document available".';
  }
  if (proof === 'none') {
    return (input.noPhotoReason ?? '').trim().length >= MIN_NO_PHOTO_REASON_LENGTH
      ? null
      : 'Say why there is no document (a few words) before receiving without one.';
  }
  if (input.photosRequired === false) return null;
  const missing = missingRequiredGrnPhotos(input.attachments);
  return missing.length > 0 ? `Upload the required photos before receiving: ${missing.join(', ')}.` : null;
}

/** The fields a receipt stores about its paperwork: only those of the option chosen. */
export function receiptProofFields(input: ReceiptProofInput): {
  receipt_proof: ReceiptProof;
  documents_file?: string;
  no_photo_reason?: string;
} {
  const proof = input.proof ?? 'photos';
  if (proof === 'one_file') return { receipt_proof: proof, documents_file: input.documentsFile };
  if (proof === 'none') return { receipt_proof: proof, no_photo_reason: input.noPhotoReason?.trim() };
  return { receipt_proof: proof };
}
