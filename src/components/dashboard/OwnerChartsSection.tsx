'use client';

import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  CartesianGrid,
  Legend,
} from 'recharts';
import { useLanguage } from '@/context/LanguageContext';
import { formatINR } from '@/lib/utils';
import {
  BarChart3,
  PieChart as PieIcon,
  TrendingUp,
  Clock,
  Layers,
  Calendar,
} from 'lucide-react';

export function OwnerChartsSection() {
  const { t } = useLanguage();

  // Spend by Site Data (in ₹ Lakhs)
  const spendBySiteData = [
    { name: 'CG3 Flyover', spend: 218.0, budget: 320.0 },
    { name: 'ODI Highway', spend: 142.5, budget: 250.0 },
    { name: 'RJN Bypass', spend: 94.2, budget: 180.0 },
    { name: 'Narayanpur', spend: 71.5, budget: 150.0 },
    { name: 'Kodwa Solar', spend: 48.3, budget: 120.0 },
  ];

  // Spend by Item Category (Donut Chart)
  const spendByItemData = [
    { name: 'Steel (TMT)', value: 245.5, color: '#f59e0b' }, // amber-500
    { name: 'Cement (OPC/PPC)', value: 168.0, color: '#3b82f6' }, // blue-500
    { name: 'High Speed Diesel', value: 92.4, color: '#10b981' }, // emerald-500
    { name: 'Gitti / Aggregate', value: 65.8, color: '#8b5cf6' }, // purple-500
    { name: 'Bitumen VG-30', value: 54.2, color: '#ec4899' }, // pink-500
    { name: 'Others / Spares', value: 48.6, color: '#64748b' }, // slate-500
  ];

  // Vendor Spend Distribution
  const vendorSpendData = [
    { vendor: 'JSPL Steel', amount: 245.5 },
    { vendor: 'UltraTech Cement', amount: 168.0 },
    { vendor: 'IOCL POL Depot', amount: 92.4 },
    { vendor: 'Maa Chandi Crushers', amount: 65.8 },
    { vendor: 'Bharat Bitumen', amount: 54.2 },
  ];

  // Material Price Trends over past 6 months (Steel ₹/MT & Cement ₹/Bag)
  const priceTrendsData = [
    { month: 'Jun', steelRate: 59500, cementRate: 395 },
    { month: 'Jul', steelRate: 58800, cementRate: 390 },
    { month: 'Aug', steelRate: 58200, cementRate: 385 },
    { month: 'Sep', steelRate: 57500, cementRate: 380 },
    { month: 'Oct', steelRate: 57200, cementRate: 382 },
    { month: 'Nov', steelRate: 57800, cementRate: 385 },
  ];

  // Cycle Time Breakdown (Days from Request -> PO -> GRN -> Paid)
  const cycleTimeData = [
    { stage: 'Req to Approval', days: 0.8 },
    { stage: 'Approval to PO', days: 1.2 },
    { stage: 'PO to GRN Delivery', days: 3.5 },
    { stage: 'GRN to 3-Way Pay', days: 4.0 },
  ];

  // Payables Ageing Buckets (in ₹ Lakhs)
  const payablesAgeingData = [
    { bucket: '0 - 15 Days', amount: 52.8, color: '#10b981' },
    { bucket: '16 - 30 Days', amount: 37.4, color: '#3b82f6' },
    { bucket: '31 - 60 Days', amount: 18.2, color: '#f59e0b' },
    { bucket: '60+ Days (Overdue)', amount: 6.5, color: '#f43f5e' },
  ];

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-slate-950 border border-slate-800 p-2.5 rounded-xl shadow-xl text-xs text-slate-100">
          <p className="font-bold text-amber-400">{label}</p>
          {payload.map((p: any, idx: number) => (
            <p key={idx} className="text-slate-300">
              {p.name}: <strong className="text-white">{p.value}</strong>
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-4">
      {/* Top 2 Charts: Spend by Site & Spend by Item */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: Spend vs Budget by Site */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-amber-500" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                {t('charts_spend_by_site')} (₹ Lakhs)
              </h3>
            </div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">Actual vs Allocated Budget</span>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={spendBySiteData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-800" vertical={false} />
                <XAxis dataKey="name" stroke="#64748b" fontSize={10} tickLine={false} />
                <YAxis stroke="#64748b" fontSize={10} tickLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                <Bar dataKey="spend" name="Actual Spend" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                <Bar dataKey="budget" name="Total Budget" fill="#94a3b8" className="dark:fill-slate-700" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Spend by Item Master (Donut) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PieIcon className="w-4 h-4 text-amber-500" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                {t('charts_spend_by_item')}
              </h3>
            </div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">Total ₹674.5 L</span>
          </div>

          <div className="h-64 w-full flex items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={spendByItemData}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={75}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {spendByItemData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: any) => [`₹${value} Lakhs`, 'Spend']}
                  contentStyle={{ backgroundColor: '#020617', borderColor: '#1e293b', borderRadius: '12px', fontSize: '12px', color: '#fff' }}
                />
                <Legend wrapperStyle={{ fontSize: '10px', paddingTop: '6px' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Middle 2 Charts: Price Trends & Vendor Spend */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 3: Price Trend per Item (Steel TMT & Cement) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-500" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                {t('charts_price_trends')}
              </h3>
            </div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">6 Month Rate History</span>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={priceTrendsData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-800" vertical={false} />
                <XAxis dataKey="month" stroke="#64748b" fontSize={10} tickLine={false} />
                <YAxis yAxisId="steel" stroke="#d97706" fontSize={10} domain={[55000, 61000]} tickLine={false} />
                <YAxis yAxisId="cement" stroke="#0284c7" orientation="right" fontSize={10} domain={[370, 410]} tickLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                <Line
                  yAxisId="steel"
                  type="monotone"
                  dataKey="steelRate"
                  name="Steel TMT (₹/MT)"
                  stroke="#f59e0b"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#f59e0b' }}
                />
                <Line
                  yAxisId="cement"
                  type="monotone"
                  dataKey="cementRate"
                  name="Cement (₹/Bag)"
                  stroke="#38bdf8"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#38bdf8' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 4: Payables Ageing Buckets */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-purple-500" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                {t('charts_payables_ageing')} (₹ Lakhs)
              </h3>
            </div>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">Total Due: ₹114.9 L</span>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={payablesAgeingData} layout="vertical" margin={{ top: 10, right: 15, left: 15, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" className="dark:stroke-slate-800" horizontal={false} />
                <XAxis type="number" stroke="#64748b" fontSize={10} tickLine={false} />
                <YAxis type="category" dataKey="bucket" stroke="#64748b" fontSize={9} tickLine={false} />
                <Tooltip
                  formatter={(val: any) => [`₹${val} Lakhs`, 'Payable']}
                  contentStyle={{ backgroundColor: '#020617', borderColor: '#1e293b', borderRadius: '12px', fontSize: '12px', color: '#fff' }}
                />
                <Bar dataKey="amount" name="Payables" radius={[0, 6, 6, 0]}>
                  {payablesAgeingData.map((entry, idx) => (
                    <Cell key={`age-${idx}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Chart 5: Procurement Cycle Time Breakdown (Days) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-500" />
            <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
              Procurement Velocity: Cycle Time by Milestone (Average Days)
            </h3>
          </div>
          <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20 w-fit">
            Total Average: 9.5 Days (Industry Leading)
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 pt-1">
          {cycleTimeData.map((c, i) => (
            <div key={i} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">{c.stage}</span>
              <div className="text-base sm:text-lg font-black text-amber-600 dark:text-amber-400">{c.days} Days</div>
              <div className="w-full bg-slate-200 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
                <div
                  className="bg-amber-500 h-full rounded-full"
                  style={{ width: `${(c.days / 5) * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

