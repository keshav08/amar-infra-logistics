export const INHOUSE_STORE_CATEGORIES = [
  'Spare Parts',
  'Crusher Spare',
  'Crusher Machinery/Plant & Machinery Parts',
  'Site Maintenance Items',
  'Shuttering Plates',
  // The site mess: groceries and consumables (potatoes, onions, rice, gas) issued from the store, restocked by PO
  'Mess Item',
] as const;

const INHOUSE_KEYWORDS = [
  'spare',
  'crusher',
  'plant & machinery',
  'machinery parts',
  'site maintenance',
  'shuttering',
  'mess',
];

export function isInHouseStoreCategory(category?: string | null): boolean {
  if (!category) return false;
  const normalized = category.trim().toLowerCase();
  return INHOUSE_KEYWORDS.some((kw) => normalized.includes(kw));
}

