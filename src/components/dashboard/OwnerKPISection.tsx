'use client';

import React, { useEffect, useState } from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { formatINR } from '@/lib/utils';
import {
  Clock,
  Truck,
  PackageCheck,
  CreditCard,
  Fuel,
  ArrowUpRight,
  TrendingUp,
} from 'lucide-react';

interface OwnerKPISectionProps {
  pendingApprovalsCount: number;
  activePOsCount: number;
  materialValueReceived: number;
  pendingPayablesAmount: number;
  dieselConsumptionLitres: number;
  onNavigateTab: (tab: 'requirements' | 'pos' | 'grn' | 'payments' | 'consumption') => void;
}

export function OwnerKPISection({
  pendingApprovalsCount,
  activePOsCount,
  materialValueReceived,
  pendingPayablesAmount,
  dieselConsumptionLitres,
  onNavigateTab,
}: OwnerKPISectionProps) {
  const { t } = useLanguage();

  // Subtle count-up effect
  const [animatedValues, setAnimatedValues] = useState({
    approvals: 0,
    pos: 0,
    diesel: 0,
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setAnimatedValues({
        approvals: pendingApprovalsCount,
        pos: activePOsCount,
        diesel: dieselConsumptionLitres,
      });
    }, 100);
    return () => clearTimeout(timer);
  }, [pendingApprovalsCount, activePOsCount, dieselConsumptionLitres]);

  const kpis = [
    {
      id: 'approvals',
      title: t('kpi_pending_approvals'),
      value: animatedValues.approvals,
      formattedValue: `${animatedValues.approvals} Requests`,
      subtext: 'Requires Director decision',
      icon: Clock,
      color: 'amber',
      accentBg: 'bg-amber-500/15',
      accentText: 'text-amber-400',
      tab: 'requirements' as const,
      isAlert: pendingApprovalsCount > 0,
    },
    {
      id: 'pos',
      title: t('kpi_active_pos'),
      value: animatedValues.pos,
      formattedValue: `${animatedValues.pos} Orders`,
      subtext: 'Dispatched & in transit',
      icon: Truck,
      color: 'blue',
      accentBg: 'bg-blue-500/15',
      accentText: 'text-blue-400',
      tab: 'pos' as const,
    },
    {
      id: 'received',
      title: t('kpi_received_material'),
      value: materialValueReceived,
      formattedValue: formatINR(materialValueReceived, true),
      subtext: 'Inspected via site GRN',
      icon: PackageCheck,
      color: 'emerald',
      accentBg: 'bg-emerald-500/15',
      accentText: 'text-emerald-400',
      tab: 'grn' as const,
    },
    {
      id: 'payables',
      title: t('kpi_pending_payables'),
      value: pendingPayablesAmount,
      formattedValue: formatINR(pendingPayablesAmount, true),
      subtext: '3-Way Match verified',
      icon: CreditCard,
      color: 'purple',
      accentBg: 'bg-purple-500/15',
      accentText: 'text-purple-400',
      tab: 'payments' as const,
      isAlert: pendingPayablesAmount > 0,
    },
    {
      id: 'diesel',
      title: t('kpi_diesel_today'),
      value: animatedValues.diesel,
      formattedValue: `${animatedValues.diesel.toLocaleString('en-IN')} L`,
      subtext: 'Fleet & DG sets today',
      icon: Fuel,
      color: 'cyan',
      accentBg: 'bg-cyan-500/15',
      accentText: 'text-cyan-400',
      tab: 'consumption' as const,
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
      {kpis.map((kpi) => {
        const Icon = kpi.icon;

        return (
          <div
            key={kpi.id}
            onClick={() => onNavigateTab(kpi.tab)}
            className={`group relative bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-3xl p-3.5 sm:p-5 shadow-sm hover:shadow-md transition-all duration-200 cursor-pointer hover:-translate-y-0.5 active:scale-[0.98] flex flex-col justify-between min-h-[120px] sm:min-h-[125px] ${
              kpi.id === 'diesel' ? 'col-span-2 sm:col-span-1 lg:col-span-1' : ''
            }`}
          >
            {/* Top row: Icon and drill-down arrow */}
            <div className="flex items-center justify-between">
              <div
                className={`w-9 h-9 rounded-xl ${kpi.accentBg} ${kpi.accentText} flex items-center justify-center transition-transform group-hover:scale-110`}
              >
                <Icon className="w-5 h-5" />
              </div>

              <div className="flex items-center gap-1 text-[11px] text-slate-400 group-hover:text-amber-500 transition-colors">
                <ArrowUpRight className="w-4 h-4 opacity-60 group-hover:opacity-100 transition-opacity" />
              </div>
            </div>

            {/* Bottom info */}
            <div className="mt-3">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block truncate">
                {kpi.title}
              </span>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-slate-100 tracking-tight">
                  {kpi.formattedValue}
                </span>
                {kpi.isAlert && (
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping inline-block" />
                )}
              </div>
              <span className="text-[10px] text-slate-400 dark:text-slate-500 block truncate mt-0.5">
                {kpi.subtext}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

