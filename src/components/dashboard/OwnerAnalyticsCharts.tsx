'use client';

import React from 'react';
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
  CartesianGrid,
  Legend,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { SiteMaster, PurchaseOrder } from '@/types';

interface MaterialAggregateSlice {
  category: string;
  totalSpend: number;
}

interface OwnerAnalyticsChartsProps {
  presetLabel: string;
  isDark: boolean;
  standardSites: SiteMaster[];
  posInPeriod: PurchaseOrder[];
  materialAggregates: MaterialAggregateSlice[];
  chartColors: string[];
}

export function OwnerAnalyticsCharts({
  presetLabel,
  isDark,
  standardSites,
  posInPeriod,
  materialAggregates,
  chartColors,
}: OwnerAnalyticsChartsProps) {
  return (
    <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-[#22365A]">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-teal-600 dark:text-teal-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Executive Analytics &amp; Spend Trends ({presetLabel})
          </h2>
        </div>
        <span className="text-[11px] text-slate-500 font-mono">Navy &amp; Teal Brand Palette</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: Spend by Site */}
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Spend vs Budget by Site (₹ Lakhs)
            </h3>
            <span className="text-[10px] text-slate-400 font-mono">Period Actuals</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={standardSites.map((s) => {
                  const spend = posInPeriod
                    .filter((p) => p.site_id === s.id)
                    .reduce((sum, p) => sum + p.grand_total, 0);
                  return {
                    name: s.code,
                    spend: Number((spend / 100000).toFixed(1)),
                    budget: Number(((s.allocated_budget || 200000000) / 100000).toFixed(1)),
                  };
                })}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke={isDark ? '#22365A' : '#E3E8EF'}
                  vertical={false}
                />
                <XAxis dataKey="name" stroke="#8FA3C0" fontSize={10} tickLine={false} />
                <YAxis stroke="#8FA3C0" fontSize={10} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: isDark ? '#0A1424' : '#FFFFFF',
                    borderColor: isDark ? '#22365A' : '#E3E8EF',
                    borderRadius: '12px',
                    fontSize: '11px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                <Bar
                  dataKey="spend"
                  name="Period Spend (₹ L)"
                  fill={isDark ? '#2DD4BF' : '#0F766E'}
                  radius={[6, 6, 0, 0]}
                />
                <Bar
                  dataKey="budget"
                  name="Allocated Budget (₹ L)"
                  fill="#3B82F6"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Spend by Material Category */}
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Spend by Material Distribution
            </h3>
            <span className="text-[10px] text-slate-400 font-mono">Commodity Split</span>
          </div>
          <div className="h-64 w-full flex items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={materialAggregates
                    .filter((m) => m.totalSpend > 0)
                    .map((m) => ({
                      name: m.category,
                      value: Number((m.totalSpend / 100000).toFixed(1)),
                    }))}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={75}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {materialAggregates.map((entry, index) => (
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
                    fontSize: '11px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '10px', paddingTop: '6px' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
