'use client';

import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
  Legend,
} from 'recharts';
import { BarChart3, TrendingUp } from 'lucide-react';
import { SiteMaster, PurchaseOrder, PaymentRecord } from '@/types';
import { formatINR, toLocalDateKey } from '@/lib/utils';
import { paidAmountOf } from '@/lib/finance';
import { PeriodEmptyState } from '@/components/common/PeriodEmptyState';

interface MaterialAggregateSlice {
  category: string;
  totalSpend: number;
}

interface OwnerAnalyticsChartsProps {
  presetLabel: string;
  isDark: boolean;
  standardSites: SiteMaster[];
  posInPeriod: PurchaseOrder[];
  /** Each site's spend, as Home's Sites view works it out (POs less what Head Office kept, plus stock charged). */
  siteSpend?: Record<string, number>;
  paymentsInPeriod: PaymentRecord[];
  materialAggregates: MaterialAggregateSlice[];
  chartColors: string[];
  onSelectSite?: (siteId: string) => void;
}

export function OwnerAnalyticsCharts({
  presetLabel,
  isDark,
  standardSites,
  posInPeriod,
  siteSpend,
  paymentsInPeriod,
  materialAggregates,
  chartColors,
  onSelectSite,
}: OwnerAnalyticsChartsProps) {
  const topCategory = useMemo(() => {
    const sorted = [...materialAggregates]
      .filter((m) => m.totalSpend > 0)
      .sort((a, b) => b.totalSpend - a.totalSpend);
    return sorted[0] || null;
  }, [materialAggregates]);

  const siteChartData = useMemo(() => {
    return standardSites.map((s) => {
      const spend =
        siteSpend?.[s.id] ??
        (siteSpend ? 0 : posInPeriod.filter((p) => p.site_id === s.id).reduce((sum, p) => sum + p.grand_total, 0));
      return {
        siteId: s.id,
        name: s.code,
        spend: Number((spend / 100000).toFixed(1)),
        budget: Number(((s.allocated_budget || 0) / 100000).toFixed(1)), // offices, the mess and home purchases have none
      };
    });
  }, [standardSites, posInPeriod, siteSpend]);

  const trendChartData = useMemo(() => {
    const byDate: Record<string, { dateKey: string; label: string; committed: number; paid: number }> = {};

    const ensureBucket = (isoDate: string | undefined) => {
      if (!isoDate) return null;
      const d = new Date(isoDate);
      if (Number.isNaN(d.getTime())) return null;
      const dateKey = toLocalDateKey(isoDate);
      if (!byDate[dateKey]) {
        byDate[dateKey] = {
          dateKey,
          label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
          committed: 0,
          paid: 0,
        };
      }
      return byDate[dateKey];
    };

    posInPeriod.forEach((po) => {
      const bucket = ensureBucket(po.created_at);
      if (bucket) bucket.committed += po.grand_total / 100000;
    });

    paymentsInPeriod
      .filter((p) => p.status === 'Paid' || p.status === 'Partially Paid')
      .forEach((pay) => {
        const bucket = ensureBucket(pay.payment_date || pay.created_at);
        if (bucket) bucket.paid += paidAmountOf(pay) / 100000;
      });

    return Object.values(byDate)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .map((entry) => ({
        ...entry,
        committed: Number(entry.committed.toFixed(2)),
        paid: Number(entry.paid.toFixed(2)),
      }));
  }, [posInPeriod, paymentsInPeriod]);

  const pieData = useMemo(
    () =>
      materialAggregates
        .filter((m) => m.totalSpend > 0)
        .map((m) => ({
          name: m.category,
          value: Number((m.totalSpend / 100000).toFixed(1)),
        })),
    [materialAggregates]
  );

  return (
    <div className="space-y-4 pt-4 border-t border-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-teal-600 dark:text-teal-400" />
          <h2 className="text-sm font-bold text-slate-700 dark:text-slate-300">
            Executive Analytics &amp; Spend Trends ({presetLabel})
          </h2>
        </div>
        {topCategory && (
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
            Top Spend: {topCategory.category} ({formatINR(topCategory.totalSpend, true)})
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: Spend by Site (Clickable Bar Drill-Down) */}
        <div className="bg-surface border border-line rounded-3xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Spend vs Budget by Site (₹ Lakhs)
            </h3>
            <span className="text-xs text-slate-400 font-mono">
              {onSelectSite ? 'Click bar to drill down' : 'Period Actuals'}
            </span>
          </div>
          <div className="h-64 w-full">
            {siteChartData.some((row) => row.spend > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={siteChartData}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke={isDark ? '#22365A' : '#E3E8EF'}
                  vertical={false}
                />
                <XAxis dataKey="name" stroke="#8FA3C0" fontSize={12} tickLine={false} />
                <YAxis stroke="#8FA3C0" fontSize={12} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: isDark ? '#0A1424' : '#FFFFFF',
                    borderColor: isDark ? '#22365A' : '#E3E8EF',
                    borderRadius: '12px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Bar
                  dataKey="spend"
                  name="Period Spend (₹ L)"
                  fill={isDark ? '#2DD4BF' : '#0F766E'}
                  radius={[6, 6, 0, 0]}
                  className={onSelectSite ? 'cursor-pointer' : undefined}
                  onClick={(entry) => {
                    const siteId = (entry as unknown as { siteId?: string })?.siteId;
                    if (siteId && onSelectSite) onSelectSite(siteId);
                  }}
                />
                <Bar
                  dataKey="budget"
                  name="Allocated Budget (₹ L)"
                  fill="#3B82F6"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
            ) : (
              <PeriodEmptyState message={`No spend recorded in ${presetLabel}.`} showAllTime />
            )}
          </div>
        </div>

        {/* Chart 2: Spend by Material Category */}
        <div className="bg-surface border border-line rounded-3xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Spend by Material Distribution
            </h3>
            <span className="text-xs text-slate-400 font-mono">Commodity Split</span>
          </div>
          <div className="h-64 w-full flex items-center justify-center">
            {pieData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={75}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {pieData.map((_entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={chartColors[index % chartColors.length]}
                    />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => [`₹${value} Lakhs`, 'Spend']}
                  contentStyle={{
                    backgroundColor: isDark ? '#0A1424' : '#FFFFFF',
                    borderColor: isDark ? '#22365A' : '#E3E8EF',
                    borderRadius: '12px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
              </PieChart>
            </ResponsiveContainer>
            ) : (
              <PeriodEmptyState message={`No material spend in ${presetLabel}.`} showAllTime />
            )}
          </div>
        </div>
      </div>

      {/* Chart 3: Period Spend & Settlement Trend */}
      {trendChartData.length > 0 && (
        <div className="bg-surface border border-line rounded-3xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Daily PO Commitments vs Settled Payments (₹ Lakhs)
              </h3>
            </div>
            <span className="text-xs text-slate-400 font-mono">
              {trendChartData.length} Active Days
            </span>
          </div>
          <div className="h-56 w-full">
            {trendChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="committedGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="paidGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke={isDark ? '#22365A' : '#E3E8EF'}
                  vertical={false}
                />
                <XAxis dataKey="label" stroke="#8FA3C0" fontSize={12} tickLine={false} />
                <YAxis stroke="#8FA3C0" fontSize={12} tickLine={false} />
                <Tooltip
                  formatter={(value) => [`₹${value} Lakhs`]}
                  contentStyle={{
                    backgroundColor: isDark ? '#0A1424' : '#FFFFFF',
                    borderColor: isDark ? '#22365A' : '#E3E8EF',
                    borderRadius: '12px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Area
                  type="monotone"
                  dataKey="committed"
                  name="PO Committed (₹ L)"
                  stroke="#3B82F6"
                  strokeWidth={2}
                  fill="url(#committedGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="paid"
                  name="Payments Settled (₹ L)"
                  stroke="#10B981"
                  strokeWidth={2}
                  fill="url(#paidGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
            ) : (
              <PeriodEmptyState message={`No PO commitments or payments in ${presetLabel}.`} showAllTime />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
