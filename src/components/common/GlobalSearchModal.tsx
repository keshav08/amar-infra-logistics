'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { dbStore } from '@/lib/db-store';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR } from '@/lib/utils';
import { billRefOf } from '@/lib/finance';
import { ActiveTab, storedAccount } from '@/components/layout/BottomNav';
import { useAuth } from '@/context/AuthContext';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import {
  Search,
  X,
  ClipboardList,
  FileSpreadsheet,
  Truck,
  Building2,
  ArrowRight,
  CreditCard,
} from 'lucide-react';
import { requirementSubject } from '@/lib/purchase-person';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onNavigateToPO: (poId: string) => void;
  /** For the login whose tabs are its own: opens the lifecycle of what was found, by a requirement's or a PO's id. */
  onOpenLifecycle?: (id: string) => void;
}

export function GlobalSearchModal({
  isOpen,
  onClose,
  onNavigateTab,
  onNavigateToPO,
  onOpenLifecycle,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const { currentUser } = useAuth();
  // The person who buys only diesel has no challans (Karan, 25 Dec)
  const noChallans = buysOnlyDiesel(storedAccount(currentUser));

  useModalDismiss({
    isOpen,
    onDismiss: onClose,
    modalId: 'global-command-search',
    priority: 30,
  });

  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => setQuery(''), 0);
    return () => clearTimeout(t);
  }, [isOpen]);

  const q = query.trim().toLowerCase();

  const results = useMemo(() => {
    // An old record may lack a field; it is then not found by it
    const has = (text: string | undefined) => (text ?? '').toLowerCase().includes(q);
    const reqs = dbStore.getRequirements();
    const pos = dbStore.getPOs();
    const challans = dbStore.getChallans();
    const payments = dbStore.getPayments();
    const sites = dbStore.getSites();

    const matchedPOs = pos
      .filter(
        (p) =>
          !q ||
          has(p.po_number) ||
          has(p.vendor_name) ||
          has(p.site_name) ||
          p.items.some((i) => has(i.item_name))
      )
      .slice(0, 5);

    const matchedReqs = reqs
      .filter(
        (r) =>
          !q ||
          has(r.id) ||
          has(r.site_name) ||
          has(r.item_category) ||
          has(r.item_details?.item_name)
      )
      .slice(0, 4);

    const matchedChallans = (noChallans ? [] : challans)
      .filter(
        (c) =>
          !q ||
          has(c.challan_number) ||
          has(c.vehicle_number) ||
          has(c.po_number) ||
          has(c.vendor_name)
      )
      .slice(0, 4);

    const matchedPayments = payments
      .filter(
        (p) =>
          !q ||
          has(p.id) ||
          has(p.vendor_name) ||
          has(p.bill_number) ||
          has(p.po_number)
      )
      .slice(0, 3);

    // A site has a screen of its own only on Home
    const matchedSites = (onOpenLifecycle ? [] : sites)
      .filter(
        (s) =>
          !q ||
          has(s.name) ||
          has(s.code) ||
          has(s.state)
      )
      .slice(0, 3);

    return { matchedPOs, matchedReqs, matchedChallans, matchedPayments, matchedSites };
  }, [q, noChallans, onOpenLifecycle]);

  if (!isOpen) return null;

  const totalHits =
    results.matchedPOs.length +
    results.matchedReqs.length +
    results.matchedChallans.length +
    results.matchedPayments.length +
    results.matchedSites.length;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[75] bg-slate-950/80 backdrop-blur-sm flex items-start justify-center p-3 sm:p-6 pt-12 sm:pt-20 animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-3xl bg-surface border border-line shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-line bg-surface-muted">
          <Search className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to PO number, vendor, vehicle plate (CG-04...), material, or site..."
            className="flex-1 bg-transparent border-0 outline-none text-sm font-medium placeholder:text-slate-400"
          />
          <span className="hidden sm:inline-block text-xs font-mono px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-500">
            ESC
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white"
            aria-label="Close Search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-3 space-y-3 text-xs">
          {totalHits === 0 ? (
            <div className="py-10 text-center text-slate-500">
              No procurement records match &quot;{query}&quot;.
            </div>
          ) : (
            <>
              {results.matchedPOs.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-xs font-bold text-slate-400 flex items-center gap-1.5">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-teal-500" />
                    <span>Purchase Orders</span>
                  </div>
                  {results.matchedPOs.map((po) => (
                    <button
                      key={po.id}
                      type="button"
                      onClick={() => {
                        if (onOpenLifecycle) onOpenLifecycle(po.id);
                        else onNavigateToPO(po.id);
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                          {po.po_number} • {po.vendor_name}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {po.site_name} • {formatINR(po.grand_total)} • {po.status}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-teal-500 shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              {results.matchedReqs.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-xs font-bold text-slate-400 flex items-center gap-1.5">
                    <ClipboardList className="w-3.5 h-3.5 text-amber-500" />
                    <span>Site Requirements</span>
                  </div>
                  {results.matchedReqs.map((req) => (
                    <button
                      key={req.id}
                      type="button"
                      onClick={() => {
                        if (onOpenLifecycle) onOpenLifecycle(req.id);
                        else onNavigateTab('requirements');
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {req.id} • {req.item_details?.item_name || requirementSubject(req)}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {req.site_name} • {req.status}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-amber-500 shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              {results.matchedChallans.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-xs font-bold text-slate-400 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-blue-500" />
                    <span>Delivery Challans &amp; Vehicles</span>
                  </div>
                  {results.matchedChallans.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        if (onOpenLifecycle) onOpenLifecycle(c.requirement_id || c.po_id);
                        else onNavigateTab('grn');
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {c.challan_number} • Veh {c.vehicle_number}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {c.po_number} • {c.vendor_name} → {c.site_to_name}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-blue-500 shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              {results.matchedPayments.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-xs font-bold text-slate-400 flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Payments &amp; Invoices</span>
                  </div>
                  {results.matchedPayments.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        if (onOpenLifecycle) onOpenLifecycle(p.po_id);
                        else onNavigateTab('payments');
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {p.vendor_name} • {billRefOf(p) ?? 'No invoice yet'}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {p.po_number} • {formatINR(p.net_payable)} • {p.status}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-emerald-500 shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              {results.matchedSites.length > 0 && (
                <div className="space-y-1">
                  <div className="px-2 text-xs font-bold text-slate-400 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-purple-500" />
                    <span>Sites</span>
                  </div>
                  {results.matchedSites.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        onNavigateTab('dashboard');
                        onClose();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {s.code} — {s.name}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {s.state} • Incharge: {s.incharge_name}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-purple-500 shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

