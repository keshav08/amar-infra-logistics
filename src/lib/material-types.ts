/**
 * The 16 material types a requirement can be raised for, and the Purchase Head each one goes to, as in the client's
 * sheet "AMAR INFRA MATERIAL PURCHASE RESPONSIBLE PERSONS" (resources/). The item master and vendor register carry many
 * more categories (and spelling variants); those stay for vendors and old records, but requirements use only these.
 *
 * `category` is the name saved on the requirement: the one the rest of the app already uses (in-house store, access
 * scope, diesel handling). `label` is the sheet's wording, shown in the picker. `aliases` are older or variant names
 * that mean the same material, so old records still route to the right Purchase Head.
 */
export interface MaterialType {
  category: string;
  label: string;
  head: string;
  unit: string;
  /** Its items come in different units (rice in Kg, oil in tins): a line starts with the item's own, never with `unit`. */
  unitVaries?: boolean;
  aliases: readonly string[];
}

export const MATERIAL_TYPES: readonly MaterialType[] = [
  { category: 'Mess Item', label: 'Mess Items', head: 'ANAY SIR', unit: 'Month', unitVaries: true, aliases: ['Mess Items'] },
  { category: 'Diesel', label: 'Bio Diesel, Diesel & Petrol', head: 'ARVIND SIR', unit: 'Litres', aliases: ['Biodiesel', 'Bio Diesel', 'Diesel & Petrol', 'Petrol'] },
  { category: 'Spare Parts', label: 'Spare Parts (T.D.)', head: 'PRAVEEN SHRIVASTAV SIR / SANDEEP CHOUDHARY SIR', unit: 'Lot', aliases: ['Spares Parts', 'Spare Parts (T.D.)'] },
  { category: 'Bitumen', label: 'Bitumen', head: 'VIJAY SAHU SIR', unit: 'MT', aliases: ['Bitumin'] },
  { category: 'Emulsion', label: 'Emulsion', head: 'VIJAY SAHU SIR', unit: 'MT', aliases: [] },
  { category: 'LDO', label: 'LDO', head: 'VIJAY SAHU SIR', unit: 'Litres', aliases: [] },
  { category: 'Cement', label: 'Cement', head: 'YOGESH SIR', unit: 'Bags', aliases: [] },
  { category: 'Concrete', label: 'Concrete', head: 'YOGESH SIR', unit: 'Cu.M', aliases: [] },
  { category: 'Gitti', label: 'Gitti', head: 'YOGESH SIR', unit: 'Brass', aliases: [] },
  { category: 'Hume Pipe', label: 'Hume Pipe', head: 'YOGESH SIR', unit: 'Nos', aliases: [] },
  { category: 'Murum', label: 'Murum', head: 'YOGESH SIR', unit: 'Brass', aliases: ['Murrum'] },
  { category: 'Sand', label: 'Sand', head: 'YOGESH SIR', unit: 'Brass', aliases: [] },
  { category: 'Steel', label: 'Steel', head: 'YOGESH SIR', unit: 'MT', aliases: [] },
  { category: 'Rental Vehicle', label: 'Rental Vehicle', head: 'YOGESH SIR', unit: 'Hours', aliases: ['Rentail Vehicle', 'Vehicle & Machine Rental'] },
  {
    category: 'Crusher Machinery/Plant & Machinery Parts',
    label: 'Crusher Machinery / Plant & Machinery Parts',
    head: 'SUNDRAM SIR',
    unit: 'Set',
    aliases: ['Crusher Machinery', 'Crusher Spare'],
  },
  {
    category: 'Site Maintenance Items',
    label: 'Site Maintenance Items + Shuttering Plates',
    head: 'PIYUSH SIR',
    unit: 'Nos',
    aliases: ['Shuttering Plates', 'Shuttering Plate', 'Site Maintenance Items + Shuttering Plates'],
  },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

const byName = new Map<string, MaterialType>();
for (const t of MATERIAL_TYPES) {
  for (const name of [t.category, t.label, ...t.aliases]) byName.set(norm(name), t);
}

/** The material type a saved category means, or undefined for categories outside the 16 (vendor-only ones). */
export function materialTypeFor(category?: string | null): MaterialType | undefined {
  if (!category) return undefined;
  return byName.get(norm(category));
}

/** The picker label for a saved category: the sheet's wording for the 16, the category itself otherwise. */
export function materialTypeLabel(category: string): string {
  return materialTypeFor(category)?.label ?? category;
}

/** A person's name as words, without "Sir" or "Ji": "YOGESH SIR" -> ["yogesh"]. */
const nameWords = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && w !== 'sir' && w !== 'ji');

/** Same person when every word of the shorter name is a word of the longer: "Vijay" is "Vijay Sahu", "Ram" is not "Sundram". */
function samePerson(a: string, b: string): boolean {
  const [short, long] = [nameWords(a), nameWords(b)].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((w) => long.includes(w));
}

/** The material types the sheet gives to a person, matched by name ("Yogesh Sir" heads Cement, Steel, …). */
export function materialTypesHeadedBy(personName: string): MaterialType[] {
  return MATERIAL_TYPES.filter((t) => t.head.split(/[/,]/).some((head) => samePerson(head, personName)));
}

/** Whether a saved category is one of the given materials, allowing for the sheet's spelling variants. */
export function isCategoryInMaterials(category: string | null | undefined, materials: readonly string[]): boolean {
  if (!category) return false;
  const canonical = (s: string) => norm(materialTypeFor(s)?.category ?? s);
  const wanted = canonical(category);
  return materials.some((m) => canonical(m) === wanted);
}
