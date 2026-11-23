'use client';

import React from 'react';
import { dbStore } from '@/lib/db-store';
import { formatDateTime } from '@/lib/utils';
import { History, X, User, ArrowRight, ShieldCheck } from 'lucide-react';

interface AuditLogDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  entityType?: string;
  entityId?: string;
}

export function AuditLogDrawer({ isOpen, onClose, entityType, entityId }: AuditLogDrawerProps) {
  if (!isOpen) return null;

  const logs = dbStore.getAuditLogs(entityType, entityId);

  return (
    <div className="fixed inset-0 z-60 bg-black/80 backdrop-blur-xs flex items-end sm:items-stretch sm:justify-end">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border-t sm:border-t-0 sm:border-l border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-none max-h-[90vh] sm:max-h-full h-full p-4 sm:p-5 shadow-2xl flex flex-col space-y-4 text-slate-900 dark:text-slate-100 animate-in slide-in-from-bottom sm:slide-in-from-right duration-200">
        {/* Mobile Pull Handle */}
        <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-1 sm:hidden shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-100">Immutable Audit Trail</h3>
              <p className="text-[11px] text-slate-400">
                {entityId ? `History for ${entityId}` : 'Complete Operational Log'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Timeline Log List */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-1">
          {logs.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No audit records recorded yet.
            </div>
          ) : (
            logs.map((log) => (
              <div key={log.id} className="relative pl-5 border-l-2 border-slate-800 space-y-1">
                {/* Timeline node */}
                <span className="absolute -left-[5px] top-1 w-2 h-2 rounded-full bg-amber-500 shadow-sm" />

                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span className="font-mono font-bold text-amber-400 uppercase">
                    {log.action}
                  </span>
                  <span>{formatDateTime(log.created_at)}</span>
                </div>

                <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <User className="w-3 h-3 text-slate-400" />
                  <span>
                    {log.actor_name} <span className="text-[10px] text-slate-500">({log.actor_role})</span>
                  </span>
                </div>

                {log.from_status && log.to_status && (
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300">
                    <span className="text-slate-500">{log.from_status}</span>
                    <ArrowRight className="w-3 h-3 text-amber-400" />
                    <span className="text-emerald-400 font-bold">{log.to_status}</span>
                  </div>
                )}

                {log.comment && (
                  <p className="text-xs text-slate-400 italic bg-slate-950 p-2 rounded-lg border border-slate-800/80">
                    &quot;{log.comment}&quot;
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

