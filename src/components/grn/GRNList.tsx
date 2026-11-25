'use client';

import React, { useState } from 'react';
import { GoodsReceiptNote } from '@/types';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { formatDateTime } from '@/lib/utils';
import { useLightbox } from '@/context/LightboxContext';
import { useModalDismiss } from '@/lib/modal-stack';
import {
  Image as ImageIcon,
  History,
  Search,
  Scale,
  X,
  ArrowLeft,
} from 'lucide-react';

interface GRNListProps {
  onOpenAudit: (entityType: string, entityId: string) => void;
  selectedSiteId?: string;
}

export function GRNList({ onOpenAudit, selectedSiteId }: GRNListProps) {
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();
  const [searchQuery, setSearchQuery] = useState('');
  const [viewingAttachments, setViewingAttachments] = useState<GoodsReceiptNote | null>(null);

  useModalDismiss({
    isOpen: Boolean(viewingAttachments),
    onDismiss: () => setViewingAttachments(null),
    modalId: `grn-attachments-${viewingAttachments?.id || 'modal'}`,
    priority: 15,
  });

  const allGRNs = dbStore.getGRNs(selectedSiteId);

  const filteredGRNs = allGRNs.filter((g) => {
    return (
      searchQuery === '' ||
      g.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      g.po_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      g.vehicle_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      g.item_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      g.site_name.toLowerCase().includes(searchQuery.toLowerCase())
    );
  });

  return (
    <div className="space-y-4">
      {/* Attachments Viewer Modal */}
      {viewingAttachments && (
        <div className="fixed inset-0 z-60 bg-black/90 flex flex-col items-center justify-end sm:justify-center p-0 sm:p-4">
          <div className="w-full max-w-3xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 overflow-y-auto max-h-[92vh] space-y-4 text-slate-900 dark:text-slate-100">
            {/* Mobile Sheet Handle */}
            <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-2 sm:hidden shrink-0" />

            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-sm sm:text-base text-amber-400">
                  {viewingAttachments.id} • Attached Site Evidence
                </h3>
                <p className="text-xs text-slate-400">
                  Vehicle: {viewingAttachments.vehicle_number} • Lot {viewingAttachments.lot_number}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setViewingAttachments(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1 transition-all"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t('back')}</span>
                </button>
                <button
                  onClick={() => setViewingAttachments(null)}
                  className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
                  title="Close (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {Object.entries(viewingAttachments.attachments).map(([key, url]) => {
                if (!url) return null;
                const time =
                  viewingAttachments.attachment_timestamps[
                    key as keyof typeof viewingAttachments.attachment_timestamps
                  ];

                return (
                  <div
                    key={key}
                    onClick={() => {
                      openLightbox({
                        url,
                        title: `${viewingAttachments.id} • ${key.replace(/_/g, ' ').toUpperCase()}`,
                        subtitle: `Vehicle: ${viewingAttachments.vehicle_number} • Lot ${viewingAttachments.lot_number} • ${viewingAttachments.site_name}`,
                        timestamp: time,
                      });
                    }}
                    className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 cursor-pointer hover:border-amber-500/60 transition-all group"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-300 capitalize truncate">
                        {key.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[9px] text-amber-400 group-hover:underline flex items-center gap-0.5">
                        <ImageIcon className="w-3 h-3" /> Zoom
                      </span>
                    </div>
                    <div className="rounded-lg overflow-hidden border border-slate-800 h-40 bg-black relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt={key} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                      <div className="absolute inset-0 bg-slate-950/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <span className="bg-slate-900/90 text-amber-400 text-[10px] px-2 py-0.5 rounded-full font-mono">
                          Tap to Inspect
                        </span>
                      </div>
                    </div>
                    {time && (
                      <span className="text-[9px] text-amber-400 font-mono block truncate">
                        Captured: {time}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Search Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-sm">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search GRN, Vehicle Number, PO Number..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-11 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* GRN Cards Grid */}
      {filteredGRNs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center text-slate-500">
          <p className="text-sm font-medium">No Goods Receipt Notes found.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredGRNs.map((grn) => {
            const hasAttachments = Object.values(grn.attachments).some(Boolean);

            return (
              <div
                key={grn.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-3xl p-4 sm:p-5 shadow-sm hover:shadow-md space-y-3.5 transition-all text-slate-900 dark:text-slate-100"
              >
                {/* Header: GRN ID & Vehicle */}
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800/80 pb-2.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-amber-600 dark:text-amber-400">{grn.id}</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30">
                        Lot #{grn.lot_number}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                      PO: {grn.po_number} • {formatDateTime(grn.created_at)}
                    </span>
                  </div>

                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                      grn.discrepancy_flag === 'exact'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30'
                        : grn.discrepancy_flag === 'short'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30'
                    }`}
                  >
                    {grn.discrepancy_flag}
                  </span>
                </div>

                {/* Material & Vehicle */}
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500 dark:text-slate-400">Material Item:</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">{grn.item_name}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500 dark:text-slate-400">Site Location:</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{grn.site_name}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500 dark:text-slate-400">Vehicle / Dumper:</span>
                    <span className="font-mono font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                      {grn.vehicle_number}
                    </span>
                  </div>
                </div>

                {/* Quantities & Lots Overview */}
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Received (This Lot):</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 text-sm">
                      {grn.qty_received} {grn.unit}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Cumulative Received:</span>
                    <span>
                      {grn.cumulative_received_so_far} / {grn.qty_ordered} {grn.unit}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Remaining Balance:</span>
                    <span
                      className={
                        grn.balance_remaining <= 0 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-amber-600 dark:text-amber-400 font-bold'
                      }
                    >
                      {grn.balance_remaining} {grn.unit}
                    </span>
                  </div>
                </div>

                {/* Kata / Weighbridge Weights if recorded */}
                {grn.kata_weight_net && (
                  <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-[11px] flex items-center justify-between text-slate-700 dark:text-slate-300">
                    <span className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                      <Scale className="w-3.5 h-3.5 text-amber-500" />
                      <span>Kata Net Weight:</span>
                    </span>
                    <span className="font-extrabold text-amber-600 dark:text-amber-400">
                      {grn.kata_weight_net} MT (Gross: {grn.kata_weight_gross} - Tare: {grn.kata_weight_tare})
                    </span>
                  </div>
                )}

                {/* Footer: Attachments, Audit, Receiver */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                  <button
                    onClick={() => onOpenAudit('grn', grn.id)}
                    className="text-slate-500 dark:text-slate-400 hover:text-amber-500 flex items-center gap-1 font-medium transition-colors min-h-[38px] active:scale-95"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>Audit Log</span>
                  </button>

                  <div className="flex items-center gap-2">
                    {hasAttachments && (
                      <button
                        onClick={() => setViewingAttachments(grn)}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1.5 transition-all min-h-[40px] active:scale-95"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-amber-500" />
                        <span>View Photos ({Object.values(grn.attachments).filter(Boolean).length})</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

