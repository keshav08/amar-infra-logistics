import type { HeadOfficeItem } from './head-office-stock';
import { TRANSPORT_DEPT_SITE } from './site-changes';

/**
 * Raise a requirement in one tap from a "Low" stock item (enhancement 4, 15 Dec). The Stock page hands the
 * requirement form the item, its unit and a suggested quantity; the form opens on Transport Dept (where T.D's own
 * requirements are raised) with the line typed in, for the person to check and send.
 */

export interface RequirementPrefill {
  siteId: string;
  category: string;
  itemName: string;
  unit: string;
  quantity: number;
  note: string;
}

/** The quantity suggested: enough to bring the item back up to twice its minimum level, and at least 1. */
export function restockQuantity(inHand: number, minLevel: number): number {
  const wanted = Math.ceil(2 * minLevel - Math.max(0, inHand));
  return Math.max(1, wanted);
}

/** The requirement the form opens with for a low item. */
export function restockPrefill(item: Pick<HeadOfficeItem, 'item' | 'unit' | 'inHand' | 'td'>, minLevel: number): RequirementPrefill {
  return {
    siteId: TRANSPORT_DEPT_SITE.id,
    category: item.td ? 'Spare Parts' : 'Site Maintenance Items',
    itemName: item.item,
    unit: item.unit,
    quantity: restockQuantity(item.inHand, minLevel),
    note: `Stock is low: ${Math.max(0, item.inHand)} ${item.unit} in hand, minimum ${minLevel}.`,
  };
}

/** The event that carries a prefill to the page, which opens the requirement form with it. */
export const RAISE_REQUIREMENT_EVENT = 'siteprocure:raise-requirement';

export function raiseRequirementFor(prefill: RequirementPrefill): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<RequirementPrefill>(RAISE_REQUIREMENT_EVENT, { detail: prefill }));
}
