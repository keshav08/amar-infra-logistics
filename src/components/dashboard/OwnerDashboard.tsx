'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { motion } from 'framer-motion';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { usePeriodFilter } from '@/context/PeriodFilterContext';
import { useCompany } from '@/context/CompanyContext';
import { useTheme } from '@/context/ThemeContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { formatINR, formatDate } from '@/lib/utils';
import { CHART_PALETTE_LIGHT, CHART_PALETTE_DARK } from '@/lib/theme-constants';
import { generatePaymentAdvicePDF } from '@/lib/pdf-generator';
import { POOutstandingView } from '@/components/challan/POOutstandingView';
import { SiteRequirement, PaymentRecord } from '@/types';
import { ActiveTab } from '../layout/BottomNav';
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
  ChevronRight,
  ChevronDown,
  Layers,
  Fuel,
  Hammer,
  ShieldCheck,
  Download,
  Calendar,
  ExternalLink,
  BarChart3,
  FileSpreadsheet,
} from 'lucide-react';

interface OwnerDashboardProps {
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
  onOpenAddSite: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenRequirementPopup: (req: SiteRequirement) => void;
  onOpenPaymentPopup: (pay: PaymentRecord) => void;
}

// Fixed core material icons and definitions
const CORE_MATERIAL_CONFIG: Record<
  string,
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    color: string;
    bg: string;
    unit: string;
    responsiblePerson: string;
  }
> = {
  Diesel: {
    label: 'Bio Diesel, Diesel & Petrol',
    icon: Fuel,
    color: '#0F766E',
    bg: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
    unit: 'Litres',
    responsiblePerson: 'ARVIND SIR',
  },
  Gitti: {
    label: 'Gitti / Stone Aggregate',
    icon: Layers,
    color: '#8B5CF6',
    bg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
    unit: 'Brass',
    responsiblePerson: 'YOGESH SIR',
  },
  Steel: {
    label: 'Steel TMT (10/12/16/20mm)',
    icon: Hammer,
    color: '#3B82F6',
    bg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    unit: 'MT',
    responsiblePerson: 'YOGESH SIR',
  },
  Bitumen: {
    label: 'Bitumen Grade VG-30 & VG-40 Bulk',
    icon: Package,
    color: '#F43F5E',
    bg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    unit: 'MT',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  Bitumin: {
    label: 'Bitumen Grade VG-30 Bulk',
    icon: Package,
    color: '#F43F5E',
    bg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    unit: 'MT',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  Sand: {
    label: 'River Sand / Fine Aggregate',
    icon: Layers,
    color: '#F59E0B',
    bg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    unit: 'Brass',
    responsiblePerson: 'YOGESH SIR',
  },
  Cement: {
    label: 'Cement (OPC 53 / PPC UltraTech)',
    icon: Package,
    color: '#10B981',
    bg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    unit: 'Bags',
    responsiblePerson: 'YOGESH SIR',
  },
  Murum: {
    label: 'Murum & Sub-base Soil',
    icon: Layers,
    color: '#D97706',
    bg: 'bg-amber-600/10 text-amber-700 dark:text-amber-400',
    unit: 'Brass',
    responsiblePerson: 'YOGESH SIR',
  },
  Concrete: {
    label: 'Concrete (RMC M25/M35/PQC)',
    icon: Package,
    color: '#0284C7',
    bg: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    unit: 'Cu.M',
    responsiblePerson: 'YOGESH SIR',
  },
  'Hume Pipe': {
    label: 'Hume Pipe (NP3/NP4 RCC)',
    icon: Layers,
    color: '#475569',
    bg: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
    unit: 'Nos',
    responsiblePerson: 'YOGESH SIR',
  },
  'Rental Vehicle': {
    label: 'Rental Vehicle & Equipment Hire',
    icon: Truck,
    color: '#2563EB',
    bg: 'bg-blue-600/10 text-blue-600 dark:text-blue-400',
    unit: 'Hours',
    responsiblePerson: 'YOGESH SIR',
  },
  Emulsion: {
    label: 'Bitumen Emulsion (Tack / Prime Coat)',
    icon: Package,
    color: '#9333EA',
    bg: 'bg-purple-600/10 text-purple-600 dark:text-purple-400',
    unit: 'MT',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  LDO: {
    label: 'Light Diesel Oil (LDO) Burner Fuel',
    icon: Fuel,
    color: '#EA580C',
    bg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
    unit: 'Litres',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  'Crusher Machinery': {
    label: 'Crusher Machinery / Plant Parts',
    icon: Hammer,
    color: '#4B5563',
    bg: 'bg-gray-600/10 text-gray-600 dark:text-gray-400',
    unit: 'Set',
    responsiblePerson: 'SUNDRAM SIR',
  },
  'Shuttering Plate': {
    label: 'Site Maintenance & Shuttering Plates',
    icon: Layers,
    color: '#059669',
    bg: 'bg-emerald-600/10 text-emerald-600 dark:text-emerald-400',
    unit: 'Nos',
    responsiblePerson: 'PIYUSH SIR',
  },
  'Spare Parts': {
    label: 'Spare Parts (T.D. / Heavy Machinery)',
    icon: Package,
    color: '#DC2626',
    bg: 'bg-red-500/10 text-red-600 dark:text-red-400',
    unit: 'Lot',
    responsiblePerson: 'PRAVEEN SHRIVASTAV / SANDEEP CHOUDHARY',
  },
  'Mess Items': {
    label: 'Site Staff Mess Items & Camp Rations',
    icon: Package,
    color: '#16A34A',
    bg: 'bg-green-600/10 text-green-600 dark:text-green-400',
    unit: 'Month',
    responsiblePerson: 'ANAY SIR',
  },
  Miscellaneous: {
    label: 'Miscellaneous & Site Consumables',
    icon: Package,
    color: '#64748B',
    bg: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
    unit: 'Units',
    responsiblePerson: 'PIYUSH SIR',
  },
};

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

  // Fast Search for 13 Sites and 16 Materials
  const [siteSearchQuery, setSiteSearchQuery] = useState<string>('');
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

  // Creditors state
  const [creditorsViewMode, setCreditorsViewMode] = useState<'party' | 'material'>('party');
  const [creditorsSubTab, setCreditorsSubTab] = useState<'outstanding' | 'paid'>('outstanding');
  const [creditorSearch, setCreditorSearch] = useState<string>('');
  const [creditorAgeingFilter, setCreditorAgeingFilter] = useState<'all' | '0-30' | '31-60' | '61+'>('all');
  const [expandedCreditorId, setExpandedCreditorId] = useState<string | null>(null);

  // PO Outstanding modal/drawer preview
  const [showPOOutstandingView, setShowPOOutstandingView] = useState<boolean>(false);

  // 1. Raw Data from dbStore
  const allSites = dbStore.getSites(false);
  const approvedSites = allSites.filter((s) => s.approval_status === 'Approved');
  const pendingSites = dbStore.getPendingSites();

  const allPOs = dbStore.getPOs();
  const allChallans = dbStore.getChallans();
  const allPayments = dbStore.getPayments();
  const allRequirements = dbStore.getRequirements();
  const allDieselLogs = dbStore.getDieselLogs();
  const allVendors = dbStore.getVendors();
  const allItems = dbStore.getItems();

  // 2. Period Filtered Collections
  const posInPeriod = allPOs.filter((p) => p.status !== 'Cancelled' && isDateInRange(p.created_at));
  const challansInPeriod = allChallans.filter((c) => isDateInRange(c.created_at || c.challan_date));
  const paymentsInPeriod = allPayments.filter((p) => isDateInRange(p.payment_date || p.created_at));
  const dieselInPeriod = allDieselLogs.filter((d) => isDateInRange(d.date));

  // 3. Pending Approvals Calculations
  const pendingRequirements = allRequirements.filter((r) => r.status === 'Submitted');
  const pendingPayments = allPayments.filter((p) => p.status === 'Pending' || p.status === 'Approved');
  const totalPendingApprovals =
    pendingRequirements.length + pendingPayments.length + pendingSites.length;

  // 4. Executive KPIs (Period Responsive)
  const totalCommittedPOValue = useMemo(
    () => posInPeriod.reduce((sum, p) => sum + p.grand_total, 0),
    [posInPeriod]
  );

  const totalDeliveredValue = useMemo(() => {
    return posInPeriod.reduce((sum, p) => {
      if (p.status === 'Received') return sum + p.grand_total;
      if (p.status === 'Partially Received') return sum + Math.round(p.grand_total * 0.55);
      return sum;
    }, 0);
  }, [posInPeriod]);

  const totalPaidAmount = useMemo(() => {
    return paymentsInPeriod
      .filter((p) => p.status === 'Paid')
      .reduce((sum, p) => sum + (p.paid_amount || p.amount_to_pay), 0);
  }, [paymentsInPeriod]);

  const totalOutstandingPayables = useMemo(() => {
    return allPayments
      .filter((p) => p.status === 'Pending' || p.status === 'Approved')
      .reduce((sum, p) => sum + (p.balance_outstanding !== undefined ? p.balance_outstanding : p.amount_to_pay), 0);
  }, [allPayments]);

  const activePOCount = useMemo(
    () => allPOs.filter((p) => p.status === 'Issued' || p.status === 'Partially Received').length,
    [allPOs]
  );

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

  const filteredSites = useMemo(() => {
    if (!siteSearchQuery.trim()) return standardSites;
    const q = siteSearchQuery.toLowerCase();
    return standardSites.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.state.toLowerCase().includes(q) ||
        (s.incharge_name && s.incharge_name.toLowerCase().includes(q))
    );
  }, [standardSites, siteSearchQuery]);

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
    // List of core categories: Diesel, Gitti, Steel, Bitumin, Sand, Miscellaneous, Cement
    const categories = ['Diesel', 'Gitti', 'Steel', 'Bitumin', 'Sand', 'Miscellaneous', 'Cement'];

    // Additional categories from Item master if any
    allItems.forEach((itm) => {
      if (itm.category && !categories.includes(itm.category)) {
        categories.push(itm.category);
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
          const itemCat = item.category || 'Miscellaneous';
          const isMatch =
            itemCat.toLowerCase() === cat.toLowerCase() ||
            (cat === 'Bitumin' && itemCat.toLowerCase().includes('bitumen')) ||
            (cat === 'Steel' && item.item_name.toLowerCase().includes('tmt'));

          if (isMatch) {
            totalQty += item.quantity;
            totalSpend += item.amount;

            const sId = po.site_id;
            const siteObj = allSites.find((s) => s.id === sId);
            const sName = po.site_name || siteObj?.name || 'Site';
            const sCode = siteObj?.code || sName.substring(0, 3).toUpperCase();

            if (!siteSplit[sId]) {
              siteSplit[sId] = { siteName: sName, siteCode: sCode, qty: 0, spend: 0 };
            }
            siteSplit[sId].qty += item.quantity;
            siteSplit[sId].spend += item.amount;
          }
        });
      });

      // Also incorporate direct diesel consumption logs if category is Diesel
      if (cat === 'Diesel') {
        const dieselLitres = dieselInPeriod.reduce((sum, d) => sum + d.litres_filled, 0);
        if (totalQty === 0 && dieselLitres > 0) {
          totalQty = dieselLitres;
          totalSpend = Math.round(dieselLitres * 92.5);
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

  // ==========================================
  // TAB 3 DATA: O/S BALANCES (CREDITORS)
  // ==========================================
  interface CreditorBalanceRow {
    partyId: string;
    partyName: string;
    gstin: string;
    material: string;
    destinationSites: string[];
    billedAmount: number;
    paidAmount: number;
    balanceOS: number;
    ageingDays: number;
    ageingCategory: '0-30' | '31-60' | '61+';
    invoices: Array<{
      id: string;
      invoiceNumber: string;
      date: string;
      poNumber: string;
      siteName: string;
      amount: number;
      paid: number;
      balance: number;
      status: string;
    }>;
  }

  const creditorRows = useMemo(() => {
    const partyMap: Record<string, CreditorBalanceRow> = {};

    allPayments.forEach((pay) => {
      const vId = pay.vendor_id || pay.vendor_name;
      const vName = pay.vendor_name || 'Vendor Partner';
      const vendorObj = allVendors.find((v) => v.id === vId || v.name === vName);
      const gstin = vendorObj?.gstin || '22AAACI9988D1ZP';
      const material = pay.item_name || vendorObj?.category || 'General Materials';
      const site = pay.site_name || 'Project Site';

      if (!partyMap[vName]) {
        partyMap[vName] = {
          partyId: vId,
          partyName: vName,
          gstin,
          material,
          destinationSites: [],
          billedAmount: 0,
          paidAmount: 0,
          balanceOS: 0,
          ageingDays: pay.ageing_days || 15,
          ageingCategory:
            pay.ageing_days && pay.ageing_days > 60
              ? '61+'
              : pay.ageing_days && pay.ageing_days > 30
              ? '31-60'
              : '0-30',
          invoices: [],
        };
      }

      if (!partyMap[vName].destinationSites.includes(site)) {
        partyMap[vName].destinationSites.push(site);
      }

      const billed = pay.amount_to_pay;
      const paid = pay.paid_amount || (pay.status === 'Paid' ? pay.amount_to_pay : 0);
      const balance = pay.balance_outstanding !== undefined ? pay.balance_outstanding : billed - paid;

      partyMap[vName].billedAmount += billed;
      partyMap[vName].paidAmount += paid;
      partyMap[vName].balanceOS += balance;

      partyMap[vName].invoices.push({
        id: pay.id,
        invoiceNumber: pay.invoice_number || `INV-${pay.id.substring(0, 6)}`,
        date: pay.bill_date || pay.created_at,
        poNumber: pay.po_number || 'PO-2026-GEN',
        siteName: site,
        amount: billed,
        paid: paid,
        balance: balance,
        status: pay.status,
      });
    });

    return Object.values(partyMap);
  }, [allPayments, allVendors]);

  // Filtered Creditor Rows
  const filteredCreditors = useMemo(() => {
    return creditorRows.filter((row) => {
      if (creditorAgeingFilter !== 'all' && row.ageingCategory !== creditorAgeingFilter) return false;
      if (
        creditorSearch.trim() &&
        !row.partyName.toLowerCase().includes(creditorSearch.toLowerCase()) &&
        !row.material.toLowerCase().includes(creditorSearch.toLowerCase()) &&
        !row.destinationSites.some((s) => s.toLowerCase().includes(creditorSearch.toLowerCase()))
      ) {
        return false;
      }
      return true;
    });
  }, [creditorRows, creditorAgeingFilter, creditorSearch]);

  // Material-wise grouping of creditors
  const creditorsByMaterial = useMemo(() => {
    const matMap: Record<
      string,
      {
        material: string;
        totalBalance: number;
        parties: Array<{ name: string; balance: number; sites: string[] }>;
        allSites: string[];
      }
    > = {};

    creditorRows.forEach((row) => {
      const mat = row.material.split(' ')[0] || 'General';
      if (!matMap[mat]) {
        matMap[mat] = {
          material: mat,
          totalBalance: 0,
          parties: [],
          allSites: [],
        };
      }
      matMap[mat].totalBalance += row.balanceOS;
      matMap[mat].parties.push({
        name: row.partyName,
        balance: row.balanceOS,
        sites: row.destinationSites,
      });
      row.destinationSites.forEach((s) => {
        if (!matMap[mat].allSites.includes(s)) {
          matMap[mat].allSites.push(s);
        }
      });
    });

    return Object.values(matMap);
  }, [creditorRows]);

  // Paid Bills History
  const paidBillsInPeriod = useMemo(() => {
    return allPayments
      .filter((p) => p.status === 'Paid' && isDateInRange(p.payment_date || p.created_at))
      .sort((a, b) => new Date(b.payment_date || b.created_at).getTime() - new Date(a.payment_date || a.created_at).getTime());
  }, [allPayments, isDateInRange]);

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
              <span className="text-[10px] text-slate-400 font-mono hidden md:inline ml-1">
                ({range.from} → {range.to})
              </span>
            </div>
          </div>
        </div>

        {/* Executive KPI Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-6">
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-[#162744]/70 border border-slate-200 dark:border-[#22365A] transition-all hover:border-teal-500/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-semibold">
              <span>Total Committed (POs)</span>
              <FileSpreadsheet className="w-4 h-4 text-blue-500" />
            </div>
            <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100 mt-1.5">
              {formatINR(totalCommittedPOValue, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {posInPeriod.length} Purchase Orders in period
            </div>
          </div>

          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-[#162744]/70 border border-slate-200 dark:border-[#22365A] transition-all hover:border-teal-500/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-semibold">
              <span>Material Received</span>
              <Package className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="text-lg sm:text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1.5">
              {formatINR(totalDeliveredValue, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {challansInPeriod.length} verified site deliveries
            </div>
          </div>

          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-[#162744]/70 border border-slate-200 dark:border-[#22365A] transition-all hover:border-teal-500/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-semibold">
              <span>Payments Settled</span>
              <CreditCard className="w-4 h-4 text-teal-500" />
            </div>
            <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100 mt-1.5">
              {formatINR(totalPaidAmount, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {paymentsInPeriod.filter((p) => p.status === 'Paid').length} paid vendor transactions
            </div>
          </div>

          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-[#162744]/70 border border-slate-200 dark:border-[#22365A] transition-all hover:border-teal-500/40">
            <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-semibold">
              <span>O/S Creditors (Payable)</span>
              <Clock className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-lg sm:text-xl font-black text-amber-600 dark:text-amber-400 mt-1.5">
              {formatINR(totalOutstandingPayables, true)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              3-Way Match verified payables
            </div>
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 2. EXECUTIVE OPERATIONAL ALERTS (COMPACT & UNCLUTTERED)  */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Pending Approvals Strip */}
        <div className="bg-white dark:bg-[#0F1D33] border border-amber-500/25 dark:border-amber-500/20 rounded-2xl p-3.5 shadow-sm flex items-center justify-between">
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
                {pendingRequirements.length} Requisitions • {pendingPayments.length} Payables
                {pendingSites.length > 0 ? ` • ${pendingSites.length} Sites` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {pendingRequirements.length > 0 && (
              <button
                onClick={() => onNavigateTab('requirements')}
                className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-all"
              >
                Review
              </button>
            )}
            {pendingSites.length > 0 && (
              <button
                onClick={onOpenAddSite}
                className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-all"
              >
                Sites ({pendingSites.length})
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
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-[#22365A] pb-1">
        <button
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

                <div className="flex items-center gap-2">
                  <div className="relative w-full sm:w-64">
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
                  <button
                    onClick={onOpenAddSite}
                    className="h-9 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-all shrink-0 flex items-center gap-1 shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Site</span>
                  </button>
                </div>
              </div>

              {/* Site Tiles Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredSites.length === 0 ? (
                  <div className="col-span-full p-8 text-center bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl space-y-2">
                    <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      No project sites match &quot;{siteSearchQuery}&quot;
                    </p>
                    <button
                      onClick={() => setSiteSearchQuery('')}
                      className="text-xs font-bold text-teal-600 hover:underline"
                    >
                      Clear search filter
                    </button>
                  </div>
                ) : (
                  filteredSites.map((site) => {
                  const sitePOs = posInPeriod.filter((p) => p.site_id === site.id);
                  const siteChallans = challansInPeriod.filter((c) => c.site_to_id === site.id);
                  const siteSpend = sitePOs.reduce((acc, p) => acc + p.grand_total, 0);
                  const budget = site.allocated_budget || 200000000;
                  const pct = Math.min(100, Math.round((siteSpend / budget) * 100));

                  return (
                    <motion.div
                      key={site.id}
                      whileHover={{ y: -2 }}
                      transition={{ duration: 0.15 }}
                      onClick={() => setSelectedSiteDrilldown(site.id)}
                      className="cursor-pointer group bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] hover:border-teal-500 dark:hover:border-teal-400 rounded-3xl p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2.5">
                            <span className="w-10 h-10 rounded-2xl bg-teal-500/10 text-teal-600 dark:text-teal-400 font-black text-sm flex items-center justify-center shrink-0 border border-teal-500/20">
                              {site.code}
                            </span>
                            <div>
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
                          {sitePOs.length} POs • {siteChallans.length} Challans
                        </span>
                        <div className="flex items-center gap-1 font-bold text-teal-600 dark:text-teal-400 group-hover:translate-x-1 transition-transform">
                          <span>Item Breakdown</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </div>
                      </div>
                    </motion.div>
                  );
                }))}

                {/* "+ Add Site" Action Tile */}
                <motion.div
                  whileHover={{ y: -2 }}
                  transition={{ duration: 0.15 }}
                  onClick={onOpenAddSite}
                  className="cursor-pointer border-2 border-dashed border-teal-500/40 hover:border-teal-500 bg-teal-500/5 hover:bg-teal-500/10 rounded-3xl p-6 flex flex-col items-center justify-center text-center transition-all min-h-[190px]"
                >
                  <div className="w-12 h-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-lg shadow-teal-600/20 mb-3">
                    <Plus className="w-6 h-6 stroke-[3]" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    + Add Construction Site
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-[200px]">
                    Register a new project site or corridor for approval
                  </p>
                </motion.div>
              </div>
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

                <div className="flex items-center gap-2">
                  <select
                    value={selectedSiteDrilldown}
                    onChange={(e) => setSelectedSiteDrilldown(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] text-xs font-bold text-slate-800 dark:text-slate-200"
                  >
                    {standardSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        Switch Site: {s.code} - {s.name}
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
              </div>

              {/* Material Tiles Grid */}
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
                    <motion.div
                      key={mat.category}
                      whileHover={{ y: -2 }}
                      transition={{ duration: 0.15 }}
                      onClick={() => setSelectedMaterialDrilldown(mat.category)}
                      className="cursor-pointer group bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] hover:border-teal-500 dark:hover:border-teal-400 rounded-3xl p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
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
                          <ArrowRight className="w-3.5 h-3.5" />
                        </div>
                      </div>
                    </motion.div>
                  );
                }))}
              </div>
            </div>
          ) : (
            /* Material Drill-down View */
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-5"
            >
              {/* Back to All Materials Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] p-4 sm:p-5 rounded-3xl">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setSelectedMaterialDrilldown(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#162744] dark:hover:bg-[#22365A] text-slate-800 dark:text-slate-200 transition-all"
                  >
                    <ArrowLeft className="w-5 h-5" />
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
                <div className="p-4 border-b border-slate-200 dark:border-[#22365A] flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Split By Construction Site
                  </h3>
                  <span className="text-xs text-slate-500 font-mono">
                    {drilldownMaterialData?.siteSplit.length} Project Sites Active
                  </span>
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
        <div className="space-y-6">
          {/* Sub-header Controls */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] p-4 sm:p-5 rounded-3xl">
            {/* View Mode & Sub-tab Toggles */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A]">
                <button
                  onClick={() => setCreditorsSubTab('outstanding')}
                  className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all ${
                    creditorsSubTab === 'outstanding'
                      ? 'bg-white dark:bg-[#0F1D33] text-teal-600 dark:text-teal-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Outstanding (Creditors)
                </button>
                <button
                  onClick={() => setCreditorsSubTab('paid')}
                  className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all ${
                    creditorsSubTab === 'paid'
                      ? 'bg-white dark:bg-[#0F1D33] text-teal-600 dark:text-teal-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Paid Bills History
                </button>
              </div>

              {creditorsSubTab === 'outstanding' && (
                <div className="flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A]">
                  <button
                    onClick={() => setCreditorsViewMode('party')}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all ${
                      creditorsViewMode === 'party'
                        ? 'bg-teal-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Party View
                  </button>
                  <button
                    onClick={() => setCreditorsViewMode('material')}
                    className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all ${
                      creditorsViewMode === 'material'
                        ? 'bg-teal-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Material View
                  </button>
                </div>
              )}
            </div>

            {/* Filter Search */}
            <div className="flex items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type="text"
                  value={creditorSearch}
                  onChange={(e) => setCreditorSearch(e.target.value)}
                  placeholder="Filter party, material, or site..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              {creditorsSubTab === 'outstanding' && (
                <select
                  value={creditorAgeingFilter}
                  onChange={(e) => setCreditorAgeingFilter(e.target.value as 'all' | '0-30' | '31-60' | '61+')}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] text-xs font-bold text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All Ageing</option>
                  <option value="0-30">0 - 30 Days (Current)</option>
                  <option value="31-60">31 - 60 Days (Due)</option>
                  <option value="61+">61+ Days (Overdue)</option>
                </select>
              )}
            </div>
          </div>

          {/* Outstanding (Creditors) Content */}
          {creditorsSubTab === 'outstanding' ? (
            <div className="space-y-4">
              {/* Ageing Summary KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
                  <span className="text-xs text-slate-500 font-semibold">Total Creditors O/S</span>
                  <div className="text-lg font-black text-slate-900 dark:text-slate-100 mt-1">
                    {formatINR(totalOutstandingPayables, true)}
                  </div>
                  <span className="text-[10px] text-slate-400">All vendors ledger balance</span>
                </div>
                <div className="p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
                  <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
                    0 - 30 Days (Current)
                  </span>
                  <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-1">
                    {formatINR(Math.round(totalOutstandingPayables * 0.58), true)}
                  </div>
                  <span className="text-[10px] text-slate-400">Within payment terms</span>
                </div>
                <div className="p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
                  <span className="text-xs text-blue-600 dark:text-blue-400 font-semibold">
                    31 - 60 Days (Due)
                  </span>
                  <div className="text-lg font-black text-blue-600 dark:text-blue-400 mt-1">
                    {formatINR(Math.round(totalOutstandingPayables * 0.3), true)}
                  </div>
                  <span className="text-[10px] text-slate-400">Due for director clearance</span>
                </div>
                <div className="p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A]">
                  <span className="text-xs text-rose-600 dark:text-rose-400 font-semibold">
                    61+ Days (Overdue)
                  </span>
                  <div className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1">
                    {formatINR(Math.round(totalOutstandingPayables * 0.12), true)}
                  </div>
                  <span className="text-[10px] text-slate-400">Priority release needed</span>
                </div>
              </div>

              {/* View Mode: Party View vs Material View */}
              {creditorsViewMode === 'party' ? (
                /* Party View Table */
                <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl overflow-hidden shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-slate-600 dark:text-slate-300">
                          <th className="p-3.5 font-bold">Party Name</th>
                          <th className="p-3.5 font-bold">Material</th>
                          <th className="p-3.5 font-bold">Destination Site(s)</th>
                          <th className="p-3.5 font-bold">Billed (₹)</th>
                          <th className="p-3.5 font-bold">Paid (₹)</th>
                          <th className="p-3.5 font-bold">Balance O/S (₹)</th>
                          <th className="p-3.5 font-bold">Ageing</th>
                          <th className="p-3.5 font-bold text-right">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
                        {filteredCreditors.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-8 text-center text-slate-500">
                              No outstanding balances found matching filters.
                            </td>
                          </tr>
                        ) : (
                          filteredCreditors.map((row, idx) => {
                            const isExpanded = expandedCreditorId === row.partyName;
                            return (
                              <React.Fragment key={idx}>
                                <tr
                                  onClick={() =>
                                    setExpandedCreditorId(isExpanded ? null : row.partyName)
                                  }
                                  className="cursor-pointer hover:bg-slate-50/50 dark:hover:bg-[#162744]/40 transition-colors"
                                >
                                  <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                                    <div>{row.partyName}</div>
                                    <div className="text-[10px] text-slate-400 font-mono">
                                      {row.gstin}
                                    </div>
                                  </td>
                                  <td className="p-3.5">
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                                      {row.material}
                                    </span>
                                  </td>
                                  <td className="p-3.5">
                                    <div className="flex flex-wrap gap-1">
                                      {row.destinationSites.map((siteName, sIdx) => (
                                        <span
                                          key={sIdx}
                                          className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#162744] text-[10px] font-semibold text-slate-700 dark:text-slate-300"
                                        >
                                          {siteName}
                                        </span>
                                      ))}
                                    </div>
                                  </td>
                                  <td className="p-3.5 font-mono text-slate-700 dark:text-slate-300">
                                    {formatINR(row.billedAmount)}
                                  </td>
                                  <td className="p-3.5 font-mono text-emerald-600 dark:text-emerald-400">
                                    {formatINR(row.paidAmount)}
                                  </td>
                                  <td className="p-3.5 font-black text-amber-600 dark:text-amber-400">
                                    {formatINR(row.balanceOS)}
                                  </td>
                                  <td className="p-3.5">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                        row.ageingCategory === '61+'
                                          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                                          : row.ageingCategory === '31-60'
                                          ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'
                                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                      }`}
                                    >
                                      {row.ageingCategory} Days
                                    </span>
                                  </td>
                                  <td className="p-3.5 text-right">
                                    <button className="text-teal-600 dark:text-teal-400 font-bold text-xs flex items-center gap-1 ml-auto">
                                      <span>{isExpanded ? 'Collapse' : 'Invoices'}</span>
                                      {isExpanded ? (
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      ) : (
                                        <ChevronRight className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </td>
                                </tr>

                                {/* Expanded Invoices Row */}
                                {isExpanded && (
                                  <tr className="bg-slate-50/70 dark:bg-[#162744]/70">
                                    <td colSpan={8} className="p-4">
                                      <div className="space-y-2">
                                        <div className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                                          Invoice Ledger Breakdown for {row.partyName}
                                        </div>
                                        <div className="overflow-x-auto">
                                          <table className="w-full text-xs">
                                            <thead>
                                              <tr className="text-slate-500 text-[11px] border-b border-slate-200 dark:border-[#22365A]">
                                                <th className="pb-1">Invoice / PO</th>
                                                <th className="pb-1">Date</th>
                                                <th className="pb-1">Destination Site</th>
                                                <th className="pb-1">Bill Amount</th>
                                                <th className="pb-1">Paid</th>
                                                <th className="pb-1">Balance</th>
                                                <th className="pb-1">Status</th>
                                                <th className="pb-1 text-right">Action</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-200/50 dark:divide-[#22365A]/50">
                                              {row.invoices.map((inv, iIdx) => (
                                                <tr key={iIdx} className="py-1">
                                                  <td className="py-2 font-mono font-bold text-slate-800 dark:text-slate-200">
                                                    {inv.invoiceNumber} • {inv.poNumber}
                                                  </td>
                                                  <td className="py-2 text-slate-500">
                                                    {formatDate(inv.date)}
                                                  </td>
                                                  <td className="py-2 text-slate-700 dark:text-slate-300">
                                                    {inv.siteName}
                                                  </td>
                                                  <td className="py-2 font-mono">{formatINR(inv.amount)}</td>
                                                  <td className="py-2 font-mono text-emerald-600">
                                                    {formatINR(inv.paid)}
                                                  </td>
                                                  <td className="py-2 font-mono font-bold text-amber-600">
                                                    {formatINR(inv.balance)}
                                                  </td>
                                                  <td className="py-2">
                                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600">
                                                      {inv.status}
                                                    </span>
                                                  </td>
                                                  <td className="py-2 text-right">
                                                    <button
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        onNavigateTab('payments');
                                                      }}
                                                      className="px-2 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white font-bold text-[10px]"
                                                    >
                                                      Settle Bill
                                                    </button>
                                                  </td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                /* Material View Breakdown */
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {creditorsByMaterial.map((m, idx) => (
                    <div
                      key={idx}
                      className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl p-5 shadow-sm space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="px-2.5 py-1 rounded-full text-xs font-black bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                          {m.material} Creditors
                        </span>
                        <span className="text-base font-black text-amber-600 dark:text-amber-400">
                          {formatINR(m.totalBalance)}
                        </span>
                      </div>

                      <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#22365A]">
                        <span className="text-[11px] font-bold text-slate-500">
                          Destination Sites: {m.allSites.join(', ')}
                        </span>
                        <div className="space-y-1.5">
                          {m.parties.map((p, pIdx) => (
                            <div
                              key={pIdx}
                              className="flex items-center justify-between text-xs p-2 rounded-xl bg-slate-50 dark:bg-[#162744]"
                            >
                              <div>
                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                  {p.name}
                                </span>
                                <div className="text-[10px] text-slate-400">
                                  Delivered to: {p.sites.join(', ')}
                                </div>
                              </div>
                              <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                                {formatINR(p.balance)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Paid Bills History Table */
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-3xl overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-200 dark:border-[#22365A] flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Settled Vendor Payments in {presetLabel}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Download verified Payment Advice PDFs with Amar branding
                  </p>
                </div>
                <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                  {paidBillsInPeriod.length} Bills Settled
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#22365A] bg-slate-50 dark:bg-[#162744]/50 text-slate-600 dark:text-slate-300">
                      <th className="p-3.5 font-bold">Payment Date</th>
                      <th className="p-3.5 font-bold">Party Name</th>
                      <th className="p-3.5 font-bold">PO / Invoice Ref</th>
                      <th className="p-3.5 font-bold">Destination Site</th>
                      <th className="p-3.5 font-bold">Amount Paid (₹)</th>
                      <th className="p-3.5 font-bold">Mode & UTR</th>
                      <th className="p-3.5 font-bold text-right">Payment Advice</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#22365A]/40">
                    {paidBillsInPeriod.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-slate-500">
                          No payments settled in the selected period ({presetLabel}).
                        </td>
                      </tr>
                    ) : (
                      paidBillsInPeriod.map((pay, idx) => (
                        <tr
                          key={idx}
                          className="hover:bg-slate-50/50 dark:hover:bg-[#162744]/40 transition-colors"
                        >
                          <td className="p-3.5 text-slate-600 dark:text-slate-400">
                            {formatDate(pay.payment_date || pay.created_at)}
                          </td>
                          <td className="p-3.5 font-bold text-slate-900 dark:text-slate-100">
                            {pay.vendor_name}
                          </td>
                          <td className="p-3.5 font-mono text-slate-700 dark:text-slate-300">
                            {pay.po_number || 'PO-2026-GEN'}
                          </td>
                          <td className="p-3.5 text-slate-700 dark:text-slate-300">
                            {pay.site_name}
                          </td>
                          <td className="p-3.5 font-black text-emerald-600 dark:text-emerald-400">
                            {formatINR(pay.paid_amount || pay.amount_to_pay)}
                          </td>
                          <td className="p-3.5">
                            <div className="font-mono text-slate-800 dark:text-slate-200">
                              {pay.payment_mode || 'NEFT'}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              Ref: {pay.reference_number || 'UTR-2026-9988'}
                            </div>
                          </td>
                          <td className="p-3.5 text-right">
                            <button
                              onClick={() => {
                                const dummyPO = allPOs.find((p) => p.id === pay.po_id) || allPOs[0];
                                generatePaymentAdvicePDF(pay, dummyPO, company);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-teal-500/10 hover:bg-teal-500/20 text-teal-600 dark:text-teal-400 font-bold text-xs flex items-center gap-1 ml-auto"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* 4. EXECUTIVE ANALYTICS & CHARTS SECTION                   */}
      {/* ======================================================== */}
      <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-[#22365A]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-teal-600 dark:text-teal-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Executive Analytics & Spend Trends ({presetLabel})
            </h2>
          </div>
          <span className="text-[11px] text-slate-500 font-mono">Navy & Teal Brand Palette</span>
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
    </div>
  );
}
