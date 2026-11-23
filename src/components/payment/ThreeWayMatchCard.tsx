'use client';

import React from 'react';
import { ThreeWayMatchResult } from '@/types';
import { formatINR } from '@/lib/utils';
import { useLanguage } from '@/context/LanguageContext';
import { CheckCircle2, AlertTriangle, ShieldCheck, Scale, FileText, Truck, FileSpreadsheet } from 'lucide-react';

interface ThreeWayMatchCardProps {
  match: ThreeWayMatchResult;
  poValue: number;
  billAmount: number;
  grnQuantityVerified: number;
  unit?: string;
}

export function ThreeWayMatchCard({
  match,
  poValue,
  billAmount,
  grnQuantityVerified,
  unit = 'MT',
}: ThreeWayMatchCardProps) {
  const { t } = useLanguage();
  const isExact = match.variance_percentage === 0;

  return (
    <div className="rounded-2xl bg-slate-950 border border-slate-800 p-4 space-y-3 text-xs">
      {/* Header Badge */}
      <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
        <span className="font-bold text-slate-200 flex items-center gap-1.5">
          <Scale className="w-4 h-4 text-amber-500" />
          <span>{t('three_way_match')}</span>
        </span>

        <span
          className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1 ${
            isExact
              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
              : 'bg-rose-500/15 text-rose-400 border border-rose-500/30 animate-pulse'
          }`}
        >
          {isExact ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
          <span>{isExact ? t('match_ok') : `${match.variance_percentage}% Variance`}</span>
        </span>
      </div>

      {/* 3 Pillars Comparison */}
      <div className="grid grid-cols-3 gap-2 text-center">
        {/* Pillar 1: Purchase Order */}
        <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
          <div className="flex items-center justify-center gap-1 text-[10px] text-slate-400">
            <FileSpreadsheet className="w-3 h-3 text-blue-400" />
            <span>1. PO Value</span>
          </div>
          <div className="font-bold text-slate-100 text-xs sm:text-sm">{formatINR(poValue)}</div>
          <div className="text-[9px] text-slate-500">Agreed Contract</div>
        </div>

        {/* Pillar 2: GRN Delivered */}
        <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
          <div className="flex items-center justify-center gap-1 text-[10px] text-slate-400">
            <Truck className="w-3 h-3 text-emerald-400" />
            <span>2. GRN Received</span>
          </div>
          <div className="font-bold text-emerald-400 text-xs sm:text-sm">
            {formatINR(match.grn_calculated_value)}
          </div>
          <div className="text-[9px] text-slate-500">
            {grnQuantityVerified} {unit} Verified
          </div>
        </div>

        {/* Pillar 3: Vendor Invoice */}
        <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
          <div className="flex items-center justify-center gap-1 text-[10px] text-slate-400">
            <FileText className="w-3 h-3 text-purple-400" />
            <span>3. Bill Claim</span>
          </div>
          <div className="font-bold text-purple-300 text-xs sm:text-sm">
            {formatINR(billAmount)}
          </div>
          <div className="text-[9px] text-slate-500">Vendor Challan</div>
        </div>
      </div>

      {/* Warnings / Discrepancy details */}
      {match.warnings && match.warnings.length > 0 && (
        <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-[11px] space-y-1">
          <div className="font-bold flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Mismatch Detected in Audit Check:</span>
          </div>
          <ul className="list-disc list-inside space-y-0.5 pl-1">
            {match.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

