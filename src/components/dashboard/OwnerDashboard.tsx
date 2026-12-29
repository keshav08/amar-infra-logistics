'use client';

import { MaterialPurchases } from './MaterialPurchases';
import { HeadOfficeStockCard } from './HeadOfficeStockCard';
import React, { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { SCREENS } from '@/lib/offline-screens';
import { motion } from 'framer-motion';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { useCompany } from '@/context/CompanyContext';
import { useTheme } from '@/context/ThemeContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, formatDate } from '@/lib/utils';
import { downloadCsv } from '@/lib/csv-export';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { sortAZ } from '@/lib/sort-az';
import { CHART_PALETTE_LIGHT, CHART_PALETTE_DARK } from '@/lib/theme-constants';
import { POOutstandingView } from '@/components/challan/POOutstandingView';
import { PurchaseOverviewHero } from './PurchaseOverviewHero';
import { SiteRequirement, PaymentRecord, SiteMaster } from '@/types';
import { ActiveTab } from '../layout/BottomNav';
import { CORE_MATERIAL_CONFIG } from './OwnerDashboardConstants';
import { ViewModeToggle, type ViewMode } from './ViewModeToggle';
import {
  deliveredValueOfPO,
  dieselSiteSplit,
  isChallanPO,
  isCommittedPO,
  labelSite,
  awaitsPaymentApproval,
  paidAmountOf,
  resolveMaterialCategory,
} from '@/lib/finance';
import { creditorsForOwner } from '@/lib/creditors-view';
import { posAwaitingInvoice } from '@/lib/invoice-queue';
import { isDieselLine } from '@/lib/diesel-po';
import { siteSpendLines, spendBySite } from '@/lib/site-spend';
import { stockRows, storeUseBySite } from '@/lib/dashboard-rows';
import { sumMoney } from '@/lib/amounts';
import { atStorePlaces } from '@/lib/store-places';
import { dateColumn, numberColumn, textColumn, useListSort } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';
import {
  Building2,
  Package,
  CreditCard,
  Truck,
  Plus,
  ArrowRight,
  ArrowLeft,
  Search,
  ShieldCheck,
  Download,
  AlertTriangle,
  ListChecks,
} from 'lucide-react';

const OwnerAnalyticsCharts = dynamic(
  SCREENS.OwnerAnalyticsCharts,
  { ssr: false }
);
const OwnerCreditorsTab = dynamic(
  SCREENS.OwnerCreditorsTab,
  { ssr: false }
);
const OwnerPurchasesTab = dynamic(
  SCREENS.OwnerPurchasesTab,
  { ssr: false }
);
import { PendingWorkChecklist } from './PendingWorkChecklist';
import { TodaySummaryCard } from './TodaySummaryCard';
import { MonthlyReportsTab } from './MonthlyReportsTab';
import { FileBarChart } from 'lucide-react';
import { stuckWork } from '@/lib/stuck-work';
import { isLow } from '@/lib/stock-view';
import type { HeadOfficeItem } from '@/lib/head-office-stock';

const lowStockCount = (items: readonly HeadOfficeItem[], levels: Record<string, number>) =>
  Object.keys(levels).length ? items.filter((i) => isLow(i, levels)).length : 0;
import { pendingWork } from '@/lib/pending-work';
import { challanDateOf, poDateOf } from '@/lib/step-dates';

const PendingApprovalsWidget = dynamic(
  SCREENS.PendingApprovalsWidget,
  { ssr: false }
);

interface OwnerDashboardProps {
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
  onOpenAddSite: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenRequirementPopup: (req: SiteRequirement) => void;
  onOpenPaymentPopup: (pay: PaymentRecord) => void;
  /** Opens a PO on the POs tab (for purchases raised without a requirement). */
  onNavigateToPO?: (poId: string) => void;
  /** Opens the Invoice tab with this PO chosen, to upload its invoice. */
  onOpenInvoiceFor?: (poId: string) => void;
  /** Opens the Payments tab on this payment. */
  onOpenPaymentRow?: (paymentId: string) => void;
}

/** Every issue from our stores to a site, whatever its day. */
const issuedFromStores = () =>
  stockRows({ stock: dbStore.getHeadOfficeStock(), sites: dbStore.getSites(false), stockRate: dbStore.stockRates() }, { from: '0000-01-01', to: '9999-12-31' }, 'out');

export function OwnerDashboard({
  selectedSiteId: _selectedSiteId,
  onSelectSite: _onSelectSite,
  onOpenAddSite,
  onNavigateTab,
  onOpenRequirementPopup: _onOpenRequirementPopup,
  onOpenPaymentPopup: _onOpenPaymentPopup,
  onNavigateToPO,
  onOpenInvoiceFor,
  onOpenPaymentRow,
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

  // Primary tabs: site-wise, material-wise, every purchase with its trail, and creditors
  const [activeTab, setActiveTab] = useState<'sites' | 'materials' | 'purchases' | 'creditors' | 'reports'>('sites');

  // Fast Search, Sorting & View Controls for Sites and Materials
  const [siteSearchQuery, setSiteSearchQuery] = useState<string>('');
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
  // What is bought for our own store is shown and added up at the store, not at Head Office (Karan, 28 Dec)
  const placed = atStorePlaces({
    pos: dbStore.getPOs(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    payments: dbStore.getPayments(),
    returns: dbStore.getPurchaseReturns(),
    advances: dbStore.getAdvancePayments(),
    creditNotes: dbStore.getCreditNotes(),
    sites: dbStore.getSites(false),
  });
  const allSites = placed.sites;
  const approvedSites = allSites.filter((s) => s.approval_status === 'Approved');
  const pendingSites = dbStore.getPendingSites();

  const allPOs = dbStore.getPOs();
  const allChallans = dbStore.getChallans();
  const allGrns = placed.grns;
  const allPayments = placed.payments;
  const allDieselLogs = dbStore.getDieselLogs();
  const allVendors = dbStore.getVendors();
  const allItems = dbStore.getItems();

  // 2. Period Filtered Collections
  const posInPeriod = placed.pos.filter((p) => isCommittedPO(p) && isDateInRange(poDateOf(p)));
  // Each step by its own date as entered, not the day it was logged (QA 1112, K2)
  const challansInPeriod = allChallans.filter((c) => isDateInRange(challanDateOf(c)));
  const paymentsInPeriod = allPayments.filter((p) => isDateInRange(p.payment_date || p.created_at));
  const dieselInPeriod = allDieselLogs.filter((d) => isDateInRange(d.date));
  // What each site spent: its POs less what Head Office kept off them. Stock issues move quantities only (client 11 Dec, item 2.1)
  const spendLines = siteSpendLines({ pos: posInPeriod, grns: allGrns, sites: allSites });
  const siteSpend = spendBySite(spendLines);
  // What our stores gave each site, at stock rates: shown beside its spend (Karan, 29 Dec), as the store's POs already hold the cost
  const storeUse = storeUseBySite(issuedFromStores().filter((r) => isDateInRange(r.day)));

  // 3. Pending Approvals Calculations (payments, POs, users & sites)
  // Waiting for the Director: payments whose invoice is in and still to approve (approved ones wait on the purchase team)
  const pendingPayments = allPayments.filter(awaitsPaymentApproval);
  const pendingPOs = allPOs.filter((p) => p.status === 'Pending Approval');
  const pendingAdvances = dbStore.getAdvancePayments().filter((a) => a.status === 'Requested');
  const pendingUsers = dbStore.getPendingUsersForRole('director');

  // 4. Executive KPIs (Period Responsive). Computed each render on purpose: dbStore edits
  // records in place, so memoising on its array references would show stale totals.
  const totalCommittedPOValue = posInPeriod.reduce((sum, p) => sum + p.grand_total, 0);
  const allReturns = dbStore.getPurchaseReturns();
  const totalDeliveredValue = posInPeriod.reduce((sum, p) => sum + deliveredValueOfPO(p, allGrns, allReturns, dbStore.isDirectBill(p)), 0);
  const totalPaidAmount = paymentsInPeriod.reduce((sum, p) => sum + paidAmountOf(p), 0);
  // Owed to creditors: invoiced less settled. The same function, over the same records, as the Payments screen and
  // the Creditors tab, so the three always agree.
  const creditors = creditorsForOwner({
    pos: placed.pos,
    invoices: placed.invoices,
    payments: allPayments,
    returns: placed.returns,
    advances: placed.advances,
    creditNotes: placed.creditNotes,
  });
  const totalOutstandingPayables = creditors.total;
  // Received at site, not yet invoiced: not owed to creditors until the invoice is in, shown so the Director sees it
  const awaitingInvoice = posAwaitingInvoice(dbStore.getPOs(), {
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    returns: dbStore.getPurchaseReturns(),
    challans: dbStore.getChallans(),
  });

  // 5. PO Outstanding Metrics
  const poOutstandingLines = useMemo(() => {
    let pendingLotsCount = 0;
    allPOs.forEach((po) => {
      if (!isChallanPO(po) || dbStore.isDirectBill(po)) return;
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
        fromStore: number;
        challanCount: number;
        budget: number;
        budgetPct: number;
      }
    > = {};

    standardSites.forEach((site) => {
      const sitePOs = posInPeriod.filter((p) => p.site_id === site.id);
      const siteChallans = challansInPeriod.filter((c) => c.site_to_id === site.id);
      const spend = siteSpend.get(site.id)?.spend ?? 0;
      // A site with no budget (Head Office, the mess, household) has no budget to use up
      const budget = site.allocated_budget || 0;
      const budgetPct = budget > 0 ? Math.round((spend / budget) * 100) : 0;
      map[site.id] = {
        poCount: sitePOs.length,
        spend,
        fromStore: storeUse.get(site.id)?.amount ?? 0,
        challanCount: siteChallans.length,
        budget,
        budgetPct,
      };
    });

    return map;
  }, [standardSites, posInPeriod, challansInPeriod, siteSpend, storeUse]);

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

    return list;
  }, [standardSites, siteSearchQuery, siteBudgetFilter, siteMetricsMap]);

  // Sites: highest spend first (as before) until a header or the "Sort by" menu says otherwise
  const siteSort = useListSort<SiteMaster>(
    [
      textColumn('site', 'Site', (s) => `${s.code} ${s.name}`),
      textColumn('incharge', 'Incharge', (s) => s.incharge_name),
      numberColumn('pos', 'POs', (s) => siteMetricsMap[s.id]?.poCount ?? 0),
      numberColumn('deliveries', 'Deliveries', (s) => siteMetricsMap[s.id]?.challanCount ?? 0),
      numberColumn('spend', 'Period Spend', (s) => siteMetricsMap[s.id]?.spend ?? 0),
      // Beside the spend, not in it (Karan, 29 Dec)
      numberColumn('store', 'From store', (s) => siteMetricsMap[s.id]?.fromStore ?? 0),
      // A site with no budget shows "No budget set", so it goes last
      numberColumn('budget', 'Budget Used', (s) =>
        (siteMetricsMap[s.id]?.budget ?? 0) > 0 ? siteMetricsMap[s.id].budgetPct : null
      ),
    ],
    'spend'
  );
  const sortedSites = siteSort.apply(filteredSites);

  // Drilldown Site Data
  const drilldownSite = useMemo(
    () => (selectedSiteDrilldown ? allSites.find((s) => s.id === selectedSiteDrilldown) : null),
    [selectedSiteDrilldown, allSites]
  );

  const siteItemBreakdown = useMemo(() => {
    if (!selectedSiteDrilldown) return [];
    // Its PO lines less what Head Office kept, and what it kept off others' POs
    const siteLines = spendLines.filter((l) => l.siteId === selectedSiteDrilldown && l.source !== 'rest' && l.qty > 0);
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

    siteLines.forEach((line) => {
      const cat = line.line?.category || 'Miscellaneous';
      const name = line.source === 'kept' ? `${line.itemName} (kept in H.O. stock)` : line.itemName;
      const key = `${cat}___${name}`;
      if (!itemMap[key]) {
        itemMap[key] = {
          name,
          category: cat,
          unit: line.unit || 'MT',
          quantity: 0,
          amount: 0,
          rateAvg: line.rate,
          pos: [],
          challans: [],
          lastDate: line.date,
        };
      }
      itemMap[key].quantity += line.qty;
      itemMap[key].amount += line.base;
      if (!itemMap[key].pos.includes(line.ref)) itemMap[key].pos.push(line.ref);
      if (new Date(line.date) > new Date(itemMap[key].lastDate)) {
        itemMap[key].lastDate = line.date;
      }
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
  }, [selectedSiteDrilldown, spendLines, challansInPeriod]);
  type SiteItemRow = (typeof siteItemBreakdown)[number];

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

  // A site's items: largest spend first until a header says otherwise
  const siteItemSort = useListSort<SiteItemRow>(
    [
      textColumn('name', 'Item Description', (i) => i.name),
      textColumn('category', 'Category', (i) => i.category),
      numberColumn('qty', 'Qty Consumed', (i) => i.quantity),
      numberColumn('rate', 'Avg Rate', (i) => i.rateAvg),
      numberColumn('spend', 'Total Spend (₹)', (i) => i.amount),
      dateColumn('lastDate', 'Last Delivery', (i) => i.lastDate),
    ],
    'spend'
  );
  const sortedSiteItems = siteItemSort.apply(filteredSiteItems);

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
      const siteSplit: Record<string, { siteName: string; siteCode: string; qty: number; spend: number; vehicles?: string[] }> = {};

      // Each line belongs to exactly one category so totals never double count; a site's share is what it kept (see
      // siteSpendLines)
      spendLines.forEach((line) => {
        if (line.source === 'rest' || !(line.qty > 0)) return;
        const lineCategory = line.line ? resolveMaterialCategory(line.line) : line.category;
        if (lineCategory.toLowerCase() !== cat.toLowerCase()) return;
        totalQty += line.qty;
        totalSpend += line.base;

        const sId = line.siteId;
        if (!siteSplit[sId]) {
          const { siteName, siteCode } = labelSite(sId, allSites, line.po?.site_id === sId ? line.po.site_name : undefined);
          siteSplit[sId] = { siteName, siteCode, qty: 0, spend: 0 };
        }
        siteSplit[sId].qty += line.qty;
        siteSplit[sId].spend += line.base;
        // Diesel POs name the vehicle they fuel
        if (line.po?.vehicle_number && line.line && isDieselLine(line.line)) {
          const vehicles = (siteSplit[sId].vehicles ??= []);
          if (!vehicles.includes(line.po.vehicle_number)) vehicles.push(line.po.vehicle_number);
        }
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
  }, [allItems, spendLines, dieselInPeriod, allSites]);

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
  type MaterialRow = (typeof materialAggregates)[number];
  type MaterialSplitRow = MaterialRow['siteSplit'][number];

  // Materials: largest period spend first until a header or the "Sort by" menu says otherwise
  // Opens in the standard material order (Diesel, Gitti, Steel, ...), as before; the headers sort it otherwise
  const materialSort = useListSort<MaterialRow>(
    [
      numberColumn('standard', 'Standard order', (m) => materialAggregates.indexOf(m)),
      textColumn('material', 'Material', (m) => m.category),
      textColumn('lead', 'Lead', (m) => m.responsiblePerson),
      numberColumn('qty', 'Total Quantity', (m) => m.totalQty),
      numberColumn('spend', 'Period Spend', (m) => m.totalSpend),
    ],
    'standard',
    'asc'
  );
  const sortedMaterials = materialSort.apply(filteredMaterialAggregates);

  // Selected Material Drilldown Data
  const drilldownMaterialData = useMemo(() => {
    if (!selectedMaterialDrilldown) return null;
    return materialAggregates.find((m) => m.category === selectedMaterialDrilldown) || null;
  }, [selectedMaterialDrilldown, materialAggregates]);

  // A material's split by site: largest spend first until a header says otherwise
  const materialSplitSort = useListSort<MaterialSplitRow>(
    [
      textColumn('site', 'Site Code & Name', (s) => `${s.siteCode} ${s.siteName}`),
      numberColumn('qty', 'Quantity Consumed', (s) => s.qty),
      numberColumn('spend', 'Total Spend (₹)', (s) => s.spend),
      numberColumn('share', 'Material Share %', (s) => s.sharePct),
    ],
    'spend'
  );
  const sortedMaterialSplit = materialSplitSort.apply(drilldownMaterialData?.siteSplit ?? []);

  const periodInName = range.from <= '1900-01-01' ? 'all_dates' : `${range.from}_to_${range.to}`;

  return (
    <div className="space-y-6 pb-12 font-sans">
      <PurchaseOverviewHero
        viewOnly={dbStore.isViewOnlyDevice()}
        periodLabel={presetLabel}
        rangeFrom={range.from}
        rangeTo={range.to}
        committed={totalCommittedPOValue}
        received={totalDeliveredValue}
        paid={totalPaidAmount}
        owedToCreditors={totalOutstandingPayables}
        awaitingInvoice={{
          count: awaitingInvoice.length,
          value: awaitingInvoice.reduce((sum, row) => sum + row.balanceToInvoice, 0),
        }}
        onOpenInvoices={() => onNavigateTab('invoice')}
        poCount={posInPeriod.length}
        siteCount={standardSites.length}
        linesAwaitingChallan={poOutstandingLines}
        pending={{
          payments: pendingPayments.length,
          pos: pendingPOs.length,
          advances: pendingAdvances.length,
          users: pendingUsers.length,
          sites: pendingSites.length,
        }}
        approvalsOpen={showApprovalsDrawer}
        trackingOpen={showPOOutstandingView}
        onOpenReceipts={() => onNavigateTab('grn')}
        onOpenPayments={() => onNavigateTab('payments')}
        onOpenPOs={() => onNavigateTab('pos')}
        onOpenUsers={() => onNavigateTab('users')}
        onOpenSites={onOpenAddSite}
        onOpenCreditors={() => setActiveTab('creditors')}
        onToggleApprovals={() => setShowApprovalsDrawer((v) => !v)}
        onToggleTracking={() => setShowPOOutstandingView((v) => !v)}
      />

      <TodaySummaryCard
        lines={stuckWork({
          requirements: dbStore.getRequirements(),
          pos: dbStore.getPOs(),
          payments: dbStore.getPayments(),
          challans: dbStore.getChallans(),
          invoices: dbStore.getInvoices(),
          advances: dbStore.getAdvancePayments(),
          vendors: dbStore.getVendors(),
          awaitsOrder: (req) => dbStore.awaitsOrder(req),
          lowStockCount: lowStockCount(dbStore.getHeadOfficeStock(), dbStore.stockMinLevels()),
        })}
        onOpen={(tab) => onNavigateTab(tab)}
      />

      <PendingWorkChecklist
        work={(period) =>
          pendingWork(
            {
              pos: dbStore.getPOs(),
              grns: dbStore.getGRNs(),
              invoices: dbStore.getInvoices(),
              returns: dbStore.getPurchaseReturns(),
              payments: dbStore.getPayments(),
              challans: dbStore.getChallans(),
            },
            period
          )
        }
        onOpenInvoices={() => onNavigateTab('invoice')}
        onOpenInvoiceFor={(poId) => (onOpenInvoiceFor ? onOpenInvoiceFor(poId) : onNavigateTab('invoice'))}
        onOpenPayments={() => onNavigateTab('payments')}
        onOpenPayment={(id) => (onOpenPaymentRow ? onOpenPaymentRow(id) : onNavigateTab('payments'))}
      />

      {/* What Head Office holds (Changes.pdf point 9) */}
      <HeadOfficeStockCard />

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
          className="bg-surface border border-teal-500/40 rounded-3xl p-5 shadow-xl space-y-4"
        >
          <div className="flex items-center justify-between border-b border-line pb-3">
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
        className="flex items-center gap-2 border-b border-line pb-1 overflow-x-auto scrollbar-none"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sites'}
          onClick={() => {
            setActiveTab('sites');
            setSelectedSiteDrilldown(null);
          }}
          className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm whitespace-nowrap transition-all duration-200 relative ${
            activeTab === 'sites'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Building2 className="w-4 h-4 max-sm:hidden" aria-hidden="true" />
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
          className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm whitespace-nowrap transition-all duration-200 relative ${
            activeTab === 'materials'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Package className="w-4 h-4 max-sm:hidden" aria-hidden="true" />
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
          aria-selected={activeTab === 'purchases'}
          onClick={() => setActiveTab('purchases')}
          className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm whitespace-nowrap transition-all duration-200 relative ${
            activeTab === 'purchases'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <ListChecks className="w-4 h-4 max-sm:hidden" aria-hidden="true" />
          <span className="sm:hidden">All</span>
          <span className="hidden sm:inline">All purchases</span>
          {activeTab === 'purchases' && (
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
          className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm whitespace-nowrap transition-all duration-200 relative ${
            activeTab === 'creditors'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <CreditCard className="w-4 h-4 max-sm:hidden" aria-hidden="true" />
          <span>{t('tab_creditors_wise')}</span>
          {activeTab === 'creditors' && (
            <motion.div
              layoutId="dashboardTabIndicator"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-teal-600 dark:bg-teal-400"
            />
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reports'}
          onClick={() => setActiveTab('reports')}
          data-testid="dashboard-tab-reports"
          className={`flex items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm whitespace-nowrap transition-all duration-200 relative ${
            activeTab === 'reports'
              ? 'text-teal-700 dark:text-teal-300 bg-teal-500/10'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <FileBarChart className="w-4 h-4 max-sm:hidden" aria-hidden="true" />
          <span>Reports</span>
          {activeTab === 'reports' && (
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
      {activeTab === 'reports' && <MonthlyReportsTab />}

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
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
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
                      className="w-full h-9 pl-9 pr-8 rounded-xl bg-surface border border-line text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-teal-500"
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

                  <SortMenu sort={siteSort} />

                  <ViewModeToggle value={siteViewMode} onChange={setSiteViewMode} />

                  <ExcelButton
                    testId="sites-xlsx"
                    disabled={sortedSites.length === 0}
                    onClick={() =>
                      downloadXlsx(`AmarInfra_Sites_${periodInName}.xlsx`, [
                        {
                          name: 'Sites',
                          rows: [
                            ['Code', 'Site', 'Incharge', 'POs', 'Deliveries', 'Spend (Rs.)', 'Goods from store (Rs.)', 'Budget (Rs.)', 'Budget used %'],
                            ...sortedSites.map((s) => {
                              const m = siteMetricsMap[s.id];
                              return [s.code, s.name, s.incharge_name, m?.poCount ?? 0, m?.challanCount ?? 0, m?.spend ?? 0, m?.fromStore ?? 0, m?.budget || '', m?.budget ? m.budgetPct : ''];
                            }),
                          ],
                          widths: [10, 34, 24, 8, 11, 16, 20, 16, 14],
                          boldRows: [0],
                          filterRows: sortedSites.length + 1,
                        },
                      ])
                    }
                  />

                  {!dbStore.isViewOnlyDevice() && (
<button
                    onClick={onOpenAddSite}
                    className="h-9 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-all shrink-0 flex items-center gap-1 shadow-sm cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Site</span>
                  </button>
)}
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
                      className={`px-3 py-1 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        active
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-surface border border-line text-slate-600 dark:text-slate-300 hover:border-teal-500/50'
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
                  <div className="md:hidden bg-surface border border-line rounded-2xl divide-y divide-slate-100 dark:divide-line/40 shadow-sm overflow-hidden">
                    {sortedSites.map((site) => {
                      const m = siteMetricsMap[site.id] || {
                        poCount: 0,
                        spend: 0,
                        fromStore: 0,
                        challanCount: 0,
                        budget: 0,
                        budgetPct: 0,
                      };
                      const isOver = m.budgetPct >= 100;
                      const isNear = m.budgetPct >= 85 && m.budgetPct < 100;
                      return (
                        <button
                          key={site.id}
                          type="button"
                          onClick={() => setSelectedSiteDrilldown(site.id)}
                          className="w-full text-left p-3.5 hover:bg-slate-50/70 dark:hover:bg-elevated/40 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-teal-500/10 text-teal-600 dark:text-teal-400 font-mono text-xs font-bold shrink-0">
                                {site.code}
                              </span>
                              <span className="font-bold text-xs text-slate-900 dark:text-slate-100 truncate">
                                {site.name}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-2">
                              <span>{m.poCount} POs</span>
                              <span>•</span>
                              <span>{m.challanCount} Deliv.</span>
                              <span>•</span>
                              <span
                                className={`font-bold ${
                                  m.budget <= 0
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : isOver
                                      ? 'text-rose-500'
                                      : isNear
                                        ? 'text-amber-500'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {m.budget > 0 ? `${m.budgetPct}% budget` : 'No budget set'}
                              </span>
                            </div>
                            {m.fromStore > 0 && (
                              <div className="text-xs text-slate-600 dark:text-slate-300 mt-1" data-testid="site-from-store">
                                Goods from store {formatINR(m.fromStore, true)}, {formatINR(sumMoney([m.spend, m.fromStore]), true)} in all
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-black text-xs text-slate-900 dark:text-white">
                              {formatINR(m.spend, true)}
                            </div>
                            <div className="text-xs font-bold text-teal-600 dark:text-teal-400 mt-0.5">
                              View →
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Desktop/Tablet Table (md+) */}
                  <div className="hidden md:block bg-surface border border-line rounded-3xl overflow-hidden shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-xs font-bold text-slate-500 dark:text-slate-400">
                          <SortableTh sort={siteSort} column="site" className="p-3.5" />
                          <SortableTh sort={siteSort} column="incharge" className="p-3.5" />
                          <SortableTh sort={siteSort} column="pos" className="p-3.5" />
                          <SortableTh sort={siteSort} column="deliveries" className="p-3.5" />
                          <SortableTh sort={siteSort} column="spend" className="p-3.5" />
                          <SortableTh sort={siteSort} column="store" className="p-3.5" />
                          <SortableTh sort={siteSort} column="budget" className="p-3.5" />
                          <th className="p-3.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                        {sortedSites.map((site) => {
                          const m = siteMetricsMap[site.id] || {
                            poCount: 0,
                            spend: 0,
                            fromStore: 0,
                            challanCount: 0,
                            budget: 0,
                            budgetPct: 0,
                          };
                          const isOver = m.budgetPct >= 100;
                          const isNear = m.budgetPct >= 85 && m.budgetPct < 100;
                          return (
                            <tr
                              key={site.id}
                              onClick={() => setSelectedSiteDrilldown(site.id)}
                              className="hover:bg-slate-50/70 dark:hover:bg-elevated/40 transition-colors cursor-pointer"
                            >
                              <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                                <span className="inline-block px-2 py-0.5 rounded bg-teal-500/10 text-teal-600 dark:text-teal-400 font-mono text-xs mr-2">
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
                              <td className="p-3.5 text-slate-900 dark:text-white">{m.fromStore > 0 ? formatINR(m.fromStore, true) : '—'}</td>
                              <td className="p-3.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                    m.budget <= 0
                                      ? 'text-slate-500 dark:text-slate-400'
                                      : isOver
                                        ? 'status-chip-rejected'
                                        : isNear
                                          ? 'status-chip-pending'
                                          : 'status-chip-approved'
                                  }`}
                                >
                                  {m.budget > 0 ? `${m.budgetPct}% of ${formatINR(m.budget, true)}` : 'No budget set'}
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
                  <div className="col-span-full p-8 text-center bg-surface border border-line rounded-3xl space-y-2">
                    <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      No sites match the current filter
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
                  sortedSites.map((site) => {
                  const m = siteMetricsMap[site.id] || {
                    poCount: 0,
                    spend: 0,
                    fromStore: 0,
                    challanCount: 0,
                    budget: 0,
                    budgetPct: 0,
                  };
                  const sitePOsCount = m.poCount;
                  const siteChallansCount = m.challanCount;
                  const siteSpendValue = m.spend;
                  const fromStore = m.fromStore;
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
                      className="cursor-pointer group bg-surface border border-line hover:border-teal-500 dark:hover:border-teal-400 rounded-2xl p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="min-w-10 h-10 px-2.5 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 font-bold text-xs whitespace-nowrap flex items-center justify-center shrink-0 border border-teal-500/20">
                              {site.code}
                            </span>
                            <div className="min-w-0">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                                {site.name}
                              </h3>
                              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                                {site.state}
                              </span>
                              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                                Incharge: {site.incharge_name} {site.incharge_phone ? `(${site.incharge_phone})` : ''}
                              </span>
                            </div>
                          </div>
                          {site.remarks?.includes('OFF') || site.active === false ? (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                              Standby (OFF)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              Active
                            </span>
                          )}
                        </div>

                        {/* Spend Progress */}
                        <div className="space-y-1.5 pt-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-500 dark:text-slate-400">In-Period Spend</span>
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              {formatINR(siteSpendValue, true)}
                            </span>
                          </div>
                          {fromStore > 0 && (
                            <div className="flex items-center justify-between gap-2 text-xs" data-testid="site-from-store">
                              <span className="text-slate-500 dark:text-slate-400">Goods from store</span>
                              <span className="font-bold text-slate-900 dark:text-slate-100 text-right">
                                {formatINR(fromStore, true)} <span className="font-normal text-slate-500 dark:text-slate-400">({formatINR(sumMoney([siteSpendValue, fromStore]), true)} in all)</span>
                              </span>
                            </div>
                          )}
                          <div className="w-full bg-slate-100 dark:bg-elevated h-2 rounded-full overflow-hidden">
                            <div
                              className="bg-teal-600 dark:bg-teal-400 h-full rounded-full transition-all duration-500"
                              style={{ width: `${Math.max(8, pct)}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
                            {budget > 0 ? (
                              <>
                                <span>Allocated: {formatINR(budget, true)}</span>
                                <span>{pct}% Utilized</span>
                              </>
                            ) : (
                              <span>No budget set</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-4 mt-3 border-t border-slate-100 dark:border-line/60 text-xs">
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
                {!dbStore.isViewOnlyDevice() && (
<div
                  role="button"
                  tabIndex={0}
                  aria-label="Register a site"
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
                    Register a site
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-[200px]">
                    Add a new site for approval
                  </p>
                </div>
)}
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
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface border border-line p-4 sm:p-5 rounded-3xl">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setSelectedSiteDrilldown(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-elevated dark:hover:bg-line text-slate-800 dark:text-slate-200 transition-all"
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
                    className="w-full sm:w-auto max-w-full px-3 py-2 rounded-xl bg-surface-muted border border-line text-xs font-bold text-slate-800 dark:text-slate-200"
                  >
                    {sortAZ(standardSites, (s) => `${s.code} - ${s.name}`).map((s) => (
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
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface border border-line text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <span className="text-xs text-slate-500 font-semibold whitespace-nowrap">
                    Material Filter:
                  </span>
                  <select
                    value={siteItemCategoryFilter}
                    onChange={(e) => setSiteItemCategoryFilter(e.target.value)}
                    className="w-full sm:w-auto px-3 py-2 rounded-xl bg-surface border border-line text-xs font-bold text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All Material Categories</option>
                    <option value="Bitumen">Bitumen (VG-30)</option>
                    <option value="Cement">Cement (OPC/PPC)</option>
                    <option value="Diesel">Diesel (Fuel)</option>
                    <option value="Gitti">Gitti / Aggregate</option>
                    <option value="Miscellaneous">Miscellaneous</option>
                    <option value="Sand">Sand</option>
                    <option value="Steel">Steel (TMT)</option>
                  </select>

                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        `site-breakdown-${drilldownSite?.code || 'site'}`,
                        ['Item', 'Category', 'Quantity', 'Unit', 'Avg Rate', 'Total Spend', 'POs', 'Challans', 'Last Delivery'],
                        sortedSiteItems.map((i) => [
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
              <div className="bg-surface border border-line rounded-3xl overflow-hidden shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-slate-600 dark:text-slate-300">
                        <SortableTh sort={siteItemSort} column="name" className="p-3.5" />
                        <SortableTh sort={siteItemSort} column="category" className="p-3.5" />
                        <SortableTh sort={siteItemSort} column="qty" className="p-3.5" />
                        <SortableTh sort={siteItemSort} column="rate" className="p-3.5" />
                        <SortableTh sort={siteItemSort} column="spend" className="p-3.5" />
                        <th className="p-3.5 font-bold">Source Documents</th>
                        <SortableTh sort={siteItemSort} column="lastDate" className="p-3.5" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                      {filteredSiteItems.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-slate-500">
                            No materials recorded for this site within the selected period ({presetLabel}).
                          </td>
                        </tr>
                      ) : (
                        sortedSiteItems.map((item, idx) => (
                          <tr
                            key={idx}
                            className="hover:bg-slate-50/50 dark:hover:bg-elevated/40 transition-colors"
                          >
                            <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                              {item.name}
                            </td>
                            <td className="p-3.5">
                              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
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
                                    className="px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-mono font-bold"
                                  >
                                    {po}
                                  </span>
                                ))}
                                {item.challans.slice(0, 2).map((ch, cIdx) => (
                                  <span
                                    key={cIdx}
                                    className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-600 dark:text-purple-400 text-xs font-mono font-bold"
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
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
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
                      className="w-full h-9 pl-9 pr-8 rounded-xl bg-surface border border-line text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-teal-500"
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

                  <ExcelButton
                    testId="materials-xlsx"
                    disabled={sortedMaterials.length === 0}
                    onClick={() => {
                      const split = sortedMaterials.flatMap((m) => m.siteSplit.map((s) => [m.category, s.siteCode, s.siteName, s.qty, m.unit, s.spend, s.sharePct]));
                      downloadXlsx(`AmarInfra_Materials_${periodInName}.xlsx`, [
                        {
                          name: 'Materials',
                          rows: [['Material', 'Lead', 'Quantity', 'Unit', 'Spend before GST (Rs.)', 'Sites'], ...sortedMaterials.map((m) => [m.category, m.responsiblePerson, m.totalQty, m.unit, m.totalSpend, m.sitesCount])],
                          widths: [24, 22, 14, 10, 22, 8],
                          boldRows: [0],
                          filterRows: sortedMaterials.length + 1,
                        },
                        {
                          name: 'By site',
                          rows: [['Material', 'Site code', 'Site', 'Quantity', 'Unit', 'Spend before GST (Rs.)', 'Share %'], ...split],
                          widths: [24, 10, 34, 14, 10, 22, 9],
                          boldRows: [0],
                          filterRows: split.length + 1,
                        },
                      ]);
                    }}
                  />
                </div>
              </div>

              {/* Material List View (Mobile compact list + Desktop table) or Tiles Grid */}
              {filteredMaterialAggregates.length > 0 && (
                <SortMenu sort={materialSort} className="mb-3" />
              )}
              {materialViewMode === 'table' && filteredMaterialAggregates.length > 0 ? (
                <>
                  {/* Mobile Compact List (< md) */}
                  <div className="md:hidden bg-surface border border-line rounded-2xl divide-y divide-slate-100 dark:divide-line/40 shadow-sm overflow-hidden">
                    {sortedMaterials.map((mat) => {
                      const Icon = mat.icon;
                      return (
                        <button
                          key={mat.category}
                          type="button"
                          onClick={() => setSelectedMaterialDrilldown(mat.category)}
                          className="w-full text-left p-3.5 hover:bg-slate-50/70 dark:hover:bg-elevated/40 transition-colors flex items-center justify-between gap-3 cursor-pointer"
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
                              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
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
                            <div className="text-xs font-bold text-teal-600 dark:text-teal-400 mt-0.5">
                              View →
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Desktop/Tablet Table (md+) */}
                  <div className="hidden md:block bg-surface border border-line rounded-3xl overflow-hidden shadow-sm">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-xs font-bold text-slate-500 dark:text-slate-400">
                            <SortableTh sort={materialSort} column="material" className="p-3.5" />
                            <SortableTh sort={materialSort} column="lead" className="p-3.5" />
                            <SortableTh sort={materialSort} column="qty" className="p-3.5" />
                            <SortableTh sort={materialSort} column="spend" className="p-3.5" />
                            <th className="p-3.5">Site Split</th>
                            <th className="p-3.5 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                          {sortedMaterials.map((mat) => {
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
                                className="hover:bg-slate-50/70 dark:hover:bg-elevated/40 transition-colors cursor-pointer"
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
                                      <div className="text-xs text-slate-500 dark:text-slate-400">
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
                                          className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-elevated text-xs font-semibold text-slate-700 dark:text-slate-300"
                                        >
                                          {s.siteCode}: {s.sharePct}%
                                        </span>
                                      ))}
                                      {mat.siteSplit.length > 3 && (
                                        <span className="text-xs text-slate-400 font-bold">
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
                  <div className="col-span-full p-8 text-center bg-surface border border-line rounded-3xl space-y-2">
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
                  sortedMaterials.map((mat) => {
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
                      className="cursor-pointer group bg-surface border border-line hover:border-teal-500 dark:hover:border-teal-400 rounded-2xl p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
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
                              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                                {mat.label}
                              </span>
                              <div className="flex items-center gap-1 mt-1">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs font-bold bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
                                  <ShieldCheck className="w-3 h-3 text-teal-600 dark:text-teal-400" />
                                  Lead: {mat.responsiblePerson}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Overall Qty & Spend */}
                        <div className="pt-2 border-t border-slate-100 dark:border-line/50 space-y-1">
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
                            <span className="text-xs font-bold text-slate-400">
                              Site Split Preview
                            </span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {mat.siteSplit.slice(0, 3).map((s, sIdx) => (
                                <span
                                  key={sIdx}
                                  className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-elevated text-xs font-semibold text-slate-700 dark:text-slate-300"
                                >
                                  {s.siteCode}: {s.sharePct}%
                                </span>
                              ))}
                              {mat.siteSplit.length > 3 && (
                                <span className="text-xs text-slate-400 font-bold">
                                  +{mat.siteSplit.length - 3} more
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-4 mt-3 border-t border-slate-100 dark:border-line/60 text-xs">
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
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface border border-line p-4 sm:p-5 rounded-2xl">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label="Back to all materials"
                    onClick={() => setSelectedMaterialDrilldown(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-elevated dark:hover:bg-line text-slate-800 dark:text-slate-200 transition-all"
                  >
                    <ArrowLeft className="w-5 h-5" aria-hidden="true" />
                  </button>
                  <div>
                    <h2 className="text-lg font-black text-slate-900 dark:text-slate-100">
                      {drilldownMaterialData?.category} — Site Split, Vendors & Purchases
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {drilldownMaterialData?.label} • Lead: <span className="font-bold text-teal-600 dark:text-teal-400">{drilldownMaterialData?.responsiblePerson}</span> • Overall: {drilldownMaterialData?.totalQty.toLocaleString()}{' '}
                      {drilldownMaterialData?.unit} ({formatINR(drilldownMaterialData?.totalSpend || 0, true)})
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setSelectedMaterialDrilldown(null)}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-elevated text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  View All Materials
                </button>
              </div>

              {/* Site Split Table */}
              <div className="bg-surface border border-line rounded-3xl overflow-hidden shadow-sm">
                <div className="p-4 border-b border-line flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Split by site
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 font-mono">
                      {drilldownMaterialData?.siteSplit.length} sites
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          `material-split-${drilldownMaterialData?.category || 'material'}`,
                          ['Site Code', 'Site Name', 'Quantity', 'Unit', 'Total Spend', 'Share %', 'Vehicles'],
                          sortedMaterialSplit.map((s) => [
                            s.siteCode,
                            s.siteName,
                            s.qty,
                            drilldownMaterialData?.unit || '',
                            s.spend,
                            `${s.sharePct}%`,
                            (s.vehicles || []).join(' '),
                          ])
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export CSV</span>
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-line bg-slate-50 dark:bg-elevated/50 text-slate-600 dark:text-slate-300">
                        <SortableTh sort={materialSplitSort} column="site" className="p-3.5" />
                        <SortableTh sort={materialSplitSort} column="qty" className="p-3.5" />
                        <SortableTh sort={materialSplitSort} column="spend" className="p-3.5" />
                        <SortableTh sort={materialSplitSort} column="share" className="p-3.5" />
                        <th className="p-3.5 font-bold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-line/40">
                      {drilldownMaterialData?.siteSplit.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-8 text-center text-slate-500">
                            No site split recorded for this material in the active period.
                          </td>
                        </tr>
                      ) : (
                        sortedMaterialSplit.map((split, idx) => (
                          <tr
                            key={idx}
                            className="hover:bg-slate-50/50 dark:hover:bg-elevated/40 transition-colors"
                          >
                            <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                              <span className="w-8 h-8 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 font-black text-xs flex items-center justify-center">
                                {split.siteCode}
                              </span>
                              <span>
                                {split.siteName}
                                {split.vehicles && split.vehicles.length > 0 && (
                                  <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">
                                    Vehicles: <span className="font-mono">{split.vehicles.join(', ')}</span>
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="p-3.5 font-bold text-slate-800 dark:text-slate-200">
                              {split.qty.toLocaleString()} {drilldownMaterialData?.unit}
                            </td>
                            <td className="p-3.5 font-black text-slate-900 dark:text-slate-100">
                              {formatINR(split.spend)}
                            </td>
                            <td className="p-3.5">
                              <div className="flex items-center gap-2">
                                <div className="w-24 bg-slate-100 dark:bg-elevated h-2 rounded-full overflow-hidden">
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
                                className="px-2.5 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-600 dark:text-teal-400 font-bold text-xs"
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

              {/* Who it was bought from before, and at what rate (Karan, 3 Dec) */}
              {drilldownMaterialData && (
                <MaterialPurchases
                  key={drilldownMaterialData.category}
                  category={drilldownMaterialData.category}
                  pos={placed.pos}
                  isDateInRange={isDateInRange}
                  presetLabel={presetLabel}
                  onOpenPO={onNavigateToPO}
                />
              )}
            </motion.div>
          )}
        </div>
      )}

      {activeTab === 'purchases' && (
        <OwnerPurchasesTab
          isDateInRange={isDateInRange}
          presetLabel={presetLabel}
          onNavigateTab={onNavigateTab}
          onNavigateToPO={onNavigateToPO}
        />
      )}

      {/* ======================================================== */}
      {/* TAB 3: O/S BALANCES (CREDITORS)                           */}
      {/* ======================================================== */}
      {activeTab === 'creditors' && (
        <OwnerCreditorsTab
          allPayments={allPayments}
          allVendors={allVendors}
          allPOs={placed.pos}
          company={company}
          presetLabel={presetLabel}
          totalOutstandingPayables={totalOutstandingPayables}
          creditors={creditors}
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
        siteSpend={Object.fromEntries([...siteSpend].map(([id, v]) => [id, v.spend]))}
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

/** The table of a tab as an Excel file, filtered and sorted as it is on screen. */
function ExcelButton({ onClick, disabled, testId }: { onClick: () => void; disabled: boolean; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="h-9 px-3 rounded-xl bg-surface border border-line text-slate-700 dark:text-slate-200 text-xs font-bold shrink-0 flex items-center gap-1.5 cursor-pointer hover:border-teal-500 disabled:opacity-40"
    >
      <Download className="w-3.5 h-3.5" aria-hidden="true" /> <span className="sr-only">Download as </span>Excel
    </button>
  );
}
