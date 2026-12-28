'use client';

import React, { useState } from 'react';
import { ChevronRight, ClipboardList, Clock, Store } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { sayStore } from '@/lib/store-purchase-hindi';
import { canCreatePOForRequirement } from '@/lib/access-scope';
import { mayOrderWithoutRequirement } from '@/lib/transport-dept';
import type { VehicleRestLine } from '@/lib/stock-issue';
import type { PurchaseOrder, SiteRequirement } from '@/types';
import { POCreateForm, keptPOFlow, type POFlowMode } from './POCreateForm';
import { StorePurchaseForm, keptStorePurchase } from './StorePurchaseForm';

type Kind = POFlowMode | 'store';

interface NewPurchaseOrderProps {
  /** Opened from a requirement ("Create PO"): straight to its form, with nothing to choose. */
  sourceRequirement?: SiteRequirement | null;
  vehicleRest?: { requirementId: string; lines: VehicleRestLine[] } | null;
  onSuccess: (created: PurchaseOrder[]) => void;
  onCancel: () => void;
  onOpenPO: (poId: string) => void;
}

/**
 * "New PO": what the purchase is for comes first (Karan, 27 Dec). For a site, against its requirement; Purchase for
 * Store, which no site has asked for and which has its own short form; or an old entry with no requirement.
 */
export function NewPurchaseOrder({ sourceRequirement, vehicleRest, onSuccess, onCancel, onOpenPO }: NewPurchaseOrderProps) {
  const { currentUser } = useAuth();
  const say = sayStore(useLanguage().language);
  // An unfinished PO closed by Escape or the phone's Back opens again where it was
  const [kind, setKind] = useState<Kind | null>(() => (sourceRequirement ? 'requirement' : (keptPOFlow() ?? (keptStorePurchase() ? 'store' : null))));

  if (kind === 'store') return <StorePurchaseForm onCancel={onCancel} onBack={() => setKind(null)} onOpenPO={onOpenPO} />;
  if (kind) {
    return (
      <POCreateForm
        key={kind}
        flow={kind}
        sourceRequirement={sourceRequirement}
        vehicleRest={vehicleRest}
        onSuccess={onSuccess}
        onCancel={onCancel}
        onBack={sourceRequirement ? undefined : () => setKind(null)}
      />
    );
  }

  const approved = dbStore.getRequirements().filter((r) => r.status === 'Approved' && canCreatePOForRequirement(r, currentUser)).length;
  const mayOrderDirect = mayOrderWithoutRequirement(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser);
  const choices: { kind: Kind; icon: typeof Store; title: string; text: string; note?: string; disabled?: boolean }[] = [
    {
      kind: 'requirement',
      icon: ClipboardList,
      title: say('For a site'),
      text: say('Order against a requirement the site has raised.'),
      note: approved > 0 ? say('{n} approved', { n: approved }) : say('No approved requirement for your materials yet'),
      disabled: approved === 0,
    },
    { kind: 'store', icon: Store, title: say('Purchase for Store'), text: say('Stock for our own store. No requirement and no site needed.') },
    ...(mayOrderDirect ? [{ kind: 'direct' as const, icon: Clock, title: say('Old entry, no requirement'), text: say('To enter an earlier purchase for a site.') }] : []),
  ];

  return (
    <section aria-labelledby="new-po-title" className="space-y-4" data-testid="po-kind">
      <div>
        <h2 id="new-po-title" className="text-xl font-black text-slate-900 dark:text-slate-100">
          {say('New purchase order')}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">{say('What is this purchase for?')}</p>
      </div>
      <div className="grid gap-3">
        {choices.map(({ kind: k, icon: Icon, title, text, note, disabled }) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            disabled={disabled}
            data-testid={`po-kind-${k}`}
            className="w-full min-h-[84px] p-4 rounded-2xl bg-surface border border-line shadow-sm flex items-center gap-3.5 text-left hover:border-teal-500 active:scale-[0.99] transition-all disabled:opacity-60 disabled:hover:border-line"
          >
            <span className="w-12 h-12 rounded-xl bg-teal-500/10 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Icon className="w-6 h-6" aria-hidden="true" />
            </span>
            <span className="flex-1 min-w-0">
              <strong className="block text-base text-slate-900 dark:text-slate-100">{title}</strong>
              <span className="block text-sm text-slate-600 dark:text-slate-300">{text}</span>
              {note && <span className="block text-sm font-bold text-teal-700 dark:text-teal-300">{note}</span>}
            </span>
            <ChevronRight className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
}
