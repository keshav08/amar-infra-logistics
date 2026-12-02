'use client';

import React, { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { motion } from 'framer-motion';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { useCompany } from '@/context/CompanyContext';
import { useTheme } from '@/context/ThemeContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, formatDate } from '@/lib/utils';
import { downloadCsv } from '@/lib/csv-export';
import { CHART_PALETTE_LIGHT, CHART_PALETTE_DARK } from '@/lib/theme-constants';
import { POOutstandingView } from '@/components/challan/POOutstandingView';
import { SiteRequirement, PaymentRecord } from '@/types';
import { ActiveTab } from '../layout/BottomNav';
import { CORE_MATERIAL_CONFIG } from './OwnerDashboardConstants';
import { ViewModeToggle, type ViewMode } from './ViewModeToggle';
import {
  deliveredValueOfPO,
  dieselSiteSplit,
  isCommittedPO,
  labelSite,
  outstandingAmountOf,
  paidAmountOf,
  resolveMaterialCategory,
} from '@/lib/finance';
import {
  Building2,
  Package,
  CreditCard,
  Truck,
  Plus,
  ArrowRight,
  ArrowLeft,
  Search,
  Clock,
  ShieldCheck,
  Calendar,
  ExternalLink,
  FileSpreadsheet,
  Download,
  AlertTriangle,
} from 'lucide-react';

const OwnerAnalyticsCharts = dynamic(
  () => import('./OwnerAnalyticsCharts').then((m) => m.OwnerAnalyticsCharts),
  { ssr: false }
);
const OwnerCreditorsTab = dynamic(
  () => import('./OwnerCreditorsTab').then((m) => m.OwnerCreditorsTab),
  { ssr: false }
);
const PendingApprovalsWidget = dynamic(
  () => import('./PendingApprovalsWidget').then((m) => m.PendingApprovalsWidget),
  { ssr: false }
);

interface OwnerDashboardProps {
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
  onOpenAddSite: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenRequirementPopup: (req: SiteRequirement) => void;
  onOpenPaymentPopup: (pay: PaymentRecord) => void;
}

export function OwnerDashboard({
  selectedSiteId: _selectedSiteId,
  onSelectSite: _onSelectSite,
  onOpenAddSite,
  onNavigateTab,
  onOpenRequirementPopup: _onOpenRequirementPopup,
  onOpenPaymentPopup: _onOpenPaymentPopup,
}: OwnerDashboardProps) {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const { settings: company } = useCompany();
  const { range, isDateInRange, presetLabel } = usePeriodFilter();
  const isDark = theme === 'dark';

  const [_tick, setTick] = useState(0);
  useEffect(() => {
    return dbStore.subscribe(() => setTick((v) => v + 1));
  }, []);

  // Three primary reorganized tabs: 'sites' | 'materials' | 'creditors'
  const [activeTab, setActiveTab] = useState<'sites' | 'materials' | 'creditors'>('sites');

  // Fast Search, Sorting & View Controls for Sites and Materials
  const [siteSearchQuery, setSiteSearchQuery] = useState<string>('');
  const [siteSort, setSiteSort] = useState<'spend_desc' | 'budget_pct_desc' | 'alpha'>('spend_desc');
  const [siteViewMode, setSiteViewMode] = useState<ViewMode>('table');
  const [materialViewMode, setMaterialViewMode] = useState<ViewMode>('table');
  const [siteBudgetFilter, setSiteBudgetFilter] = useState<'all' | 'near_over' | 'active'>('all');
  const [materialSearchQuery, setMaterialSearchQuery] = useState<string>('');

  // Drill-down states
  const [selectedSiteDrilldown, setSelectedSiteDrilldown] = useState<string | null>(null);
  const [siteItemCategoryFilter, setSiteItemCategoryFilter] = useState<string>('all');
  const [siteItemSearch, setSiteItemSearch] = useState<string>('');

  const [selectedMaterialDrilldown, setSelectedMaterialDrilldown] = useState<string | null>(null);

  useModalDismiss({
    isOpen: Boolean(selectedSiteDrilldown),
    onDismiss: () => setSelectedSiteDrilldown(null),
    modalId: `dashboard-site-drilldown-${selectedSiteDrilldown || 'view'}`,
    priority: 6,
  });

  useModalDismiss({
    isOpen: Boolean(selectedMaterialDrilldown),
    onDismiss: () => setSelectedMaterialDrilldown(null),
    modalId: `dashboard-material-drilldown-${selectedMaterialDrilldown || 'view'}`,
    priority: 6,
  });

  // PO Outstanding & Inline Approvals drawer toggles
  const [showPOOutstandingView, setShowPOOutstandingView] = useState<boolean>(false);
  const [showApprovalsDrawer, setShowApprovalsDrawer] = useState<boolean>(false);

  // 1. Raw Data from dbStore
  const allSites = dbStore.getSites(false);
  const approvedSites = allSites.filter((s) => s.approval_status === 'Approved');
  const pendingSites = dbStore.getPendingSites();

  const allPOs = dbStore.getPOs();
  const allChallans = dbStore.getChallans();
  const allGrns = dbStore.getGRNs();
  const allPayments = dbStore.getPayments();
  const allDieselLogs = dbStore.getDieselLogs();
  const allVendors = dbStore.getVendors();
  const allItems = dbStore.getItems();

  // 2. Period Filtered Collections
  const posInPeriod = allPOs.filter((p) => isCommittedPO(p) && isDateInRange(p.created_at));
  const challansInPeriod = allChallans.filter((c) => isDateInRange(c.created_at || c.challan_date));
  const paymentsInPeriod = allPayments.filter((p) => isDateInRange(p.payment_date || p.created_at));
  const dieselInPeriod = allDieselLogs.filter((d) => isDateInRange(d.date));

  // 3. Pending Approvals Calculations (payments, POs, users & sites)
  const pendingPayments = allPayments.filter((p) => p.status === 'Pending' || p.status === 'Approved');
  const pendingPOs = allPOs.filter((p) => p.status === 'Pending Approval');
  const pendingUsers = dbStore.getPendingUsersForRole('director');
  const totalPendingApprovals =
    pendingPayments.length + pendingSites.length + pendingPOs.length + pendingUsers.length;

  // 4. Executive KPIs (Period Responsive)
  const totalCommittedPOValue = useMemo(
    () => posInPeriod.reduce((sum, p) => sum + p.grand_total, 0),
    [posInPeriod]
  );

  const totalDeliveredValue = useMemo(
    () => posInPeriod.reduce((sum, p) => sum + deliveredValueOfPO(p, allGrns), 0),
    [posInPeriod, allGrns]
  );

  const totalPaidAmount = useMemo(() => {
    return paymentsInPeriod.reduce((sum, p) => sum + paidAmountOf(p), 0);
  }, [paymentsInPeriod]);

  const totalOutstandingPayables = useMemo(() => {
    return allPayments.reduce((sum, p) => sum + outstandingAmountOf(p), 0);
  }, [allPayments]);

  const activePOCount = useMemo(
    () => allPOs.filter((p) => p.status === 'Issued' || p.status === 'Partially Received').length,
    [allPOs]
  );

  const deliveryRatePct =
    totalCommittedPOValue > 0
      ? Math.min(100, Math.round((totalDeliveredValue / totalCommittedPOValue) * 100))
      : 0;

  const settlementRatePct =
    totalDeliveredValue > 0
      ? Math.min(100, Math.round((totalPaidAmount / totalDeliveredValue) * 100))
      : 0;

  // 5. PO Outstanding Metrics
  const poOutstandingLines = useMemo(() => {
    let pendingLotsCount = 0;
    allPOs.forEach((po) => {
      if (po.status === 'Received' || po.status === 'Cancelled') return;
      const poChallans = allChallans.filter((c) => c.po_id === po.id);
      po.items.forEach((item) => {
        let sent = 0;
        poChallans.forEach((c) => {
          c.lines.forEach((l) => {
            if (l.item_name.toLowerCase().includes(item.item_name.toLowerCase())) {
              sent += l.qty_sent_site;
            }
          });
        });
        if (item.quantity - sent > 0) {
          pendingLotsCount++;
        }
      });
    });
    return pendingLotsCount;
  }, [allPOs, allChallans]);

  // Chart Palette
  const chartColors = isDark ? CHART_PALETTE_DARK : CHART_PALETTE_LIGHT;

  // ==========================================
  // TAB 1 DATA: SITE WISE CALCULATIONS
  // ==========================================
  // Standard required sites: ODI, RJN, CG3, Kodwa, Narayanpur
  const standardSites = useMemo(() => {
    return approvedSites;
  }, [approvedSites]);

  const siteMetricsMap = useMemo(() => {
    const map: Record<
      string,
      {
        poCount: number;
        spend: number;
        challanCount: number;
        budget: number;
        budgetPct: number;
      }
    > = {};

    standardSites.forEach((site) => {
      const sitePOs = posInPeriod.filter((p) => p.site_id === site.id);
      const siteChallans = challansInPeriod.filter((c) => c.site_to_id === site.id);
      const spend = sitePOs.reduce((sum, p) => sum + p.grand_total, 0);
      const budget = site.allocated_budget || 200000000;
      const budgetPct = Math.round((spend / budget) * 100);
      map[site.id] = {
        poCount: sitePOs.length,
        spend,
        challanCount: siteChallans.length,
        budget,
        budgetPct,
      };
    });

    return map;
  }, [standardSites, posInPeriod, challansInPeriod]);

  const nearOrOverBudgetCount = useMemo(
    () => standardSites.filter((s) => (siteMetricsMap[s.id]?.budgetPct || 0) >= 85).length,
    [standardSites, siteMetricsMap]
  );

  const filteredSites = useMemo(() => {
    let list = standardSites;

    if (siteSearchQuery.trim()) {
      const q = siteSearchQuery.toLowerCase();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.code.toLowerCase().includes(q) ||
          s.state.toLowerCase().includes(q) ||
          (s.incharge_name && s.incharge_name.toLowerCase().includes(q))
      );
    }

    if (siteBudgetFilter === 'near_over') {
      list = list.filter((s) => (siteMetricsMap[s.id]?.budgetPct || 0) >= 85);
    } else if (siteBudgetFilter === 'active') {
      list = list.filter((s) => (siteMetricsMap[s.id]?.poCount || 0) > 0);
    }

    return [...list].sort((a, b) => {
      const ma = siteMetricsMap[a.id] || { spend: 0, budgetPct: 0 };
      const mb = siteMetricsMap[b.id] || { spend: 0, budgetPct: 0 };
      if (siteSort === 'budget_pct_desc') return mb.budgetPct - ma.budgetPct;
      if (siteSort === 'alpha') return a.name.localeCompare(b.name);
      return mb.spend - ma.spend;
    });
  }, [standardSites, siteSearchQuery, siteBudgetFilter, siteSort, siteMetricsMap]);

  // Drilldown Site Data
  const drilldownSite = useMemo(
    () => (selectedSiteDrilldown ? allSites.find((s) => s.id === selectedSiteDrilldown) : null),
    [selectedSiteDrilldown, allSites]
  );

  const siteItemBreakdown = useMemo(() => {
    if (!selectedSiteDrilldown) return [];
    const sitePOs = posInPeriod.filter((p) => p.site_id === selectedSiteDrilldown);
    const siteChallans = challansInPeriod.filter((c) => c.site_to_id === selectedSiteDrilldown);

    // Group items by category and name
    const itemMap: Record<
      string,
      {
        name: string;
        category: string;
        unit: string;
        quantity: number;
        amount: number;
        rateAvg: number;
        pos: string[];
        challans: string[];
        lastDate: string;
      }
    > = {};

    sitePOs.forEach((po) => {
      po.items.forEach((item) => {
        const cat = item.category || 'Miscellaneous';
        const key = `${cat}___${item.item_name}`;
        if (!itemMap[key]) {
          itemMap[key] = {
            name: item.item_name,
            category: cat,
            unit: item.unit || 'MT',
            quantity: 0,
            amount: 0,
            rateAvg: item.rate,
            pos: [],
            challans: [],
            lastDate: po.created_at,
          };
        }
        itemMap[key].quantity += item.quantity;
        itemMap[key].amount += item.amount;
        if (!itemMap[key].pos.includes(po.po_number)) {
          itemMap[key].pos.push(po.po_number);
        }
        if (new Date(po.created_at) > new Date(itemMap[key].lastDate)) {
          itemMap[key].lastDate = po.created_at;
        }
      });
    });

    siteChallans.forEach((c) => {
      c.lines.forEach((line) => {
        const matchKey = Object.keys(itemMap).find((k) =>
          k.toLowerCase().includes(line.item_name.toLowerCase())
        );
        if (matchKey && !itemMap[matchKey].challans.includes(c.challan_number)) {
          itemMap[matchKey].challans.push(c.challan_number);
        }
      });
    });

    return Object.values(itemMap);
  }, [selectedSiteDrilldown, posInPeriod, challansInPeriod]);

  const filteredSiteItems = useMemo(() => {
    return siteItemBreakdown.filter((item) => {
      if (siteItemCategoryFilter !== 'all' && item.category !== siteItemCategoryFilter) return false;
      if (
        siteItemSearch.trim() &&
        !item.name.toLowerCase().includes(siteItemSearch.toLowerCase()) &&
        !item.category.toLowerCase().includes(siteItemSearch.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [siteItemBreakdown, siteItemCategoryFilter, siteItemSearch]);

  // ==========================================
  // TAB 2 DATA: MATERIAL WISE CALCULATIONS
  // ==========================================
  const materialAggregates = useMemo(() => {
    // List of core categories: Diesel, Gitti, Steel, Bitumen, Sand, Miscellaneous, Cement
    const categories = ['Diesel', 'Gitti', 'Steel', 'Bitumen', 'Sand', 'Miscellaneous', 'Cement'];

    // Additional categories from Item master if any (spelling variants resolve to one category)
    allItems.forEach((itm) => {
      const resolved = itm.category ? resolveMaterialCategory({ category: itm.category, item_name: itm.name }) : '';
      if (resolved && !categories.includes(resolved)) {
        categories.push(resolved);
      }
    });

    return categories.map((cat) => {
      const config = CORE_MATERIAL_CONFIG[cat] || {
        label: cat,
        icon: Package,
        color: '#64748B',
        bg: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
        unit: 'Units',
      };

      // Calculate quantity and spend across all sites in period
      let totalQty = 0;
      let totalSpend = 0;
      const siteSplit: Record<string, { siteName: string; siteCode: string; qty: number; spend: number }> = {};

      posInPeriod.forEach((po) => {
        po.items.forEach((item) => {
          // Each PO line belongs to exactly one category so totals never double count.
          const isMatch = resolveMaterialCategory(item).toLowerCase() === cat.toLowerCase();

          if (isMatch) {
            totalQty += item.quantity;
            totalSpend += item.amount;

            const sId = po.site_id;

            if (!siteSplit[sId]) {
              const { siteName, siteCode } = labelSite(sId, allSites, po.site_name);
              siteSplit[sId] = { siteName, siteCode, qty: 0, spend: 0 };
            }
            siteSplit[sId].qty += item.quantity;
            siteSplit[sId].spend += item.amount;
          }
        });
      });

      // Also incorporate direct diesel consumption logs if category is Diesel
      if (cat === 'Diesel') {
        // No diesel POs in the period: report consumption from the logs, split by the site that burned it.
        if (totalQty === 0) {
          dieselSiteSplit(dieselInPeriod, allSites).forEach(({ siteId, ...entry }) => {
            siteSplit[siteId] = entry;
            totalQty += entry.qty;
            totalSpend += entry.spend;
          });
        }
      }

      return {
        category: cat,
        label: config.label,
        icon: config.icon,
        color: config.color,
        bg: config.bg,
        unit: config.unit,
        responsiblePerson: config.responsiblePerson || 'Purchaser',
        totalQty,
        totalSpend,
        sitesCount: Object.keys(siteSplit).length,
        siteSplit: Object.entries(siteSplit).map(([siteId, data]) => ({
          siteId,
          ...data,
          sharePct: totalSpend > 0 ? Math.round((data.spend / totalSpend) * 100) : 0,
        })),
      };
    });
  }, [allItems, posInPeriod, dieselInPeriod, allSites]);

  const filteredMaterialAggregates = useMemo(() => {
    if (!materialSearchQuery.trim()) return materialAggregates;
    const q = materialSearchQuery.toLowerCase();
    return materialAggregates.filter(
      (m) =>
        m.category.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        (m.responsiblePerson && m.responsiblePerson.toLowerCase().includes(q))
    );
  }, [materialAggregates, materialSearchQuery]);

  // Selected Material Drilldown Data
  const drilldownMaterialData = useMemo(() => {
    if (!selectedMaterialDrilldown) return null;
    return materialAggregates.find((m) => m.category === selectedMaterialDrilldown) || null;
  }, [selectedMaterialDrilldown, materialAggregates]);

  return (
    <div className="space-y-6 pb-12 font-sans">
      {/* ======================================================== */}
      {/* 1. TOP HEADER: "PURCHASE" WITH GLOBAL PERIOD FILTER       */}
      {/* ======================================================== */}
      <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-600/10 border border-teal-600/20 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                  Purchase Overview
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
                  {company.company_name} Executive Desk
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Multi-site procurement analytics, material breakdown &amp; creditor reconciliation
              </p>
            </div>
          </div>

          {/* Active Period Pill */}
          <div className="flex items-center gap-2 self-start sm:self-center">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] text-xs font-medium text-slate-700 dark:text-slate-300">
              <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              <span>Period: <strong className="font-semibold text-slate-900 dark:text-slate-100">{presetLabel}</strong></span>
              <span className="text-[10px] text-slate-400 font-mono hidden md:inline ml-1 tabular-nums">
                {range.from} – {range.to}
              </span>
            </div>
          </div>
        </div>

        {/* Executive KPI Summary Cards (Interactive Drill-Through) */}
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-5">
          <button
            type="button"
            onClick={() => onNavigateTab('pos')}
            className="text-left p-3.5 sm:p-4 rounded-xl bg-slate-50/80 dark:bg-[#162744]/60 border border-slate-200 dark:border-[#22365A] border-t-2 border-t-blue-500/80 transition-all hover:border-blue-500/50 hover:shadow-sm cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
              <span>Total Committed (POs)</span>
              <FileSpreadsheet className="w-4 h-4 text-blue-500 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1.5 tabular-nums tracking-tight">
              {formatINR(totalCommittedPOValue, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex items-center justify-between gap-1">
              <span>{posInPeriod.length} POs in period</span>
              <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                {standardSites.length} Sites
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('grn')}
            className="text-left p-3.5 sm:p-4 rounded-xl bg-slate-50/80 dark:bg-[#162744]/60 border border-slate-200 dark:border-[#22365A] border-t-2 border-t-emerald-500/80 transition-all hover:border-emerald-500/50 hover:shadow-sm cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
              <span>Material Received</span>
              <Package className="w-4 h-4 text-emerald-500 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-xl sm:text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1.5 tabular-nums tracking-tight">
              {formatINR(totalDeliveredValue, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex items-center justify-between gap-1">
              <span>{challansInPeriod.length} verified deliveries</span>
              <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                {deliveryRatePct}% fulfilled
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('payments')}
            className="text-left p-3.5 sm:p-4 rounded-xl bg-slate-50/80 dark:bg-[#162744]/60 border border-slate-200 dark:border-[#22365A] border-t-2 border-t-teal-500/80 transition-all hover:border-teal-500/50 hover:shadow-sm cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
              <span>Payments Settled</span>
              <CreditCard className="w-4 h-4 text-teal-500 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1.5 tabular-nums tracking-tight">
              {formatINR(totalPaidAmount, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums flex items-center justify-between gap-1">
              <span>{paymentsInPeriod.filter((p) => p.status === 'Paid').length} paid txns</span>
              <span className="text-[10px] font-bold text-teal-600 dark:text-teal-400">
                {settlementRatePct}% settled
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('creditors')}
            className="text-left p-3.5 sm:p-4 rounded-xl bg-slate-50/80 dark:bg-[#162744]/60 border border-slate-200 dark:border-[#22365A] border-t-2 border-t-amber-500/80 transition-all hover:border-amber-500/50 hover:shadow-sm cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium">
              <span>O/S Creditors (Payable)</span>
              <Clock className="w-4 h-4 text-amber-500 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-xl sm:text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1.5 tabular-nums tracking-tight">
              {formatINR(totalOutstandingPayables, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center justify-between gap-1">
              <span>3-Way Match payables</span>
              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                View Ledger →
              </span>
            </div>
          </button>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 2. EXECUTIVE OPERATIONAL ALERTS (COMPACT & UNCLUTTERED)  */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Pending Approvals Strip */}
        <div className="bg-white dark:bg-[#0F1D33] border border-amber-500/25 dark:border-amber-500/20 rounded-2xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Pending Approvals
                </span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-amber-500 text-slate-950">
                  {totalPendingApprovals}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {pendingPayments.length} Payables • {pendingPOs.length} POs • {pendingUsers.length} Users
                {pendingSites.length > 0 ? ` • ${pendingSites.length} Sites` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {pendingUsers.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('users')}
                className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-all cursor-pointer"
              >
                Users ({pendingUsers.length})
              </button>
            )}
            {pendingPOs.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('pos')}
                className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all cursor-pointer"
              >
                POs ({pendingPOs.length})
              </button>
            )}
            {pendingPayments.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigateTab('payments')}
                className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-all cursor-pointer"
              >
                Payables ({pendingPayments.length})
              </button>
            )}
            {pendingSites.length > 0 && (
              <button
                type="button"
                onClick={onOpenAddSite}
                className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold transition-all cursor-pointer"
              >
                Sites ({pendingSites.length})
              </button>
            )}
            {totalPendingApprovals > 0 && (
              <button
                type="button"
                onClick={() => setShowApprovalsDrawer((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#162744] dark:hover:bg-[#22365A] text-slate-900 dark:text-slate-100 text-xs font-bold transition-all cursor-pointer"
              >
                {showApprovalsDrawer ? 'Hide' : 'Review'}
              </button>
            )}
          </div>
        </div>

        {/* PO Outstanding Deliveries Summary */}
        <div className="bg-white dark:bg-[#0F1D33] border border-teal-500/25 dark:border-teal-500/20 rounded-2xl p-3.5 shadow-sm flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Delivery Tracking
                </span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-teal-600 text-white">
                  {activePOCount} Open POs
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {poOutstandingLines} lines pending challan delivery
              </p>
            </div>
          </div>

          <button
            onClick={() => setShowPOOutstandingView(!showPOOutstandingView)}
            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#162744] dark:hover:bg-[#22365A] text-slate-900 dark:text-slate-100 text-xs font-bold transition-all flex items-center gap-1"
          >
            <span>{showPOOutstandingView ? 'Hide' : 'Track'}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Pending Approvals Drawer */}
      {showApprovalsDrawer && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
        >
          <PendingApprovalsWidget
            onOpenRequirement={_onOpenRequirementPopup}
            onOpenPayment={_onOpenPaymentPopup}
            onOpenAddSite={onOpenAddSite}
          />
        </motion.div>
      )}

      {/* PO Outstanding View Expansion Drawer */}
      {showPOOutstandingView && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="bg-white dark:bg-[#0F1D33] border border-teal-500/40 rounded-3xl p-5 shadow-xl space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#22365A] pb-3">
            <div className="flex items-center gap-2">
              <Truck className="w-5 h-5 text-teal-600 dark:text-teal-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                PO Outstanding Deliveries Desk
              </h3>
            </div>
            <button
              type="button"
              aria-label="Close PO Outstanding Deliveries Desk"
              onClick={() => setShowPOOutstandingView(false)}
              className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 font-bold"
            >
              Close ✕
            </button>
          </div>
          <POOutstandingView
            onSelectPO={(_poId) => {
              onNavigateTab('pos');
            }}
          />
        </motion.div>
      )}

      {/* ======================================================== */}
      {/* 3. THREE PRIMARY TABS NAVIGATION                          */}
      {/* ======================================================== */}
      <div
        role="tablist"
        aria-label="Executive dashboard sections"
        className="flex items-center gap-2 border-b border-slate-200 dark:border-[#22365A] pb-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sites'}
          onClick={() => {
            setActiveTab('sites');
            setSelectedSiteDrilldown(null);
          }}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200 relative ${
            activeTab === 'sites'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>{t('tab_site_wise')}</span>
          {activeTab === 'sites' && (
            <motion.div
              layoutId="dashboardTabIndicator"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-teal-600 dark:bg-teal-400"
            />
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'materials'}
          onClick={() => {
            setActiveTab('materials');
            setSelectedMaterialDrilldown(null);
          }}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200 relative ${
            activeTab === 'materials'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>{t('tab_material_wise')}</span>
          {activeTab === 'materials' && (
            <motion.div
              layoutId="dashboardTabIndicator"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-teal-600 dark:bg-teal-400"
            />
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'creditors'}
          onClick={() => setActiveTab('creditors')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200 relative ${
            activeTab === 'creditors'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>{t('tab_creditors_wise')}</span>
          {activeTab === 'creditors' && (
            <motion.div
              layoutId="dashboardTabIndicator"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-teal-600 dark:bg-teal-400"
            />
          )}
        </button>
      </div>

      {/* ======================================================== */}
      {/* TAB 1: SITE WISE TILES & DRILL-DOWN                       */}
      {/* ======================================================== */}
      {activeTab === 'sites' && (
        <div className="space-y-6">
          {!selectedSiteDrilldown ? (
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                      {t('sites_overview_title')}
                    </h2>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
                      {filteredSites.length} of {standardSites.length} Sites
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Click any site tile to drill down into its complete item consumption & order breakdown
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-56">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Search sites (name, code, incharge)..."
                      value={siteSearchQuery}
                      onChange={(e) => setSiteSearchQuery(e.target.value)}
                      className="w-full h-9 pl-9 pr-8 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-teal-500"
                    />
                    {siteSearchQuery && (
                      <button
                        onClick={() => setSiteSearchQuery('')}
                        className="absolute right-2.5 top-2.5 text-xs text-slate-400 hover:text-slate-600"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  <select
                    aria-label="Sort sites"
                    value={siteSort}
                    onChange={(e) =>
                      setSiteSort(e.target.value as 'spend_desc' | 'budget_pct_desc' | 'alpha')
                    }
                    className="h-9 px-2.5 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:border-teal-500 cursor-pointer"
                  >
                    <option value="spend_desc">Sort: Highest Spend</option>
                    <option value="budget_pct_desc">Sort: Budget % Used</option>
                    <option value="alpha">Sort: Name (A–Z)</option>
                  </select>

                  <ViewModeToggle value={siteViewMode} onChange={setSiteViewMode} />

                  <button
                    onClick={onOpenAddSite}
                    className="h-9 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-all shrink-0 flex items-center gap-1 shadow-sm cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Site</span>
                  </button>
                </div>
              </div>

              {/* Budget & Activity Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5 mb-4">
                {(
                  [
                    { key: 'all', label: `All Sites (${standardSites.length})` },
                    { key: 'active', label: 'Active POs in Period' },
                    {
                      key: 'near_over',
                      label: `Near / Over Budget (${nearOrOverBudgetCount})`,
                    },
                  ] as const
                ).map((pill) => {
                  const active = siteBudgetFilter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setSiteBudgetFilter(pill.key)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        active
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] text-slate-600 dark:text-slate-300 hover:border-teal-500/50'
                      }`}
                    >
                      {pill.key === 'near_over' && nearOrOverBudgetCount > 0 && (
                        <AlertTriangle className="w-3 h-3 text-amber-400" />
                      )}
                      <span>{pill.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Site List View (Mobile compact list + Desktop table) or Tiles Grid */}
              {siteViewMode === 'table' && filteredSites.length > 0 ? (
                <>
                  {/* Mobile Compact List (< md) */}
                  <div className="md:hidden bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl divide-y divide-slate-100 dark:divide-[#22365A]/40 shadow-sm overflow-hidden">
                    {filteredSites.map((site) => {
                      const m = siteMetricsMap[site.id] || {
                        poCount: 0,
                        spend: 0,
                        challanCount: 0,
                        budget: 200000000,
                        budgetPct: 0,
                      };
                      const isOver = m.budgetPct >= 100;
                      const isNear = m.budgetPct >= 85 && m.budgetPct < 100;
                      return (
                        <button
                          key={site.id}
                          type="button"
                          onClick={() => setSelectedSiteDrilldown(site.id)}
                          className="w-full text-left p-3.5 hover:bg-slate-50/70 dark:hover:bg-[#162744]/40 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-teal-500/10 text-teal-600 dark:text-teal-400 font-mono text-[10px] font-bold shrink-0">
                                {site.code}
                              </span>
                              <span className="font-bold text-xs text-slate-900 dark:text-slate-100 truncate">
                                {site.name}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-2">
                              <span>{m.poCount} POs</span>
                              <span>•</span>
                              <span>{m.challanCount} Deliv.</span>
                              <span>•</span>
                              <span
                                className={`font-bold ${
                                  isOver
                                    ? 'text-rose-500'
                                    : isNear
                                      ? 'text-amber-500'
                                      : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {m.budgetPct}% budget
                              </span>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-black text-xs text-slate-900 dark:text-white">
                              {formatINR(m.spend, true)}
                            </div>
                            <div className="text-[10px] font-bold text-teal-600 dark:text-teal-400 mt-0.5">
                              View →
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Desktop/Tablet Table (md+) */}
                  <div className="hidden md:block bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl overflow-hidden shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          <th className="p-3.5">Site</th>
                          <th className="p-3.5">Incharge</th>
                          <th className="p-3.5">POs</th>
                          <th className="p-3.5">Deliveries</th>
                          <th className="p-3.5">Period Spend</th>
                          <th className="p-3.5">Budget Used</th>
                          <th className="p-3.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
                        {filteredSites.map((site) => {
                          const m = siteMetricsMap[site.id] || {
                            poCount: 0,
                            spend: 0,
                            challanCount: 0,
                            budget: 200000000,
                            budgetPct: 0,
                          };
                          const isOver = m.budgetPct >= 100;
                          const isNear = m.budgetPct >= 85 && m.budgetPct < 100;
                          return (
                            <tr
                              key={site.id}
                              onClick={() => setSelectedSiteDrilldown(site.id)}
                              className="hover:bg-slate-50/70 dark:hover:bg-[#162744]/40 transition-colors cursor-pointer"
                            >
                              <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                                <span className="inline-block px-2 py-0.5 rounded bg-teal-500/10 text-teal-600 dark:text-teal-400 font-mono text-[10px] mr-2">
                                  {site.code}
                                </span>
                                {site.name}
                              </td>
                              <td className="p-3.5 text-slate-600 dark:text-slate-300">
                                {site.incharge_name || '—'}
                              </td>
                              <td className="p-3.5 font-mono font-bold">{m.poCount}</td>
                              <td className="p-3.5 font-mono">{m.challanCount}</td>
                              <td className="p-3.5 font-black text-slate-900 dark:text-white">
                                {formatINR(m.spend, true)}
                              </td>
                              <td className="p-3.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    isOver
                                      ? 'status-chip-rejected'
                                      : isNear
                                        ? 'status-chip-pending'
                                        : 'status-chip-approved'
                                  }`}
                                >
                                  {m.budgetPct}% of {formatINR(m.budget, true)}
                                </span>
                              </td>
                              <td className="p-3.5 text-right">
                                <span className="text-teal-600 dark:text-teal-400 font-bold">
                                  Drill Down →
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
                </>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredSites.length === 0 ? (
                  <div className="col-span-full p-8 text-center bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl space-y-2">
                    <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      No project sites match the current filter
                    </p>
                    <button
                      onClick={() => {
                        setSiteSearchQuery('');
                        setSiteBudgetFilter('all');
                      }}
                      className="text-xs font-bold text-teal-600 hover:underline"
                    >
                      Reset site filters
                    </button>
                  </div>
                ) : (
                  filteredSites.map((site) => {
                  const m = siteMetricsMap[site.id] || {
                    poCount: 0,
                    spend: 0,
                    challanCount: 0,
                    budget: 200000000,
                    budgetPct: 0,
                  };
                  const sitePOsCount = m.poCount;
                  const siteChallansCount = m.challanCount;
                  const siteSpend = m.spend;
                  const budget = m.budget;
                  const pct = Math.min(100, m.budgetPct);

                  return (
                    <div
                      key={site.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open ${site.name} (${site.code}) item breakdown`}
                      onClick={() => setSelectedSiteDrilldown(site.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedSiteDrilldown(site.id);
                        }
                      }}
                      className="cursor-pointer group bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] hover:border-teal-500 dark:hover:border-teal-400 rounded-2xl p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="min-w-10 h-10 px-2.5 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 font-bold text-[11px] whitespace-nowrap flex items-center justify-center shrink-0 border border-teal-500/20">
                              {site.code}
                            </span>
                            <div className="min-w-0">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                                {site.name}
                              </h3>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                                {site.state}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                                Incharge: {site.incharge_name} {site.incharge_phone ? `(${site.incharge_phone})` : ''}
                              </span>
                            </div>
                          </div>
                          {site.remarks?.includes('OFF') || site.active === false ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                              Standby (OFF)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              Active
                            </span>
                          )}
                        </div>

                        {/* Spend Progress */}
                        <div className="space-y-1.5 pt-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-500 dark:text-slate-400">In-Period Spend</span>
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {formatINR(siteSpend, true)}
                            </span>
                          </div>
                          <div className="w-full bg-slate-100 dark:bg-[#162744] h-2 rounded-full overflow-hidden">
                            <div
                              className="bg-teal-600 dark:bg-teal-400 h-full rounded-full transition-all duration-500"
                              style={{ width: `${Math.max(8, pct)}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                            <span>Allocated: {formatINR(budget, true)}</span>
                            <span>{pct}% Utilized</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-4 mt-3 border-t border-slate-100 dark:border-[#22365A]/60 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">
                          {sitePOsCount} POs • {siteChallansCount} Challans
                        </span>
                        <div className="flex items-center gap-1 font-bold text-teal-600 dark:text-teal-400 group-hover:translate-x-1 transition-transform">
                          <span>Item Breakdown</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </div>
                      </div>
                    </div>
                  );
                }))}

                {/* "+ Add Site" Action Tile */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Register Construction Site"
                  onClick={onOpenAddSite}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenAddSite();
                    }
                  }}
                  className="cursor-pointer border-2 border-dashed border-teal-500/40 hover:border-teal-500 bg-teal-500/5 hover:bg-teal-500/10 rounded-2xl p-6 flex flex-col items-center justify-center text-center transition-all min-h-[190px]"
                >
                  <div className="w-11 h-11 rounded-xl bg-teal-600 text-white flex items-center justify-center shadow-md shadow-teal-600/20 mb-3">
                    <Plus className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Register Construction Site
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-[200px]">
                    Add a new project site or corridor for approval
                  </p>
                </div>
              </div>
              )}
            </div>
          ) : (
            /* Site Item Breakdown Drill-Down View */
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-5"
            >
              {/* Back to All Sites Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] p-4 sm:p-5 rounded-3xl">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setSelectedSiteDrilldown(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#162744] dark:hover:bg-[#22365A] text-slate-800 dark:text-slate-200 transition-all"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-lg text-xs font-black bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                        {drilldownSite?.code}
                      </span>
                      <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                        {drilldownSite?.name} — Item Breakdown
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {drilldownSite?.address} • Incharge: {drilldownSite?.incharge_name} (
                      {drilldownSite?.incharge_phone})
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <select
                    aria-label="Select site"
                    value={selectedSiteDrilldown}
                    onChange={(e) => setSelectedSiteDrilldown(e.target.value)}
                    className="w-full sm:w-auto max-w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] text-xs font-bold text-slate-800 dark:text-slate-200"
                  >
                    {standardSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} - {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                  <input
                    type="text"
                    value={siteItemSearch}
                    onChange={(e) => setSiteItemSearch(e.target.value)}
                    placeholder="Search material or spec..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <span className="text-xs text-slate-500 font-semibold whitespace-nowrap">
                    Material Filter:
                  </span>
                  <select
                    value={siteItemCategoryFilter}
                    onChange={(e) => setSiteItemCategoryFilter(e.target.value)}
                    className="w-full sm:w-auto px-3 py-2 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] text-xs font-bold text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All Material Categories</option>
                    <option value="Steel">Steel (TMT)</option>
                    <option value="Cement">Cement (OPC/PPC)</option>
                    <option value="Diesel">Diesel (Fuel)</option>
                    <option value="Gitti">Gitti / Aggregate</option>
                    <option value="Bitumen">Bitumen (VG-30)</option>
                    <option value="Sand">Sand</option>
                    <option value="Miscellaneous">Miscellaneous</option>
                  </select>

                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        `site-breakdown-${drilldownSite?.code || 'site'}`,
                        ['Item', 'Category', 'Quantity', 'Unit', 'Avg Rate', 'Total Spend', 'POs', 'Challans', 'Last Delivery'],
                        filteredSiteItems.map((i) => [
                          i.name,
                          i.category,
                          i.quantity,
                          i.unit,
                          i.rateAvg,
                          i.amount,
                          i.pos.join('; '),
                          i.challans.join('; '),
                          formatDate(i.lastDate),
                        ])
                      )
                    }
                    className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                </div>
              </div>

              {/* Item Breakdown Table */}
              <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-slate-600 dark:text-slate-300">
                        <th className="p-3.5 font-bold">Item Description</th>
                        <th className="p-3.5 font-bold">Category</th>
                        <th className="p-3.5 font-bold">Qty Consumed</th>
                        <th className="p-3.5 font-bold">Avg Rate</th>
                        <th className="p-3.5 font-bold">Total Spend (₹)</th>
                        <th className="p-3.5 font-bold">Source Documents</th>
                        <th className="p-3.5 font-bold">Last Delivery</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
                      {filteredSiteItems.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-slate-500">
                            No materials recorded for this site within the selected period ({presetLabel}).
                          </td>
                        </tr>
                      ) : (
                        filteredSiteItems.map((item, idx) => (
                          <tr
                            key={idx}
                            className="hover:bg-slate-50/50 dark:hover:bg-[#162744]/40 transition-colors"
                          >
                            <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                              {item.name}
                            </td>
                            <td className="p-3.5">
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                                {item.category}
                              </span>
                            </td>
                            <td className="p-3.5 font-bold text-slate-800 dark:text-slate-200">
                              {item.quantity.toLocaleString()} {item.unit}
                            </td>
                            <td className="p-3.5 font-mono text-slate-600 dark:text-slate-400">
                              {formatINR(item.rateAvg)}
                            </td>
                            <td className="p-3.5 font-black text-slate-900 dark:text-slate-100">
                              {formatINR(item.amount)}
                            </td>
                            <td className="p-3.5">
                              <div className="flex flex-wrap gap-1">
                                {item.pos.slice(0, 2).map((po, pIdx) => (
                                  <span
                                    key={pIdx}
                                    className="px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 text-[10px] font-mono font-bold"
                                  >
                                    {po}
                                  </span>
                                ))}
                                {item.challans.slice(0, 2).map((ch, cIdx) => (
                                  <span
                                    key={cIdx}
                                    className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-400 text-[10px] font-mono font-bold"
                                  >
                                    {ch}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="p-3.5 text-slate-500 dark:text-slate-400">
                              {formatDate(item.lastDate)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 2: MATERIAL WISE TILES & DRILL-DOWN                   */}
      {/* ======================================================== */}
      {activeTab === 'materials' && (
        <div className="space-y-6">
          {!selectedMaterialDrilldown ? (
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                      Materials & Commodity Intelligence
                    </h2>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
                      {filteredMaterialAggregates.length} of {materialAggregates.length} Categories
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Overall consumption across sites for Diesel, Gitti, Steel, Bitumen, Sand & Item Master
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Search materials (Steel, Cement, Lead)..."
                      value={materialSearchQuery}
                      onChange={(e) => setMaterialSearchQuery(e.target.value)}
                      className="w-full h-9 pl-9 pr-8 rounded-xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-teal-500"
                    />
                    {materialSearchQuery && (
                      <button
                        onClick={() => setMaterialSearchQuery('')}
                        className="absolute right-2.5 top-2.5 text-xs text-slate-400 hover:text-slate-600"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  <ViewModeToggle value={materialViewMode} onChange={setMaterialViewMode} />
                </div>
              </div>

              {/* Material List View (Mobile compact list + Desktop table) or Tiles Grid */}
              {materialViewMode === 'table' && filteredMaterialAggregates.length > 0 ? (
                <>
                  {/* Mobile Compact List (< md) */}
                  <div className="md:hidden bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl divide-y divide-slate-100 dark:divide-[#22365A]/40 shadow-sm overflow-hidden">
                    {filteredMaterialAggregates.map((mat) => {
                      const Icon = mat.icon;
                      return (
                        <button
                          key={mat.category}
                          type="button"
                          onClick={() => setSelectedMaterialDrilldown(mat.category)}
                          className="w-full text-left p-3.5 hover:bg-slate-50/70 dark:hover:bg-[#162744]/40 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${mat.bg}`}
                            >
                              <Icon className="w-4 h-4 stroke-[2.5]" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-xs text-slate-900 dark:text-slate-100 truncate">
                                {mat.category}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                                <span>
                                  {mat.totalQty.toLocaleString()} {mat.unit}
                                </span>
                                <span>•</span>
                                <span>{mat.sitesCount} Sites</span>
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-black text-xs text-slate-900 dark:text-white">
                              {formatINR(mat.totalSpend, true)}
                            </div>
                            <div className="text-[10px] font-bold text-teal-600 dark:text-teal-400 mt-0.5">
                              View →
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Desktop/Tablet Table (md+) */}
                  <div className="hidden md:block bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl overflow-hidden shadow-sm">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            <th className="p-3.5">Material</th>
                            <th className="p-3.5">Lead</th>
                            <th className="p-3.5">Total Quantity</th>
                            <th className="p-3.5">Period Spend</th>
                            <th className="p-3.5">Site Split</th>
                            <th className="p-3.5 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
                          {filteredMaterialAggregates.map((mat) => {
                            const Icon = mat.icon;
                            return (
                              <tr
                                key={mat.category}
                                tabIndex={0}
                                aria-label={`Open ${mat.category} site split breakdown`}
                                onClick={() => setSelectedMaterialDrilldown(mat.category)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setSelectedMaterialDrilldown(mat.category);
                                  }
                                }}
                                className="hover:bg-slate-50/70 dark:hover:bg-[#162744]/40 transition-colors cursor-pointer"
                              >
                                <td className="p-3.5">
                                  <div className="flex items-center gap-2.5">
                                    <div
                                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${mat.bg}`}
                                    >
                                      <Icon className="w-4 h-4 stroke-[2.5]" />
                                    </div>
                                    <div>
                                      <div className="font-bold text-slate-900 dark:text-slate-100">
                                        {mat.category}
                                      </div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                        {mat.label}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="p-3.5 text-slate-600 dark:text-slate-300">
                                  {mat.responsiblePerson || '—'}
                                </td>
                                <td className="p-3.5 font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {mat.totalQty.toLocaleString()} {mat.unit}
                                </td>
                                <td className="p-3.5 font-black text-slate-900 dark:text-white">
                                  {formatINR(mat.totalSpend, true)}
                                </td>
                                <td className="p-3.5">
                                  {mat.siteSplit.length > 0 ? (
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {mat.siteSplit.slice(0, 3).map((s) => (
                                        <span
                                          key={s.siteId}
                                          className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#162744] text-[10px] font-semibold text-slate-700 dark:text-slate-300"
                                        >
                                          {s.siteCode}: {s.sharePct}%
                                        </span>
                                      ))}
                                      {mat.siteSplit.length > 3 && (
                                        <span className="text-[10px] text-slate-400 font-bold">
                                          +{mat.siteSplit.length - 3} more
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="p-3.5 text-right">
                                  <span className="text-teal-600 dark:text-teal-400 font-bold">
                                    Split Breakdown →
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredMaterialAggregates.length === 0 ? (
                  <div className="col-span-full p-8 text-center bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl space-y-2">
                    <Package className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      No materials match &quot;{materialSearchQuery}&quot;
                    </p>
                    <button
                      onClick={() => setMaterialSearchQuery('')}
                      className="text-xs font-bold text-teal-600 hover:underline"
                    >
                      Clear search filter
                    </button>
                  </div>
                ) : (
                  filteredMaterialAggregates.map((mat) => {
                  const Icon = mat.icon;
                  return (
                    <div
                      key={mat.category}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open ${mat.category} site split breakdown`}
                      onClick={() => setSelectedMaterialDrilldown(mat.category)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedMaterialDrilldown(mat.category);
                        }
                      }}
                      className="cursor-pointer group bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] hover:border-teal-500 dark:hover:border-teal-400 rounded-2xl p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${mat.bg}`}
                            >
                              <Icon className="w-5 h-5 stroke-[2.5]" />
                            </div>
                            <div>
                              <h3 className="text-sm font-black text-slate-900 dark:text-slate-100 group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                                {mat.category}
                              </h3>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                                {mat.label}
                              </span>
                              <div className="flex items-center gap-1 mt-1">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
                                  <ShieldCheck className="w-3 h-3 text-teal-600 dark:text-teal-400" />
                                  Lead: {mat.responsiblePerson}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Overall Qty & Spend */}
                        <div className="pt-2 border-t border-slate-100 dark:border-[#22365A]/50 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-slate-500 dark:text-slate-400">Total Quantity</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                              {mat.totalQty.toLocaleString()} {mat.unit}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-slate-500 dark:text-slate-400">Period Spend</span>
                            <span className="text-sm font-black text-teal-600 dark:text-teal-400">
                              {formatINR(mat.totalSpend, true)}
                            </span>
                          </div>
                        </div>

                        {/* Split by Site preview */}
                        {mat.siteSplit.length > 0 && (
                          <div className="space-y-1 pt-1">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                              Site Split Preview
                            </span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {mat.siteSplit.slice(0, 3).map((s, sIdx) => (
                                <span
                                  key={sIdx}
                                  className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#162744] text-[10px] font-semibold text-slate-700 dark:text-slate-300"
                                >
                                  {s.siteCode}: {s.sharePct}%
                                </span>
                              ))}
                              {mat.siteSplit.length > 3 && (
                                <span className="text-[10px] text-slate-400 font-bold">
                                  +{mat.siteSplit.length - 3} more
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-4 mt-3 border-t border-slate-100 dark:border-[#22365A]/60 text-xs">
                        <span className="text-slate-500 dark:text-slate-400">
                          {mat.sitesCount} Sites consuming
                        </span>
                        <div className="flex items-center gap-1 font-bold text-teal-600 dark:text-teal-400 group-hover:translate-x-1 transition-transform">
                          <span>Split Breakdown</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </div>
                      </div>
                    </div>
                  );
                }))}
              </div>
              )}
            </div>
          ) : (
            /* Material Drill-down View */
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-5"
            >
              {/* Back to All Materials Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] p-4 sm:p-5 rounded-2xl">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label="Back to all materials"
                    onClick={() => setSelectedMaterialDrilldown(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#162744] dark:hover:bg-[#22365A] text-slate-800 dark:text-slate-200 transition-all"
                  >
                    <ArrowLeft className="w-5 h-5" aria-hidden="true" />
                  </button>
                  <div>
                    <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                      {drilldownMaterialData?.category} — Site Split & Consumption
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {drilldownMaterialData?.label} • Lead: <span className="font-bold text-teal-600 dark:text-teal-400">{drilldownMaterialData?.responsiblePerson}</span> • Overall: {drilldownMaterialData?.totalQty.toLocaleString()}{' '}
                      {drilldownMaterialData?.unit} ({formatINR(drilldownMaterialData?.totalSpend || 0, true)})
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setSelectedMaterialDrilldown(null)}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#162744] text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  View All Materials
                </button>
              </div>

              {/* Site Split Table */}
              <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl overflow-hidden shadow-sm">
                <div className="p-4 border-b border-slate-200 dark:border-[#22365A] flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Split By Construction Site
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 font-mono">
                      {drilldownMaterialData?.siteSplit.length} Project Sites Active
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          `material-split-${drilldownMaterialData?.category || 'material'}`,
                          ['Site Code', 'Site Name', 'Quantity', 'Unit', 'Total Spend', 'Share %'],
                          (drilldownMaterialData?.siteSplit || []).map((s) => [
                            s.siteCode,
                            s.siteName,
                            s.qty,
                            drilldownMaterialData?.unit || '',
                            s.spend,
                            `${s.sharePct}%`,
                          ])
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export CSV</span>
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-slate-600 dark:text-slate-300">
                        <th className="p-3.5 font-bold">Site Code & Name</th>
                        <th className="p-3.5 font-bold">Quantity Consumed</th>
                        <th className="p-3.5 font-bold">Total Spend (₹)</th>
                        <th className="p-3.5 font-bold">Material Share %</th>
                        <th className="p-3.5 font-bold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
                      {drilldownMaterialData?.siteSplit.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-8 text-center text-slate-500">
                            No site split recorded for this material in the active period.
                          </td>
                        </tr>
                      ) : (
                        drilldownMaterialData?.siteSplit.map((split, idx) => (
                          <tr
                            key={idx}
                            className="hover:bg-slate-50/50 dark:hover:bg-[#162744]/40 transition-colors"
                          >
                            <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                              <span className="w-8 h-8 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 font-black text-xs flex items-center justify-center">
                                {split.siteCode}
                              </span>
                              <span>{split.siteName}</span>
                            </td>
                            <td className="p-3.5 font-bold text-slate-800 dark:text-slate-200">
                              {split.qty.toLocaleString()} {drilldownMaterialData?.unit}
                            </td>
                            <td className="p-3.5 font-black text-slate-900 dark:text-slate-100">
                              {formatINR(split.spend)}
                            </td>
                            <td className="p-3.5">
                              <div className="flex items-center gap-2">
                                <div className="w-24 bg-slate-100 dark:bg-[#162744] h-2 rounded-full overflow-hidden">
                                  <div
                                    className="bg-teal-600 dark:bg-teal-400 h-full rounded-full"
                                    style={{ width: `${split.sharePct}%` }}
                                  />
                                </div>
                                <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
                                  {split.sharePct}%
                                </span>
                              </div>
                            </td>
                            <td className="p-3.5">
                              <button
                                onClick={() => {
                                  setActiveTab('sites');
                                  setSelectedSiteDrilldown(split.siteId);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-600 dark:text-teal-400 font-bold text-[11px]"
                              >
                                View Site Details
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </motion.div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* TAB 3: O/S BALANCES (CREDITORS)                           */}
      {/* ======================================================== */}
      {activeTab === 'creditors' && (
        <OwnerCreditorsTab
          allPayments={allPayments}
          allVendors={allVendors}
          allPOs={allPOs}
          company={company}
          presetLabel={presetLabel}
          totalOutstandingPayables={totalOutstandingPayables}
          isDateInRange={isDateInRange}
          onNavigateTab={onNavigateTab}
        />
      )}

      {/* ======================================================== */}
      {/* 4. EXECUTIVE ANALYTICS & CHARTS SECTION                   */}
      {/* ======================================================== */}
      <OwnerAnalyticsCharts
        presetLabel={presetLabel}
        isDark={isDark}
        standardSites={standardSites}
        posInPeriod={posInPeriod}
        paymentsInPeriod={paymentsInPeriod}
        materialAggregates={materialAggregates}
        chartColors={chartColors}
        onSelectSite={(siteId) => {
          setActiveTab('sites');
          setSelectedSiteDrilldown(siteId);
        }}
      />
    </div>
  );
}
