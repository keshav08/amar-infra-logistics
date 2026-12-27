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
    const unique = (names: (string | undefined)[]) => [...new Set(names.map((n) => n?.trim()).filter(Boolean))];
    const categories = unique(items.map((i) => i.category));
    // Lines sent to a person can have no material: their items are named instead of an empty "()"
    const names = categories.length > 0 ? categories : unique(items.map((i) => i.item_name));
    return `${items.length} materials${names.length > 0 ? ` (${names.slice(0, 3).join(', ')}${names.length > 3 ? '...' : ''})` : ''}`;
  }
  if (req.steel_details && req.steel_details.total_ton > 0) return `${req.steel_details.total_ton} Tons`;
  const line = req.item_details ?? items[0];
  if (line && line.quantity > 0) return [line.quantity, line.unit].filter(Boolean).join(' ');
  if (req.input_mode === 'voice') return 'Quantity in the voice note';
  if (req.input_mode === 'photo' || req.media_url) return 'Quantity on the slip photo';
  return 'Quantity not given';
}
