'use client';

import React from 'react';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { SiteSwitcherBar } from './SiteSwitcherBar';
import { OwnerKPISection } from './OwnerKPISection';
import { OwnerChartsSection } from './OwnerChartsSection';
import { PendingApprovalsWidget } from './PendingApprovalsWidget';
import { ConsumptionModule } from './ConsumptionModule';
import { ExportToolbar } from './ExportToolbar';
import { SiteRequirement, PaymentRecord } from '@/types';
import { ActiveTab } from '../layout/BottomNav';

interface OwnerDashboardProps {
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
  onOpenAddSite: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenRequirementPopup: (req: SiteRequirement) => void;
  onOpenPaymentPopup: (pay: PaymentRecord) => void;
}

export function OwnerDashboard({
  selectedSiteId,
  onSelectSite,
  onOpenAddSite,
  onNavigateTab,
  onOpenRequirementPopup,
  onOpenPaymentPopup,
}: OwnerDashboardProps) {
  const { t } = useLanguage();
  const sites = dbStore.getSites();

  // Metrics
  const requirements = dbStore.getRequirements(selectedSiteId);
  const pendingApprovalsCount = requirements.filter((r) => r.status === 'Submitted').length;

  const pos = dbStore.getPOs(selectedSiteId);
  const activePOsCount = pos.filter((p) => p.status === 'Issued' || p.status === 'Partially Received').length;

  const grns = dbStore.getGRNs(selectedSiteId);
  const materialValueReceived = pos.reduce((acc, p) => {
    if (p.status === 'Received') return acc + p.grand_total;
    if (p.status === 'Partially Received') return acc + Math.round(p.grand_total * 0.5);
    return acc;
  }, 0);

  const payments = dbStore.getPayments(selectedSiteId);
  const pendingPayablesAmount = payments
    .filter((p) => p.status === 'Pending' || p.status === 'Approved')
    .reduce((acc, p) => acc + p.amount_to_pay, 0);

  const dieselLogs = dbStore.getDieselLogs(selectedSiteId);
  const dieselConsumptionLitres = dieselLogs.reduce((acc, d) => acc + d.litres_filled, 0);

  return (
    <div className="space-y-6 pb-12">
      {/* Top Site Switcher Bar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
            Site Selector (Live Sync)
          </h2>
          <ExportToolbar selectedSiteId={selectedSiteId} />
        </div>
        <SiteSwitcherBar
          sites={sites}
          selectedSiteId={selectedSiteId}
          onSelectSite={onSelectSite}
          onAddSite={onOpenAddSite}
        />
      </div>

      {/* KPI Section */}
      <OwnerKPISection
        pendingApprovalsCount={pendingApprovalsCount}
        activePOsCount={activePOsCount}
        materialValueReceived={materialValueReceived}
        pendingPayablesAmount={pendingPayablesAmount}
        dieselConsumptionLitres={dieselConsumptionLitres}
        onNavigateTab={(tab) => onNavigateTab(tab)}
      />

      {/* Urgent Approvals Action Widget */}
      <PendingApprovalsWidget
        onOpenRequirement={onOpenRequirementPopup}
        onOpenPayment={onOpenPaymentPopup}
        selectedSiteId={selectedSiteId}
      />

      {/* Charts Section */}
      <div className="space-y-2">
        <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
          Executive Analytics & Spend Intelligence
        </h2>
        <OwnerChartsSection />
      </div>

      {/* Consumption & Stock Section */}
      <div className="space-y-2">
        <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
          Site Inventory & Fuel Consumption
        </h2>
        <ConsumptionModule selectedSiteId={selectedSiteId} />
      </div>
    </div>
  );
}

