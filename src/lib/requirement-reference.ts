import type { SiteRequirement } from '@/types';

/**
 * What the purchaser sees of the original requirement while raising its PO: the Site Engineer's slip photo,
 * or, when there is none, the voice note or the typed description of what was asked for.
 */
export interface RequirementReference {
  photoUrl?: string;
  voiceNote?: string;
  description?: string;
}

type RequirementSource = Pick<SiteRequirement, 'media_url' | 'voice_transcript' | 'item_details' | 'items'>;

/** Null when there is no requirement (an in-house store purchase), so nothing is shown. */
export function requirementReference(req: RequirementSource | null | undefined): RequirementReference | null {
  if (!req) return null;
  const photoUrl = req.media_url?.trim() || undefined;
  const voiceNote = req.voice_transcript?.trim() || undefined;
  const typedLines = (req.items || [])
    .filter((it) => it.item_name?.trim() && it.quantity > 0)
    .map((it) => `${it.item_name.trim()}: ${it.quantity} ${it.unit}${it.specs_or_description?.trim() ? ` (${it.specs_or_description.trim()})` : ''}`);
  const detail = req.item_details;
  const description =
    req.item_details?.description?.trim() ||
    (typedLines.length > 0 ? typedLines.join('; ') : undefined) ||
    (detail?.item_name && detail.quantity > 0 ? `${detail.item_name}: ${detail.quantity} ${detail.unit}` : undefined);
  return { photoUrl, voiceNote, description };
}
