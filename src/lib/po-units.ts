import type { ItemMaster, POLineItem } from '@/types';
import { isCategoryInMaterials, materialTypeFor } from './material-types';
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

/** How many item names the list under a PO line's name box offers at once. */
const MAX_SUGGESTIONS = 8;

/**
 * The item names to offer under a PO line's name box for what is typed (client 11 Dec, item 6): those containing it,
 * the ones starting with it first, at most 8; none once the name matches one exactly.
 */
export function itemSuggestionsFor(typed: string, names: readonly string[]): string[] {
  const q = typed.trim().toLowerCase();
  if (q && names.some((n) => n.toLowerCase() === q)) return [];
  const hits = q ? names.filter((n) => n.toLowerCase().includes(q)) : [...names];
  const starts = hits.filter((n) => n.toLowerCase().startsWith(q));
  return [...starts, ...hits.filter((n) => !starts.includes(n))].slice(0, MAX_SUGGESTIONS);
}

type MasterItem = Pick<ItemMaster, 'name' | 'category' | 'default_unit' | 'is_active'>;
const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The unit the item master gives an item of a material, or undefined when the name is not one of its items. "Unit" is
 * what the imported master holds where nobody entered a unit, so it says nothing.
 */
export function itemOwnUnit(material: string, itemName: string, items: readonly MasterItem[]): string | undefined {
  const key = nameKey(itemName);
  const item = key ? items.find((i) => i.is_active !== false && nameKey(i.name) === key && isCategoryInMaterials(i.category, [material])) : undefined;
  const unit = item?.default_unit?.trim();
  return unit && unit.toLowerCase() !== 'unit' ? unit : undefined;
}

/** The unit a requirement line starts with before its item is known; empty where the material's items differ. */
export function startingUnit(material: string, items: readonly MasterItem[]): string {
  const type = materialTypeFor(material);
  if (type?.unitVaries) return '';
  return type?.unit || items.find((i) => i.category === material)?.default_unit || 'Nos';
}

interface UnitLine {
  category: string;
  item_name: string;
  unit: string;
  /** Typed by the person: never changed for them. */
  unitTyped?: boolean;
  /** Filled in from the item master, so it goes when the name no longer matches. */
  unitFromItem?: boolean;
}

/** A requirement line after its item name changed: with that item's own unit, unless a unit was typed. */
export function withItemUnit<T extends UnitLine>(line: T, items: readonly MasterItem[]): T {
  if (line.unitTyped) return line;
  const own = itemOwnUnit(line.category, line.item_name, items);
  if (own) return { ...line, unit: own, unitFromItem: true };
  return line.unitFromItem ? { ...line, unit: startingUnit(line.category, items), unitFromItem: false } : line;
}
