'use client';

import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LanguageProvider, useLanguage } from '@/context/LanguageContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { RealtimeProvider, useRealtime } from '@/context/RealtimeContext';
import { Navbar } from '@/components/layout/Navbar';
import { BottomNav, ActiveTab } from '@/components/layout/BottomNav';
import { DirectorApprovalPopup } from '@/components/layout/DirectorApprovalPopup';
import { OwnerDashboard } from '@/components/dashboard/OwnerDashboard';
import { RequirementForm } from '@/components/requirement/RequirementForm';
import { RequirementList } from '@/components/requirement/RequirementList';
import { POCreateForm } from '@/components/po/POCreateForm';
import { POList } from '@/components/po/POList';
import { GRNCreateForm } from '@/components/grn/GRNCreateForm';
import { GRNList } from '@/components/grn/GRNList';
import { PaymentTaskQueue } from '@/components/payment/PaymentTaskQueue';
import { AdvancePaymentModal } from '@/components/payment/AdvancePaymentModal';
import { ConsumptionModule } from '@/components/dashboard/ConsumptionModule';
import { AdminSettingsModal } from '@/components/admin/AdminSettingsModal';
import { AuditLogDrawer } from '@/components/audit/AuditLogDrawer';
import { offlineSyncManager } from '@/lib/offline-sync';
import { dbStore } from '@/lib/db-store';
import { SiteRequirement, PurchaseOrder, PaymentRecord } from '@/types';
import {
  Plus,
  ArrowLeft,
  WifiOff,
  RefreshCw,
  HardHat,
  FileSpreadsheet,
  Truck,
  CreditCard,
  ClipboardList,
} from 'lucide-react';

function AppContent() {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const {
    activePopupItem,
    popupType,
    dismissPopup,
    openPopupForRequirement,
    openPopupForPayment,
  } = useRealtime();

  // Navigation state
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [selectedSiteId, setSelectedSiteId] = useState<string>('all');

  // Sub-views (create mode toggles)
  const [isCreatingRequirement, setIsCreatingRequirement] = useState(false);
  const [isCreatingPO, setIsCreatingPO] = useState(false);
  const [isCreatingGRN, setIsCreatingGRN] = useState(false);

  // Cross-reference source selections
  const [sourceRequirementForPO, setSourceRequirementForPO] = useState<SiteRequirement | null>(null);
  const [preselectedPOForGRN, setPreselectedPOForGRN] = useState<PurchaseOrder | null>(null);
  const [advanceModalReq, setAdvanceModalReq] = useState<SiteRequirement | null>(null);

  // Admin and Audit Modals
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [auditTarget, setAuditTarget] = useState<{ type?: string; id?: string } | null>(null);

  // Offline detection
  const [isOnline, setIsOnline] = useState(true);
  const [storeVersion, setStoreVersion] = useState(0);

  useEffect(() => {
    setIsOnline(offlineSyncManager.isOnline());
    const unsubOnline = offlineSyncManager.subscribe((online) => setIsOnline(online));
    const unsubStore = dbStore.subscribe(() => setStoreVersion((v) => v + 1));
    return () => {
      unsubOnline();
      unsubStore();
    };
  }, []);

  // Handlers
  const handleOpenCreatePO = (req?: SiteRequirement) => {
    setSourceRequirementForPO(req || null);
    setIsCreatingPO(true);
    setActiveTab('pos');
  };

  const handleOpenCreateGRN = (po?: PurchaseOrder) => {
    setPreselectedPOForGRN(po || null);
    setIsCreatingGRN(true);
    setActiveTab('grn');
  };

  const handleOpenAdvanceModal = (req: SiteRequirement) => {
    setAdvanceModalReq(req);
  };

  const handleOpenAudit = (entityType: string, entityId: string) => {
    setAuditTarget({ type: entityType, id: entityId });
  };

  // Re-calculate badges
  const pendingReqsCount = dbStore.getRequirements().filter((r) => r.status === 'Submitted').length;
  const pendingPaysCount = dbStore.getPayments().filter((p) => p.status === 'Pending' || p.status === 'Approved').length;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-200">
      {/* Top Navigation */}
      <Navbar onOpenAdmin={() => setShowAdminModal(true)} />

      {/* Offline Alert Banner */}
      {!isOnline && (
        <div className="bg-rose-950/80 border-b border-rose-800 px-4 py-2 text-rose-300 text-xs font-semibold flex items-center justify-center gap-2 animate-pulse">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            You are currently offline. Any requirement or GRN submissions will be safely queued
            locally and synced once reconnected.
          </span>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-24">
        {/* TAB 1: OWNER DASHBOARD */}
        {activeTab === 'dashboard' && (
          <OwnerDashboard
            selectedSiteId={selectedSiteId}
            onSelectSite={setSelectedSiteId}
            onOpenAddSite={() => setShowAdminModal(true)}
            onNavigateTab={setActiveTab}
            onOpenRequirementPopup={openPopupForRequirement}
            onOpenPaymentPopup={openPopupForPayment}
          />
        )}

        {/* TAB 2: SITE MATERIAL REQUIREMENTS */}
        {activeTab === 'requirements' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                  {t('nav_requirements')}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Site Engineer Requisitions & Approvals
                </p>
              </div>

              <button
                onClick={() => setIsCreatingRequirement(!isCreatingRequirement)}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-amber-500/20 transition-all min-h-[40px] active:scale-95"
              >
                {isCreatingRequirement ? (
                  <>
                    <ArrowLeft className="w-4 h-4" />
                    <span>View List</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>{t('new_requirement')}</span>
                  </>
                )}
              </button>
            </div>

            {isCreatingRequirement ? (
              <RequirementForm
                preselectedSiteId={selectedSiteId !== 'all' ? selectedSiteId : undefined}
                onSuccess={() => setIsCreatingRequirement(false)}
              />
            ) : (
              <RequirementList
                onOpenAudit={handleOpenAudit}
                onCreatePO={handleOpenCreatePO}
                onOpenAdvanceModal={handleOpenAdvanceModal}
                selectedSiteId={selectedSiteId}
              />
            )}
          </div>
        )}

        {/* TAB 3: PURCHASE ORDERS (PO) */}
        {activeTab === 'pos' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                  {t('nav_pos')}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Authorised Purchase Orders • Multi-item Carts & PDF Generation
                </p>
              </div>

              {(currentUser.role === 'purchaser' || currentUser.role === 'director') && (
                <button
                  onClick={() => {
                    setSourceRequirementForPO(null);
                    setIsCreatingPO(!isCreatingPO);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-amber-500/20 transition-all min-h-[40px] active:scale-95"
                >
                  {isCreatingPO ? (
                    <>
                      <ArrowLeft className="w-4 h-4" />
                      <span>View Orders</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>{t('create_po')}</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {isCreatingPO ? (
              <POCreateForm
                sourceRequirement={sourceRequirementForPO}
                onSuccess={() => setIsCreatingPO(false)}
                onCancel={() => setIsCreatingPO(false)}
              />
            ) : (
              <POList
                onOpenAudit={handleOpenAudit}
                selectedSiteId={selectedSiteId}
                onSelectPOForGRN={handleOpenCreateGRN}
              />
            )}
          </div>
        )}

        {/* TAB 4: GOODS RECEIPT NOTE (GRN) */}
        {activeTab === 'grn' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                  {t('nav_grn')}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Site Delivery Verification • Vehicle & Lot Tracking
                </p>
              </div>

              <button
                onClick={() => {
                  setPreselectedPOForGRN(null);
                  setIsCreatingGRN(!isCreatingGRN);
                }}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-amber-500/20 transition-all min-h-[40px] active:scale-95"
              >
                {isCreatingGRN ? (
                  <>
                    <ArrowLeft className="w-4 h-4" />
                    <span>View GRN List</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>{t('create_grn')}</span>
                  </>
                )}
              </button>
            </div>

            {isCreatingGRN ? (
              <GRNCreateForm
                preselectedPO={preselectedPOForGRN}
                onSuccess={() => setIsCreatingGRN(false)}
                onCancel={() => setIsCreatingGRN(false)}
              />
            ) : (
              <GRNList onOpenAudit={handleOpenAudit} selectedSiteId={selectedSiteId} />
            )}
          </div>
        )}

        {/* TAB 5: PAYMENTS & 3-WAY MATCH */}
        {activeTab === 'payments' && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
              <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                {t('nav_payments')} & 3-Way Match Verification
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Purchase Order vs Delivered GRN vs Vendor Challan Bill
              </p>
            </div>

            <PaymentTaskQueue
              onOpenAudit={handleOpenAudit}
              selectedSiteId={selectedSiteId}
            />
          </div>
        )}

        {/* TAB 6: CONSUMPTION & STOCK */}
        {activeTab === 'consumption' && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
              <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                {t('nav_consumption')}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Stock Balances, Equipment Diesel Logs & Site Budget Realisation
              </p>
            </div>

            <ConsumptionModule selectedSiteId={selectedSiteId} />
          </div>
        )}
      </main>

      {/* Floating Action Button (FAB) on Mobile */}
      {!isCreatingRequirement && !isCreatingPO && !isCreatingGRN && (
        <div className="fixed bottom-20 right-4 sm:hidden z-30">
          {activeTab === 'requirements' && (
            <button
              onClick={() => setIsCreatingRequirement(true)}
              className="flex items-center gap-2 px-4 py-3 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-2xl shadow-amber-500/40 active:scale-95 transition-all"
            >
              <Plus className="w-5 h-5 stroke-[2.5]" />
              <span>{t('new_requirement')}</span>
            </button>
          )}

          {activeTab === 'pos' && (currentUser.role === 'purchaser' || currentUser.role === 'director') && (
            <button
              onClick={() => {
                setSourceRequirementForPO(null);
                setIsCreatingPO(true);
              }}
              className="flex items-center gap-2 px-4 py-3 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-2xl shadow-amber-500/40 active:scale-95 transition-all"
            >
              <Plus className="w-5 h-5 stroke-[2.5]" />
              <span>{t('create_po')}</span>
            </button>
          )}

          {activeTab === 'grn' && (
            <button
              onClick={() => {
                setPreselectedPOForGRN(null);
                setIsCreatingGRN(true);
              }}
              className="flex items-center gap-2 px-4 py-3 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-2xl shadow-amber-500/40 active:scale-95 transition-all"
            >
              <Plus className="w-5 h-5 stroke-[2.5]" />
              <span>{t('create_grn')}</span>
            </button>
          )}
        </div>
      )}

      {/* Global Modals & Drawers */}

      {/* Real-Time Director Approval Pop-up */}
      <DirectorApprovalPopup
        item={activePopupItem}
        type={popupType}
        onDismiss={dismissPopup}
      />

      {/* Advance Payment Modal */}
      {advanceModalReq && (
        <AdvancePaymentModal
          requirement={advanceModalReq}
          onClose={() => setAdvanceModalReq(null)}
          onSuccess={() => setAdvanceModalReq(null)}
        />
      )}

      {/* Admin Settings Modal */}
      <AdminSettingsModal
        isOpen={showAdminModal}
        onClose={() => setShowAdminModal(false)}
      />

      {/* Immutable Audit Log Drawer */}
      <AuditLogDrawer
        isOpen={!!auditTarget}
        onClose={() => setAuditTarget(null)}
        entityType={auditTarget?.type}
        entityId={auditTarget?.id}
      />

      {/* Mobile Bottom Thumb Navigation */}
      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          setIsCreatingRequirement(false);
          setIsCreatingPO(false);
          setIsCreatingGRN(false);
        }}
        pendingRequirementsCount={pendingReqsCount}
        pendingPaymentsCount={pendingPaysCount}
      />
    </div>
  );
}

export default function Home() {
  return (
    <AuthProvider>
      <LanguageProvider>
        <ThemeProvider>
          <RealtimeProvider>
            <AppContent />
          </RealtimeProvider>
        </ThemeProvider>
      </LanguageProvider>
    </AuthProvider>
  );
}
