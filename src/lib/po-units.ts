import type { ItemMaster, POLineItem } from '@/types';
import { isCategoryInMaterials } from './material-types';
import { isMiscellaneousHead } from './item-heads';
import { sortNamesAZ } from './sort-az';

/**
 * The unit and the item name on a PO line (Changes.pdf 2.5). The unit is picked from the units already in the data,
 * A to Z, with "+ Add" for a new one. The name is typed freely; as it is typed, the items of the chosen material are
 * suggested, and anything typed is accepted (a closed list waits for the client's answer).
 */

/** Units as a list: trimmed, the first spelling of each kept (case ignored), A to Z. */
export function unitsFrom(units: readonly (string | undefined | null)[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of units) {
    const unit = raw?.replace(/\s+/g, ' ').trim();
    if (unit && !seen.has(unit.toLowerCase())) seen.set(unit.toLowerCase(), unit);
  }
  return sortNamesAZ([...seen.values()]);
}

/** A unit typed through "+ Add": tidied, and the spelling already in use when it is one ("bags" is "Bags"). */
export function tidyUnit(typed: string, units: readonly string[]): string {
  const unit = typed.replace(/\s+/g, ' ').trim();
  return units.find((u) => u.toLowerCase() === unit.toLowerCase()) ?? unit;
}

/**
 * The item names to suggest for a material: the item master's items of that material and the names already ordered
 * under it, A to Z. A Miscellaneous head suggests what was ordered under it before. No material: nothing.
 */
export function itemNameSuggestions(
  material: string | undefined,
  items: readonly Pick<ItemMaster, 'name' | 'category' | 'is_active'>[],
  pos: readonly { items: Pick<POLineItem, 'item_name' | 'category'>[] }[]
): string[] {
  if (!material) return [];
  const matches = (category: string | undefined) =>
    isMiscellaneousHead(material) ? (category ?? '').toLowerCase() === material.toLowerCase() : isCategoryInMaterials(category, [material]);
  const names = [
    ...items.filter((it) => it.is_active !== false && matches(it.category)).map((it) => it.name),
    ...pos.flatMap((po) => po.items.filter((l) => matches(l.category)).map((l) => l.item_name)),
  ];
  return unitsFrom(names);
}
