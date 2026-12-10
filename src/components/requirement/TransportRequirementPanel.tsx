'use client';

import React from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { isTDOwnRequirement, mayApproveTDRequirement, tdApproverText } from '@/lib/transport-dept';
import type { SiteRequirement } from '@/types';

/**
 * What a requirement for the Transport Department adds to its row (client's note "Transport department.pdf"):
 * T.D's own requirement (case 4) is approved here by the account the Director named, or the Director, with no
 * "which Director" question.
 */
export function TransportRequirementPanel({ req }: { req: SiteRequirement }) {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  if (!currentUser) return null;
  const users = dbStore.getUsers();
  const sites = dbStore.getSites();
  const tdOwn = isTDOwnRequirement(req, sites);
  if (!tdOwn) return null;

  const decide = (status: 'Approved' | 'Rejected') => {
    try {
      dbStore.updateRequirementStatus(
        req.id,
        status,
        status === 'Approved' ? `Approved by ${currentUser.name} for the Transport Department` : `Rejected by ${currentUser.name}`,
        currentUser.name,
        currentUser.role,
        undefined,
        currentUser.id
      );
      showToast(status === 'Approved' ? `${req.id} approved` : `${req.id} rejected`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save.', 'warning');
    }
  };

  return (
    <div className="w-full flex flex-wrap items-center gap-2" data-testid={`td-panel-${req.id}`}>
      {req.status === 'Submitted' &&
        (mayApproveTDRequirement(currentUser, users) ? (
          <>
            <button
              type="button"
              onClick={() => decide('Approved')}
              data-testid="td-approve"
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 shadow active:scale-95"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Approve for T.D
            </button>
            <button
              type="button"
              onClick={() => decide('Rejected')}
              className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center gap-1 active:scale-95"
            >
              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Reject
            </button>
          </>
        ) : (
          <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">Waiting for approval by {tdApproverText(users)}</span>
        ))}
      {req.td_approver_name && req.status === 'Approved' && (
        <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400" data-testid="td-approver">
          Approved by {req.td_approver_name} (T.D approver)
        </span>
      )}
    </div>
  );
}
