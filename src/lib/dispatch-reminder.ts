import type { PurchaseOrder } from '@/types';
import { formatQty } from './amounts';

/**
 * "Send reminder" on the Outstanding screen (enhancement 1, 15 Dec): it used to show a message on the sender's own
 * screen and send nothing. It now opens WhatsApp to the party with every line of the PO still to dispatch, and the
 * PO keeps who reminded and when, so the rest of the team sees it was chased.
 */

export interface PendingDispatchLine {
  itemName: string;
  unit: string;
  outstandingQty: number;
}

/** A reminder sent, as the PO keeps it. */
export interface DispatchReminder {
  at: string;
  by_id: string;
  by_name: string;
}

/** The phone number WhatsApp wants: digits only, with India's 91 in front of a 10-digit mobile. Empty when unusable. */
export function whatsAppNumber(phone: string | undefined | null): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return '';
}

/** The message to the party: the PO, the site, and each line still to dispatch. */
export function dispatchReminderText(
  po: Pick<PurchaseOrder, 'po_number' | 'site_name' | 'vendor_name' | 'delivery_date'>,
  lines: readonly PendingDispatchLine[],
  companyName = 'Amar Infra'
): string {
  const items = lines.map((l) => `• ${l.itemName}: ${formatQty(l.outstandingQty)} ${l.unit}`).join('\n');
  const due = po.delivery_date ? `\nIt was due by ${formatDay(po.delivery_date)}.` : '';
  return (
    `Dear ${po.vendor_name},\n\n` +
    `Reminder from ${companyName} on PO ${po.po_number} for ${po.site_name}. Still to be dispatched:\n${items}${due}\n\n` +
    `Please share the dispatch date and vehicle details.`
  );
}

/** The WhatsApp link: straight to the party's chat when its number is known, else the "pick a chat" screen. */
export function whatsAppLink(phone: string | undefined | null, text: string): string {
  const number = whatsAppNumber(phone);
  const encoded = encodeURIComponent(text);
  return number ? `https://wa.me/${number}?text=${encoded}` : `https://api.whatsapp.com/send?text=${encoded}`;
}

/** The latest reminder on a PO, if any. */
export function lastReminder(po: Pick<PurchaseOrder, 'dispatch_reminders'>): DispatchReminder | undefined {
  const all = po.dispatch_reminders ?? [];
  return all.length ? [...all].sort((a, b) => a.at.localeCompare(b.at))[all.length - 1] : undefined;
}

function formatDay(day: string): string {
  const d = new Date(day.length === 10 ? `${day}T00:00:00` : day);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
