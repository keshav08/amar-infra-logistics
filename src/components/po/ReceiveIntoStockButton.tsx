'use client';

import React, { useState } from 'react';
import { Warehouse, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { formatQty } from '@/lib/amounts';
import { isStorePurchase, storeNameOf } from '@/lib/store-purchase';
import { NumberField } from '@/components/common/NumberField';
import type { PurchaseOrder } from '@/types';

/**
 * T.D receives into Head Office stock what is left on a T.D PO (client's note, case 2, still open): when the vendor
 * delivered to the site and the excess came to stock. Up to what is still to arrive on each line.
 */
export function ReceiveIntoStockButton({ po }: { po: PurchaseOrder }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  if (!currentUser) return null;
  const account = dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser;
  if (dbStore.isDirectBill(po) || !dbStore.mayReceiveIntoStock(po, account) || (po.status !== 'Issued' && po.status !== 'Partially Received')) return null;
  const lines = dbStore.getDirectReceiptLines(po.id).filter((l) => l.toReceive > 0);
  if (lines.length === 0) return null;
  // A purchase for our own store goes into the store it names (Karan, 27 Dec)
  const into = isStorePurchase(po) ? storeNameOf(po) : 'Head Office stock';

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const grns = dbStore.receiveIntoStock(po.id, { lines: lines.map((l) => ({ line_id: l.lineId, qty_received: qty[l.lineId] ?? 0 })) }, currentUser);
      showToast(`${grns.map((g) => `${formatQty(g.qty_received)} ${g.unit} ${g.item_name}`).join(', ')} received into ${into}`, 'success');
      setOpen(false);
      setQty({});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not receive into stock.');
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="receive-into-stock"
        className="px-2.5 py-1 rounded-xl border border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300 text-xs font-bold flex items-center gap-1 active:scale-95"
      >
        <Warehouse className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Receive into stock</span>
      </button>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/60">
          <form
            role="dialog"
            aria-modal="true"
            aria-label={`Receive ${po.po_number} into ${into}`}
            onSubmit={save}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 space-y-3 text-xs text-slate-900 dark:text-slate-100"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold">Receive {po.po_number} into {into}</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-300">{isStorePurchase(po) ? `What came to the ${into} from ${po.vendor_name}.` : `What came to Head Office from ${po.vendor_name}, not to the site.`} The vendor is paid for it as for any receipt.</p>
            <ul className="space-y-2">
              {lines.map((l) => (
                <li key={l.lineId} className="grid grid-cols-[1fr_7rem] gap-2 items-end">
                  <span>
                    <span className="font-semibold block">{l.itemName}</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {formatQty(l.toReceive)} {l.unit} still to arrive
                    </span>
                  </span>
                  <NumberField
                    value={qty[l.lineId] ?? 0}
                    onValueChange={(v) => setQty((prev) => ({ ...prev, [l.lineId]: v ?? 0 }))}
                    decimals={3}
                    aria-label={`${l.itemName} into stock`}
                    className="h-9 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2"
                  />
                </li>
              ))}
            </ul>
            {error && (
              <p role="alert" className="font-semibold text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
                Cancel
              </button>
              <button type="submit" className="px-3 py-2 rounded-xl bg-teal-600 text-white font-bold">
                Receive into stock
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
