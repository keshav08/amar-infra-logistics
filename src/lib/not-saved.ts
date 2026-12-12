/**
 * "Not saved" (12 Dec): an entry the server refused stays on the device that made it, and nobody else sees it. The
 * device says so, naming the entry and giving the server's reason, until the person dismisses the notice or the entry
 * is saved after all.
 */

export interface NotSavedEntry {
  /** `${collection}|${id}`: one notice per record. */
  key: string;
  collection: string;
  id: string;
  /** The entry in the app's words: "Challan CHAL/HO/2026-080/2". */
  what: string;
  /** The server's reason, as it gave it. */
  reason: string;
  /** When the server refused it (ISO). */
  at: string;
  /** The record's updated_at when refused: the same version, refused again, is not shown again once dismissed. */
  version: string;
}

type Rec = Record<string, unknown> & { id?: unknown };

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : '');

/** What a record is, in the app's words, for the notice. */
export function describeRecord(collection: string, record: Rec): string {
  const id = text(record.id);
  const po = text(record.po_number);
  const name = text(record.name);
  const item = text(record.item_name);
  const base = (() => {
    switch (collection) {
      case 'siteprocure_challans':
        return `Challan ${text(record.challan_number) || id}`;
      case 'siteprocure_pos':
        return `PO ${po || id}`;
      case 'siteprocure_requirements':
        return `Requirement ${id}`;
      case 'siteprocure_grns':
        return `GRN ${id}${po ? ` on ${po}` : ''}`;
      case 'siteprocure_payments':
        return po ? `Payment on ${po}` : 'A payment';
      case 'siteprocure_advance':
        return po ? `Advance on ${po}` : 'An advance';
      case 'siteprocure_invoices':
        return `Invoice ${text(record.invoice_number) || id}${po ? ` on ${po}` : ''}`;
      case 'siteprocure_returns':
        return `Return ${text(record.return_number) || id}`;
      case 'siteprocure_credit_notes':
        return `Credit note ${text(record.credit_note_number) || id}`;
      case 'siteprocure_po_revisions':
        return po ? `Revision of ${po}` : 'A PO revision';
      case 'siteprocure_stock':
        return record.item_category === 'Opening stock' ? `Opening stock of ${item || id}` : `Stock of ${item || id}`;
      case 'siteprocure_vendors':
        return `Party ${name || id}`;
      case 'siteprocure_sites':
        return `Site ${name || id}`;
      case 'siteprocure_items':
        return `Item ${name || id}`;
      case 'siteprocure_users':
        return `Account of ${name || id}`;
      case 'siteprocure_settings':
        return 'Settings';
      case 'siteprocure_permissions':
        return 'Item permissions';
      case 'siteprocure_diesel':
        return 'A diesel entry';
      case 'siteprocure_audit':
        return 'A history entry';
      case 'siteprocure_app_notifications':
        return 'A notice';
      default:
        return 'An entry';
    }
  })();
  // "Deleting challan …", but "Deleting PO …" and "Deleting GRN …"
  const lower = /^[A-Z][a-z]/.test(base) ? `${base.charAt(0).toLowerCase()}${base.slice(1)}` : base;
  return record.deleted_at ? `Deleting ${lower}` : base;
}

/**
 * Whether a refusal is the person's to know about. History and notices are written by the app beside what the person
 * does, and the server keeps them as first saved; a Site Engineer's receipt updates the bill's payment task, which the
 * server rebuilds itself. Those refusals are expected, and nothing the person entered is lost.
 */
export function showsRefusal(collection: string, role: string | undefined): boolean {
  if (collection === 'siteprocure_audit' || collection === 'siteprocure_app_notifications') return false;
  return !(role === 'site_engineer' && collection === 'siteprocure_payments');
}

const MAX_ENTRIES = 50;
const MAX_DISMISSED = 200;

/**
 * The notices after a push: refused records added (newest first), and any record saved now taken off. `shows` says
 * which refusals the person is told of: what they changed on this device, not copies it sends again.
 */
export function afterPush(
  entries: readonly NotSavedEntry[],
  dismissed: readonly string[],
  collection: string,
  sent: readonly Rec[],
  rejected: ReadonlyMap<string, string>,
  retry: ReadonlySet<string>,
  now = new Date().toISOString(),
  shows: (id: string) => boolean = () => true
): NotSavedEntry[] {
  const keyOf = (id: string) => `${collection}|${id}`;
  const savedKeys = new Set(
    sent.map((r) => String(r.id ?? '')).filter((id) => id && !rejected.has(id) && !retry.has(id)).map(keyOf)
  );
  const refused = sent
    .filter((r) => rejected.has(String(r.id ?? '')) && shows(String(r.id)))
    .map((r): NotSavedEntry => {
      const id = String(r.id);
      return { key: keyOf(id), collection, id, what: describeRecord(collection, r), reason: rejected.get(id) ?? '', at: now, version: text(r.updated_at) };
    })
    // Dismissed, and sent again unchanged (a new session sends what the server lacks): already seen
    .filter((e) => !dismissed.includes(dismissedKey(e)));
  const refusedKeys = new Set(refused.map((e) => e.key));
  return [...refused, ...entries.filter((e) => !savedKeys.has(e.key) && !refusedKeys.has(e.key))].slice(0, MAX_ENTRIES);
}

/** What a dismissed notice is remembered by: the record and the version refused. */
export const dismissedKey = (entry: Pick<NotSavedEntry, 'key' | 'version'>) => `${entry.key}|${entry.version}`;

/** The dismissed list after dismissing these notices, newest kept. */
export function withDismissed(dismissed: readonly string[], gone: readonly NotSavedEntry[]): string[] {
  const keys = gone.map(dismissedKey);
  return [...keys, ...dismissed.filter((k) => !keys.includes(k))].slice(0, MAX_DISMISSED);
}
