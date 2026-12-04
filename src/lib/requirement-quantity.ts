import type { SiteRequirement } from '@/types';

type QuantitySource = Pick<SiteRequirement, 'items' | 'steel_details' | 'item_details' | 'input_mode' | 'media_url'>;

/**
 * How much a requirement asks for, in one short line: "10 MT", "2.5 Tons", "3 materials (Steel, Cement)".
 * A requirement raised from a slip photo often has no typed quantity, so it says where the quantity is instead of
 * printing blanks.
 */
export function requirementQuantityText(req: QuantitySource): string {
  const items = req.items ?? [];
  if (items.length > 1) {
    const categories = [...new Set(items.map((i) => i.category).filter(Boolean))];
    return `${items.length} materials (${categories.slice(0, 3).join(', ')}${categories.length > 3 ? '...' : ''})`;
  }
  if (req.steel_details && req.steel_details.total_ton > 0) return `${req.steel_details.total_ton} Tons`;
  const line = req.item_details ?? items[0];
  if (line && line.quantity > 0) return [line.quantity, line.unit].filter(Boolean).join(' ');
  if (req.input_mode === 'voice') return 'Quantity in the voice note';
  if (req.input_mode === 'photo' || req.media_url) return 'Quantity on the slip photo';
  return 'Quantity not given';
}
