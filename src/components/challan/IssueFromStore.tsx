'use client';

import React, { useState } from 'react';
import { Search, Warehouse, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { canCreatePO, canCreatePOForRequirement, isRequirementVisibleToUser } from '@/lib/access-scope';
import { mayIssueFromStock } from '@/lib/transport-dept';
import { requirementSubject } from '@/lib/purchase-person';
import { requirementDateOf } from '@/lib/requirement-date';
import { stillToFind, type VehicleRestLine } from '@/lib/stock-issue';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatDate } from '@/lib/utils';
import { StockIssueDialog } from '@/components/requirement/StockIssueDialog';
import type { SiteRequirement } from '@/types';

/**
 * "Issue from store" on the Challan tab (Karan, 24 Dec evening): a challan straight from our own store for a
 * requirement, with no PO. It moved here from the requirement list, so that every challan starts in one place. Pick
 * the requirement, then the items (the Issue from stock window, unchanged). Store items that go with a PO's goods are
 * added inside that PO's New challan instead.
 */
export function IssueFromStoreButton({ onRaisePO }: { onRaisePO?: (req: SiteRequirement, vehicleRest?: VehicleRestLine[]) => void }) {
  const { currentUser } = useAuth();
  const [picking, setPicking] = useState(false);
  const [issuing, setIssuing] = useState<SiteRequirement | null>(null);
  const me = dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser;
  if (!mayIssueFromStock(me)) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setPicking(true)}
        data-testid="challan-issue-from-store"
        className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 active:scale-95"
      >
        <Warehouse className="w-3.5 h-3.5" aria-hidden="true" /> Issue from store
      </button>
      {picking && (
        <RequirementPicker
          onClose={() => setPicking(false)}
          onPick={(req) => {
            setPicking(false);
            setIssuing(req);
          }}
        />
      )}
      {issuing && (
        <StockIssueDialog
          req={issuing}
          onClose={() => setIssuing(null)}
          onRaisePO={onRaisePO && canCreatePO(currentUser.role) && canCreatePOForRequirement(issuing, currentUser) ? onRaisePO : undefined}
        />
      )}
    </>
  );
}

/** The approved requirements that still need something, newest first, with a search. */
function RequirementPicker({ onPick, onClose }: { onPick: (req: SiteRequirement) => void; onClose: () => void }) {
  const { currentUser } = useAuth();
  const [query, setQuery] = useState('');
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: 'issue-from-store-pick', priority: 30 });
  const users = dbStore.getUsers();
  const open = dbStore
    .getRequirements()
    .filter((r) => r.status === 'Approved' && isRequirementVisibleToUser(r, currentUser, users))
    .map((req) => ({ req, serving: dbStore.getServing(req) }))
    .filter(({ serving }) => !serving.complete)
    .sort((a, b) => requirementDateOf(b.req).localeCompare(requirementDateOf(a.req)));
  const q = query.trim().toLowerCase();
  const shown = open.filter(({ req }) => !q || [req.id, req.site_name, requirementSubject(req), req.requested_by_name, ...(req.items ?? []).map((i) => i.item_name)].some((t) => t?.toLowerCase().includes(q)));
  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/60 sm:p-4">
      <div role="dialog" aria-modal="true" aria-label="Issue from store: pick the requirement" data-testid="issue-from-store-pick" className="w-full sm:max-w-xl max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl p-4 gap-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">Issue from store: which requirement?</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <label className="relative block">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search requirements" placeholder="Search number, site, person or item" className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </label>
        {shown.length === 0 ? (
          <p className="p-4 text-center text-slate-500 dark:text-slate-400">{open.length === 0 ? 'No approved requirement is waiting for anything.' : 'No requirement matches.'}</p>
        ) : (
          <ul className="overflow-y-auto space-y-1.5">
            {shown.slice(0, 60).map(({ req, serving }) => (
              <li key={req.id}>
                <button type="button" onClick={() => onPick(req)} data-testid={`issue-from-store-${req.id}`} className="w-full text-left p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500">
                  <span className="flex flex-wrap justify-between gap-2">
                    <span className="font-mono font-bold text-amber-700 dark:text-amber-400">{req.id}</span>
                    <span className="text-slate-500 dark:text-slate-400">{formatDate(requirementDateOf(req))}</span>
                  </span>
                  <span className="block font-semibold">{stillToFind(serving.lines) || requirementSubject(req)}</span>
                  <span className="block text-slate-500 dark:text-slate-400">
                    {req.site_name} • {req.requested_by_name}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {shown.length > 60 && <p className="text-slate-500 dark:text-slate-400">Showing 60 of {shown.length}. Search to find the rest.</p>}
        <p className="text-slate-500 dark:text-slate-400">Going with a PO&apos;s goods? Open New challan on that PO and add the store items there.</p>
      </div>
    </div>
  );
}
