'use client';

import { isViewOnly } from '@/lib/view-only';
import type { VehicleRestLine } from '@/lib/stock-issue';
import React, { useState, useEffect, useSyncExternalStore, useRef, useCallback, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { LanguageProvider, useLanguage } from '@/context/LanguageContext';
import { RealtimeProvider, useRealtime } from '@/context/RealtimeContext';
import { CompanyProvider } from '@/context/CompanyContext';
import { PeriodFilterProvider } from '@/context/PeriodFilterContext';
import { ToastProvider, useToast } from '@/context/ToastContext';
import { LightboxProvider } from '@/context/LightboxContext';
import { DeletingBanner, StockCountBanner } from '@/components/common/DeleteEntry';
import { NotSavedBanner } from '@/components/common/NotSavedBanner';
import { DiscardConfirmHost } from '@/components/common/DiscardConfirmHost';
import { installEnterMovesOn } from '@/lib/keyboard-entry';
import { StorageFullBanner } from '@/components/common/StorageFullBanner';
import { HeadOfficeStockCard } from '@/components/dashboard/HeadOfficeStockCard';
import { SCREENS, keepScreensForOffline } from '@/lib/offline-screens';
import { Navbar } from '@/components/layout/Navbar';
import { BottomNav, ActiveTab, PhoneSectionSwitch, phoneNavEntries, storedAccount, tabsForAccount } from '@/components/layout/BottomNav';
import { StockPage } from '@/components/stock/StockPage';
import { poRaisedToast } from '@/lib/po-drafts';
import { OPEN_TAB_EVENT } from '@/lib/open-tab';
import { RAISE_REQUIREMENT_EVENT, type RequirementPrefill } from '@/lib/restock';
import {
  resolveTabForRole,
  getDefaultTabForRole,
  buildTabUrl,
} from '@/lib/tab-navigation';

const TabLoader = () => (
  <div className="py-12 flex items-center justify-center text-xs font-medium text-slate-500 dark:text-slate-400">
    Loading view...
  </div>
);

const GlobalSearchModal = dynamic(
  SCREENS.GlobalSearchModal,
  { ssr: false }
);
const DirectorApprovalPopup = dynamic(
  SCREENS.DirectorApprovalPopup,
  { ssr: false }
);
const LifecycleScreen = dynamic(
  SCREENS.LifecycleScreen,
  { ssr: false, loading: TabLoader }
);
const ChecksScreen = dynamic(
  SCREENS.ChecksScreen,
  { ssr: false, loading: TabLoader }
);
const ExploreScreen = dynamic(
  SCREENS.ExploreScreen,
  { ssr: false, loading: TabLoader }
);
const DirectorHome = dynamic(
  SCREENS.DirectorHome,
  { ssr: false, loading: TabLoader }
);
const OwnerDashboard = dynamic(
  SCREENS.OwnerDashboard,
  { ssr: false, loading: TabLoader }
);
const UserApprovalsView = dynamic(
  SCREENS.UserApprovalsView,
  { ssr: false, loading: TabLoader }
);
const RequirementForm = dynamic(
  SCREENS.RequirementForm,
  { ssr: false, loading: TabLoader }
);
const RequirementList = dynamic(
  SCREENS.RequirementList,
  { ssr: false, loading: TabLoader }
);
const NewPurchaseOrder = dynamic(
  SCREENS.NewPurchaseOrder,
  { ssr: false, loading: TabLoader }
);
const POList = dynamic(
  SCREENS.POList,
  { ssr: false, loading: TabLoader }
);
const GRNList = dynamic(
  SCREENS.GRNList,
  { ssr: false, loading: TabLoader }
);
const ChallanList = dynamic(
  SCREENS.ChallanList,
  { ssr: false, loading: TabLoader }
);
const ChallanReceiveView = dynamic(
  SCREENS.ChallanReceiveView,
  { ssr: false }
);

const ChallanDeliveryView = dynamic(
  SCREENS.ChallanDeliveryView,
  { ssr: false, loading: TabLoader }
);
const POOutstandingView = dynamic(
  SCREENS.POOutstandingView,
  { ssr: false, loading: TabLoader }
);
const InvoiceUploadModal = dynamic(
  SCREENS.InvoiceUploadModal,
  { ssr: false }
);
const InvoiceUploadPanel = dynamic(
  SCREENS.InvoiceUploadPanel,
  { ssr: false, loading: TabLoader }
);
const PurchaseReturnModal = dynamic(
  SCREENS.PurchaseReturnModal,
  { ssr: false }
);
const PaymentTaskQueue = dynamic(
  SCREENS.PaymentTaskQueue,
  { ssr: false, loading: TabLoader }
);
const AdminSettingsModal = dynamic(
  SCREENS.AdminSettingsModal,
  { ssr: false }
);
const LoginModal = dynamic(
  SCREENS.LoginModal,
  { ssr: false }
);
const ImageLightboxModal = dynamic(
  SCREENS.ImageLightboxModal,
  { ssr: false }
);
const AuditLogDrawer = dynamic(
  SCREENS.AuditLogDrawer,
  { ssr: false }
);
import { offlineSyncManager } from '@/lib/offline-sync';
import { useModalDismiss } from '@/lib/modal-stack';
import { dbStore } from '@/lib/db-store';
import { notificationTarget } from '@/lib/notification-links';
import type { AppNotification } from '@/context/RealtimeContext';
import { waitsForVerifier } from '@/lib/grn-verify';
import { getTabBadges } from '@/lib/badges';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { canCreatePO, canDispatchChallan } from '@/lib/access-scope';
import { SiteMoveRedirect } from '@/components/layout/SiteMoveRedirect';
import { initFirebaseBrowser } from '@/lib/firebase';
import { SiteRequirement, PurchaseOrder } from '@/types';
import {
  Plus,
  ArrowLeft,
  WifiOff,
  RefreshCw,
} from 'lucide-react';

function AppContent() {
  const { currentUser, isLoggedIn } = useAuth();
  const router = useRouter();
  const { t } = useLanguage();
  const { showToast } = useToast();
  const {
    activePopupItem,
    popupType,
    dismissPopup,
    openPopupForPayment,
    offlineQueueCount,
    isSyncing,
    syncNow,
    markAsRead,
    onNotificationArrival,
  } = useRealtime();

  // Navigation state (URL-synced via ?tab=...)
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const prevRoleRef = useRef(currentUser.role);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  const navigateToTab = useCallback(
    (nextTab: ActiveTab, options?: { replace?: boolean }) => {
      const safeTab = resolveTabForRole(nextTab, currentUser.role, storedAccount({ id: currentUser.id, role: currentUser.role }));
      setActiveTab(safeTab);
      if (typeof window !== 'undefined') {
        const nextUrl = buildTabUrl(window.location.href, safeTab);
        const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (nextUrl !== currentUrl) {
          if (options?.replace) {
            window.history.replaceState({ tab: safeTab }, '', nextUrl);
          } else {
            window.history.pushState({ tab: safeTab }, '', nextUrl);
          }
        }
      }
    },
    [currentUser.id, currentUser.role]
  );

  // Sync browser Back/Forward navigation with ?tab=...
  useEffect(() => {
    const handlePopState = () => {
      const urlTab = new URLSearchParams(window.location.search).get('tab');
      const resolved = resolveTabForRole(urlTab, currentUser.role, storedAccount({ id: currentUser.id, role: currentUser.role }));
      setActiveTab(resolved);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentUser.id, currentUser.role]);
  // "View stock" and other links inside a screen open a tab as its button would (client 11 Dec, item 2.5)
  useEffect(() => {
    const handleOpenTab = (e: Event) => {
      const tab = (e as CustomEvent<string>).detail;
      if (!tab) return;
      navigateToTab(tab as ActiveTab);
      // The link sits low on its screen (Home's stock card): the new tab opens at its top, not partway down
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    };
    window.addEventListener(OPEN_TAB_EVENT, handleOpenTab);
    return () => window.removeEventListener(OPEN_TAB_EVENT, handleOpenTab);
  }, [navigateToTab]);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('all');
  const [highlightedPOId, setHighlightedPOId] = useState<string | null>(null);
  // A requirement for the Requests tab to open (from a notification or the dashboard's pending list)
  const [focusRequirementId, setFocusRequirementId] = useState<string | null>(null);
  const clearFocusRequirement = useCallback(() => setFocusRequirementId(null), []);
  // A payment notification opens its payment task on the Payments tab
  const [focusPaymentId, setFocusPaymentId] = useState<string | null>(null);
  const clearFocusPayment = useCallback(() => setFocusPaymentId(null), []);
  // A PO or challan waiting to be received (GRN tab), and a challan (Challan tab), brought into view from a notice
  const [focusReceiveId, setFocusReceiveId] = useState<string | null>(null);
  const clearFocusReceive = useCallback(() => setFocusReceiveId(null), []);
  const [focusChallanId, setFocusChallanId] = useState<string | null>(null);
  const clearFocusChallan = useCallback(() => setFocusChallanId(null), []);

  // Sub-views (create mode toggles)
  const [isCreatingRequirement, setIsCreatingRequirement] = useState(false);
  // A requirement started from a low stock item on the Stock page (enhancement 4)
  const [requirementPrefill, setRequirementPrefill] = useState<{ prefill: RequirementPrefill; at: number } | null>(null);
  // "Raise requirement" on a low stock item opens the requirement form with the item typed in (enhancement 4)
  useEffect(() => {
    const handleRaise = (e: Event) => {
      const prefill = (e as CustomEvent<RequirementPrefill>).detail;
      if (!prefill) return;
      navigateToTab('requirements');
      setRequirementPrefill({ prefill, at: Date.now() });
      setIsCreatingRequirement(true);
      requestAnimationFrame(() => window.scrollTo({ top: 0 }));
    };
    window.addEventListener(RAISE_REQUIREMENT_EVENT, handleRaise);
    return () => window.removeEventListener(RAISE_REQUIREMENT_EVENT, handleRaise);
  }, [navigateToTab]);
  const [isCreatingPO, setIsCreatingPO] = useState(false);
  const [isCreatingGRN, setIsCreatingGRN] = useState(false);
  const [isCreatingChallan, setIsCreatingChallan] = useState(false);
  const [isMergingChallan, setIsMergingChallan] = useState(false);

  // Cross-reference source selections
  const [sourceRequirementForPO, setSourceRequirementForPO] = useState<SiteRequirement | null>(null);
  // "Raise PO for the rest" of one vehicle in Issue from stock (Karan, 17 Dec): that vehicle's lines only
  const [vehicleRestForPO, setVehicleRestForPO] = useState<{ requirementId: string; lines: VehicleRestLine[] } | null>(null);
  const [preselectedPOForGRN, setPreselectedPOForGRN] = useState<PurchaseOrder | null>(null);

  // Invoice & Purchase Return Modals
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [preselectedPOForInvoice, setPreselectedPOForInvoice] = useState<string | undefined>(undefined);
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [preselectedPOForReturn, setPreselectedPOForReturn] = useState<string | undefined>(undefined);
  // The delivery the goods came on, when the return is started from a challan or a GRN
  const [returnSource, setReturnSource] = useState<{ challanId?: string; grnId?: string }>({});

  // Sub-view toggles for PO and GRN desks
  const [poSubView, setPoSubView] = useState<'list' | 'outstanding'>('list');
  const [grnSubView, setGrnSubView] = useState<'deliveries' | 'outstanding'>('deliveries');

  // Admin, Search and Audit Modals
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [auditTarget, setAuditTarget] = useState<{ type?: string; id?: string } | null>(null);

  // Enter in a box moves to the next box and never submits: saving takes a click (client 15 Dec, item 6)
  useEffect(() => installEnterMovesOn(), []);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  // Global dismiss on Escape and Browser Back for sub-views and overlays
  useModalDismiss({
    isOpen: isCreatingRequirement,
    onDismiss: () => setIsCreatingRequirement(false),
    modalId: 'create-requirement-subview',
    priority: 5,
  });

  useModalDismiss({
    isOpen: isCreatingPO,
    onDismiss: () => {
      setIsCreatingPO(false);
      setSourceRequirementForPO(null);
    },
    modalId: 'create-po-subview',
    priority: 5,
  });

  useModalDismiss({
    isOpen: isCreatingGRN,
    onDismiss: () => {
      setIsCreatingGRN(false);
      setPreselectedPOForGRN(null);
    },
    modalId: 'create-grn-subview',
    priority: 5,
  });

  useModalDismiss({
    isOpen: poSubView === 'outstanding',
    onDismiss: () => setPoSubView('list'),
    modalId: 'po-outstanding-subview',
    priority: 4,
  });

  useModalDismiss({
    isOpen: grnSubView === 'outstanding',
    onDismiss: () => setGrnSubView('deliveries'),
    modalId: 'grn-outstanding-subview',
    priority: 4,
  });

  useModalDismiss({
    isOpen: showAdminModal,
    onDismiss: () => setShowAdminModal(false),
    modalId: 'admin-modal',
    priority: 10,
  });

  useModalDismiss({
    isOpen: Boolean(auditTarget),
    onDismiss: () => setAuditTarget(null),
    modalId: 'audit-target-modal',
    priority: 15,
  });

  useModalDismiss({
    isOpen: isInvoiceModalOpen,
    onDismiss: () => {
      setIsInvoiceModalOpen(false);
      setPreselectedPOForInvoice(undefined);
    },
    modalId: 'invoice-modal',
    priority: 10,
  });

  useModalDismiss({
    isOpen: isReturnModalOpen,
    onDismiss: () => {
      setIsReturnModalOpen(false);
      setPreselectedPOForReturn(undefined);
    },
    modalId: 'return-modal',
    priority: 10,
  });

  // Offline detection
  const [isOnline, setIsOnline] = useState(true);
  const [_storeVersion, setStoreVersion] = useState(0);

  useEffect(() => {
    const syncOnline = setTimeout(() => setIsOnline(offlineSyncManager.isOnline()), 0);
    const unsubOnline = offlineSyncManager.subscribe((online) => setIsOnline(online));
    const unsubStore = dbStore.subscribe(() => setStoreVersion((v) => v + 1));

    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    void initFirebaseBrowser();

    return () => {
      clearTimeout(syncOnline);
      unsubOnline();
      unsubStore();
    };
  }, []);

  // Every screen this account can open is fetched once online, so a tab not opened before opens with no signal too
  useEffect(() => {
    if (!mounted || !isLoggedIn) return;
    return keepScreensForOffline(tabsForAccount(currentUser.role, storedAccount({ id: currentUser.id, role: currentUser.role })));
  }, [mounted, isLoggedIn, currentUser.id, currentUser.role]);

  // Redirect unauthenticated users to /login
  useEffect(() => {
    if (mounted && !isLoggedIn) {
      router.replace('/login');
    }
  }, [mounted, isLoggedIn, router]);

  // Sync active tab with URL (?tab=...) on initial load and when user role changes
  useEffect(() => {
    if (!isLoggedIn) return;
    const t = setTimeout(() => {
      const urlTab =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('tab')
          : null;
      const roleChanged = prevRoleRef.current !== currentUser.role;
      prevRoleRef.current = currentUser.role;

      const targetTab = roleChanged
        ? getDefaultTabForRole(currentUser.role)
        : resolveTabForRole(urlTab, currentUser.role, storedAccount({ id: currentUser.id, role: currentUser.role }));

      navigateToTab(targetTab, { replace: !roleChanged });

      if (currentUser.role === 'site_engineer' && currentUser.site_id) {
        setSelectedSiteId(currentUser.site_id);
      }
      setIsCreatingRequirement(false);
      setIsCreatingPO(false);
      setIsCreatingGRN(false);
    }, 0);
    return () => clearTimeout(t);
  }, [isLoggedIn, currentUser.id, currentUser.role, currentUser.site_id, navigateToTab]);

  // Handlers
  const handleOpenCreatePO = (req?: SiteRequirement, vehicleRest?: VehicleRestLine[]) => {
    setSourceRequirementForPO(req || null);
    setVehicleRestForPO(req && vehicleRest && vehicleRest.length > 0 ? { requirementId: req.id, lines: vehicleRest } : null);
    setIsCreatingPO(true);
    navigateToTab('pos');
  };

  const handleOpenCreateGRN = (po?: PurchaseOrder) => {
    setPreselectedPOForGRN(po || null);
    navigateToTab('challan');
  };

  // The Auditor sees a requirement or a PO on its Lifecycle tab
  const [lifecycleOf, setLifecycleOf] = useState<{ id: string; visit: number }>();
  const openLifecycle = useCallback(
    (id: string) => {
      setLifecycleOf((held) => ({ id, visit: (held?.visit ?? 0) + 1 }));
      navigateToTab('lifecycle');
    },
    [navigateToTab]
  );
  const handleNavigateToPO = (poId: string) => {
    navigateToTab('pos');
    setPoSubView('list');
    setIsCreatingPO(false);
    setHighlightedPOId(poId);
  };

  const handleOpenNotification = (notification: AppNotification) => {
    if (currentUser.role === 'explorer' || notification.type === 'FOLLOWED_MOVED') {
      openLifecycle(notification.requirementId || notification.poId || notification.entityId || '');
      return;
    }
    const target = notificationTarget(notification, currentUser.role, {
      pos: dbStore.getPOs(),
      payments: dbStore.getPayments(),
      invoices: dbStore.getInvoices(),
    });
    if (target.tab === 'pos' && target.poId) {
      handleNavigateToPO(target.poId);
      return;
    }
    navigateToTab(target.tab);
    setIsCreatingRequirement(false);
    setIsCreatingPO(false);
    setIsCreatingGRN(false);
    setIsCreatingChallan(false);
    setPreselectedPOForGRN(null);
    if (target.requirementId) setFocusRequirementId(target.requirementId);
    // "Upload invoice": open the upload with that PO already chosen
    if (target.invoicePOId) setPreselectedPOForInvoice(target.invoicePOId);
    if (target.paymentId) setFocusPaymentId(target.paymentId);
    if (target.receiveItemId) {
      setGrnSubView('deliveries');
      setFocusReceiveId(target.receiveItemId);
    }
    if (target.challanId) setFocusChallanId(target.challanId);
  };

  /** Opens a requirement on the Requests tab, where it is approved, queried or ordered. */
  const handleOpenRequirement = (req: SiteRequirement) => {
    navigateToTab('requirements');
    setIsCreatingRequirement(false);
    setFocusRequirementId(req.id);
  };

  // A notification that arrives while the app is open is shown on screen, not only counted on the bell
  const openNotificationRef = useRef(handleOpenNotification);
  const markAsReadRef = useRef(markAsRead);
  useEffect(() => {
    openNotificationRef.current = handleOpenNotification;
    markAsReadRef.current = markAsRead;
  });
  useEffect(
    () =>
      onNotificationArrival((fresh) => {
        const latest = fresh[fresh.length - 1];
        const more = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : '';
        showToast(`${latest.title}${more}`, 'info', {
          durationMs: 6000,
          action: {
            label: 'View',
            onClick: () => {
              markAsReadRef.current(latest.id);
              openNotificationRef.current(latest);
            },
          },
        });
      }),
    [onNotificationArrival, showToast]
  );

  const handleOpenInvoiceModal = (poId?: string) => {
    setPreselectedPOForInvoice(poId);
    setIsInvoiceModalOpen(true);
  };

  const handleOpenPurchaseReturnModal = (poId?: string, source: { challanId?: string; grnId?: string } = {}) => {
    setPreselectedPOForReturn(poId);
    setReturnSource(source);
    setIsReturnModalOpen(true);
  };

  const handleOpenAudit = (entityType: string, entityId: string) => {
    setAuditTarget({ type: entityType, id: entityId });
  };

  // Tab badges count what is waiting for this user to act, within their own sites and materials
  const tabBadges = getTabBadges(currentUser, {
    requirements: dbStore.getRequirements(),
    pos: dbStore.getPOs(),
    challans: dbStore.getChallans(),
    payments: dbStore.getPayments(),
    users: dbStore.getUsers(),
    grns: dbStore.getGRNs(),
    invoices: dbStore.getInvoices(),
    returns: dbStore.getPurchaseReturns(),
    advances: dbStore.getAdvancePayments(),
    toVerify: dbStore.getGRNs().filter((g) => waitsForVerifier(g, currentUser.id, dbStore.getAppSettings())).length,
  });
  const pendingReqsCount = tabBadges.requirements;
  const pendingPaysCount = tabBadges.payments;
  const pendingChallansCount = tabBadges.challan;
  const pendingReceiptsCount = tabBadges.grn;
  const pendingUsersCount = dbStore.getPendingUsersForRole(currentUser.role).length;

  // Tapping a tab (bottom bar, section switch or account menu) leaves any half-made form
  // Tapping Stock again goes back to the stock list from an item's trail (QA 1312 minor 9)
  const [stockVisit, setStockVisit] = useState(0);
  const handleNavTabChange = (tab: ActiveTab) => {
    setLifecycleOf(undefined);
    if (tab === 'stock') setStockVisit((n) => n + 1);
    navigateToTab(tab);
    setIsCreatingRequirement(false);
    setIsCreatingPO(false);
    setIsCreatingGRN(false);
  };
  // The person who buys only diesel raises no challan and receives nothing (Karan, 25 Dec)
  const dieselBuyer = buysOnlyDiesel(storedAccount(currentUser));
  // On a phone the bar holds five buttons; the Director's Users tab moves to the account menu
  const usersInAccountMenu = phoneNavEntries(tabsForAccount(currentUser.role, storedAccount(currentUser))).inAccountMenu.includes('users');

  if (!mounted || !isLoggedIn) {
    return (
      <div className="min-h-screen bg-slate-950">
        <LoginModal />
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-x-clip bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-200">
      {/* Top Navigation */}
      <Navbar
        onOpenAdmin={() => setShowAdminModal(true)}
        onOpenSearch={() => setIsSearchOpen(true)}
        onOpenNotification={handleOpenNotification}
        onOpenUsers={usersInAccountMenu ? () => handleNavTabChange('users') : undefined}
        pendingUsersCount={pendingUsersCount}
      />

      {/* While the Director allows deleting (Changes.pdf 3.1), every screen says so */}
      <DeletingBanner />
      <StockCountBanner />

      {/* An entry the server refused is only on this device: every screen says so until dismissed (12 Dec) */}
      <NotSavedBanner />
      <StorageFullBanner />
      {/* "Discard …?" before a form with typing closes (client 15 Dec, item 5) */}
      <DiscardConfirmHost />

      {/* Offline Alert Banner */}
      {!isOnline && (
        <div className="bg-rose-950/80 border-b border-rose-800 px-4 py-2 text-rose-300 text-xs font-semibold flex flex-wrap items-center justify-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            You are currently offline. Any requirement or GRN submissions will be safely queued
            locally and synced once reconnected.
          </span>
          <button
            type="button"
            onClick={() => void offlineSyncManager.verifyConnectivity()}
            className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-200 text-xs font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Pending Offline Sync Banner when back online */}
      {isOnline && offlineQueueCount > 0 && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center justify-center gap-3">
          <span>
            {offlineQueueCount} offline submission(s) waiting to sync with Neon Postgres.
          </span>
          <button
            type="button"
            onClick={() => void syncNow()}
            disabled={isSyncing}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-1 transition-all"
          >
            <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-36 sm:pb-44">
        {/* Phone only: switch between tabs that share a bottom-bar button */}
        <PhoneSectionSwitch
          activeTab={activeTab}
          onTabChange={handleNavTabChange}
          badges={{ requirements: tabBadges.requirements, pos: tabBadges.pos, challan: pendingChallansCount, grn: pendingReceiptsCount, invoice: tabBadges.invoice, payments: pendingPaysCount }}
        />
        {/* The Auditor's screens (Sunny, 25 and 27 Dec); Lifecycle is the Director's too */}
        {activeTab === 'checks' && currentUser.role === 'explorer' && <ChecksScreen onLifecycle={openLifecycle} onExplore={() => handleNavTabChange('explore')} />}
        {activeTab === 'explore' && currentUser.role === 'explorer' && <ExploreScreen onLifecycle={openLifecycle} />}
        {activeTab === 'lifecycle' && (currentUser.role === 'explorer' || currentUser.role === 'director') && (
          <LifecycleScreen key={lifecycleOf?.visit ?? 0} openId={lifecycleOf?.id} onExplore={currentUser.role === 'explorer' ? () => handleNavTabChange('explore') : undefined} />
        )}

        {/* TAB 1: OWNER DASHBOARD (Admin / Director Only) */}
        {activeTab === 'dashboard' && (!mounted || currentUser.role === 'director' || isViewOnly(currentUser)) && (
          <DirectorHome
            onNavigateTab={navigateToTab}
            overview={
              <OwnerDashboard
                selectedSiteId={selectedSiteId}
                onSelectSite={setSelectedSiteId}
                onOpenAddSite={() => setShowAdminModal(true)}
                onNavigateTab={navigateToTab}
                onOpenRequirementPopup={handleOpenRequirement}
                onOpenPaymentPopup={openPopupForPayment}
                onNavigateToPO={handleNavigateToPO}
                onOpenInvoiceFor={(poId) => {
                  setPreselectedPOForInvoice(poId);
                  navigateToTab('invoice');
                }}
                onOpenPaymentRow={(paymentId) => {
                  setFocusPaymentId(paymentId);
                  navigateToTab('payments');
                }}
              />
            }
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
                <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                  Site Engineer Requisitions & Approvals
                </p>
              </div>

              {!isViewOnly(currentUser) && (
<button
                onClick={() => {
                  setRequirementPrefill(null);
                  setIsCreatingRequirement(!isCreatingRequirement);
                }}
                className={`px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs items-center gap-1.5 shadow-lg shadow-amber-500/20 transition-all min-h-[40px] active:scale-95 ${isCreatingRequirement ? 'flex' : 'hidden sm:flex'}`}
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
)}
            </div>

            {/* A Purchase Head's or T.D's first screen also shows what Head Office holds (Changes.pdf point 9, T.D note 2) */}
            {!isCreatingRequirement && currentUser.role !== 'director' && <HeadOfficeStockCard />}

            {isCreatingRequirement ? (
              <RequirementForm
                key={requirementPrefill?.at ?? 'blank'}
                prefill={requirementPrefill?.prefill}
                preselectedSiteId={selectedSiteId !== 'all' ? selectedSiteId : undefined}
                onSuccess={() => {
                  setRequirementPrefill(null);
                  setIsCreatingRequirement(false);
                }}
              />
            ) : (
              <RequirementList
                onOpenAudit={handleOpenAudit}
                onCreatePO={handleOpenCreatePO}
                onSelectPOForGRN={dieselBuyer ? undefined : handleOpenCreateGRN}
                onNavigateToPO={handleNavigateToPO}
                onOpenInvoiceUpload={handleOpenInvoiceModal}
                onNavigateToTab={(tab) => navigateToTab(tab as ActiveTab)}
                selectedSiteId={selectedSiteId}
                focusRequirementId={focusRequirementId}
                onFocusHandled={clearFocusRequirement}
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
                <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                  Authorised Purchase Orders • Multi-item Carts & PDF Generation
                </p>
              </div>

              {canCreatePO(currentUser.role) && (
                <button
                  onClick={() => {
                    setSourceRequirementForPO(null);
                    setIsCreatingPO(!isCreatingPO);
                  }}
                  className={`px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs items-center gap-1.5 shadow-lg shadow-amber-500/20 transition-all min-h-[40px] active:scale-95 ${isCreatingPO ? 'flex' : 'hidden sm:flex'}`}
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

            {/* Sub-view switcher: PO Register vs PO Outstanding */}
            {/* The person who buys only diesel has no deliveries to follow, so only the list */}
            {!isCreatingPO && !dieselBuyer && (
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                <button
                  onClick={() => setPoSubView('list')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    poSubView === 'list'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="sm:hidden">All POs</span>
                  <span className="hidden sm:inline">Purchase Orders Register</span>
                </button>
                <button
                  onClick={() => setPoSubView('outstanding')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    poSubView === 'outstanding'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="sm:hidden">Still to deliver</span>
                  <span className="hidden sm:inline">PO Outstanding Deliveries Desk</span>
                </button>
              </div>
            )}

            {isCreatingPO ? (
              <NewPurchaseOrder
                sourceRequirement={sourceRequirementForPO}
                vehicleRest={vehicleRestForPO}
                onSuccess={(created) => {
                  setIsCreatingPO(false);
                  showToast(poRaisedToast(created), 'success');
                }}
                onCancel={() => setIsCreatingPO(false)}
                onOpenPO={handleNavigateToPO}
              />
            ) : poSubView === 'outstanding' && !dieselBuyer ? (
              <POOutstandingView
                onSelectPO={(poId) => {
                  setPoSubView('list');
                  setHighlightedPOId(poId);
                }}
              />
            ) : (
              <POList
                onOpenAudit={handleOpenAudit}
                selectedSiteId={selectedSiteId}
                onSelectPOForGRN={dieselBuyer ? undefined : handleOpenCreateGRN}
                onCreatePO={handleOpenCreatePO}
                onOpenInvoiceUpload={handleOpenInvoiceModal}
                onOpenPurchaseReturn={handleOpenPurchaseReturnModal}
                onOpenOutstandingView={dieselBuyer ? undefined : () => setPoSubView('outstanding')}
                highlightedPOId={highlightedPOId}
                onClearHighlight={() => setHighlightedPOId(null)}
              />
            )}
          </div>
        )}

        {/* TAB 3.5: ADD CHALLAN FOR PO */}
        {activeTab === 'challan' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
              <div>
                <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                  {t('nav_challan')}
                  <span className="hidden sm:inline"> — Purchase Order Delivery</span>
                </h1>
                <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                  Raise challans against issued POs and track what is sent, in transit and received. The Site Engineer receives each challan at site.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setGrnSubView('deliveries');
                  setIsCreatingGRN(false);
                  navigateToTab('grn');
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 transition-all"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>View GRN / Challan Log</span>
              </button>
            </div>

            {preselectedPOForGRN || isCreatingChallan ? (
              <ChallanDeliveryView
                preselectedPO={preselectedPOForGRN}
                startMerged={isMergingChallan && isCreatingChallan && !preselectedPOForGRN}
                onSuccess={() => {
                  setPreselectedPOForGRN(null);
                  setIsCreatingChallan(false);
                  showToast('Challan dispatched. The Site Engineer can now receive it at site.', 'success');
                }}
                onCancel={() => {
                  setPreselectedPOForGRN(null);
                  setIsCreatingChallan(false);
                }}
              />
            ) : (
              <ChallanList
                onMergeChallan={() => {
                  setPreselectedPOForGRN(null);
                  setIsMergingChallan(true);
                  setIsCreatingChallan(true);
                }}
                onNewChallan={(po) => {
                  setIsMergingChallan(false);
                  setPreselectedPOForGRN(po);
                  setIsCreatingChallan(true);
                }}
                onRaisePO={handleOpenCreatePO}
                onReturnGoods={(poId, challanId) => handleOpenPurchaseReturnModal(poId, { challanId })}
                focusChallanId={focusChallanId}
                onFocusHandled={clearFocusChallan}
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
                <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                  Site Delivery Verification • Vehicle & Lot Tracking
                </p>
              </div>

              {canDispatchChallan(currentUser.role) && (
              <button
                onClick={() => {
                  setPreselectedPOForGRN(null);
                  setIsCreatingGRN(!isCreatingGRN);
                }}
                className={`px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs items-center gap-1.5 shadow-lg shadow-amber-500/20 transition-all min-h-[40px] active:scale-95 ${isCreatingGRN ? 'flex' : 'hidden sm:flex'}`}
              >
                {isCreatingGRN ? (
                  <>
                    <ArrowLeft className="w-4 h-4" />
                    <span>View Delivery List</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>Record Challan Delivery</span>
                  </>
                )}
              </button>
              )}
            </div>

            {/* Challans dispatched to this user's sites, waiting to be verified and received */}
            {!isCreatingGRN && <ChallanReceiveView focusId={focusReceiveId} onFocusHandled={clearFocusReceive} />}

            {/* Sub-view switcher: GRN Deliveries vs PO Outstanding */}
            {!isCreatingGRN && (
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                <button
                  onClick={() => setGrnSubView('deliveries')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    grnSubView === 'deliveries'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="sm:hidden">Received</span>
                  <span className="hidden sm:inline">Challan / GRN Deliveries Log</span>
                </button>
                <button
                  onClick={() => setGrnSubView('outstanding')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    grnSubView === 'outstanding'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="sm:hidden">Still to send</span>
                  <span className="hidden sm:inline">Pending Deliveries to Send</span>
                </button>
              </div>
            )}

            {isCreatingGRN ? (
              <ChallanDeliveryView
                preselectedPO={preselectedPOForGRN}
                onSuccess={() => setIsCreatingGRN(false)}
                onCancel={() => setIsCreatingGRN(false)}
              />
            ) : grnSubView === 'outstanding' ? (
              <POOutstandingView
                onSelectPO={(_poId) => {
                  setGrnSubView('deliveries');
                }}
              />
            ) : (
              <GRNList
                onOpenAudit={handleOpenAudit}
                selectedSiteId={selectedSiteId}
                onReturnGoods={(poId, grnId) => handleOpenPurchaseReturnModal(poId, { grnId })}
              />
            )}
          </div>
        )}

        {/* Head Office stock: the current stock and each item's trail (client 11 Dec, item 2.5) */}
        {activeTab === 'stock' && <StockPage key={stockVisit} />}

        {/* TAB 4B: UPLOAD VENDOR INVOICE (POST GRN) */}
        {activeTab === 'invoice' && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
              <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                {t('nav_invoice')}
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                {dieselBuyer ? 'Upload the vendor\'s invoice against its PO' : 'Upload Vendor Tax Invoice against PO / GRN & Move to Payment-Ready'}
              </p>
            </div>

            <InvoiceUploadPanel
              // A notification for another PO starts a fresh form with that PO chosen
              key={preselectedPOForInvoice ?? 'any'}
              mode="tab"
              selectedSiteId={selectedSiteId}
              preselectedPOId={preselectedPOForInvoice}
              onSuccess={() => {
                setPreselectedPOForInvoice(undefined);
                showToast('Vendor Invoice uploaded & queued for 3-Way Match Payment!', 'success');
              }}
            />
          </div>
        )}

        {/* TAB 5: PAYMENTS & 3-WAY MATCH */}
        {activeTab === 'payments' && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
              <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                {t('nav_payments')}
                <span className="hidden sm:inline"> &amp; 3-Way Match Verification</span>
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                {dieselBuyer ? 'Purchase Order vs Vendor Bill' : 'Purchase Order vs Delivered GRN vs Vendor Challan Bill'}
              </p>
            </div>

            <PaymentTaskQueue
              onOpenAudit={handleOpenAudit}
              selectedSiteId={selectedSiteId}
              onCreatePO={handleOpenCreatePO}
              onOpenInvoiceUpload={isViewOnly(currentUser) ? undefined : handleOpenInvoiceModal}
              focusPaymentId={focusPaymentId}
              onFocusHandled={clearFocusPayment}
            />
          </div>
        )}

        {/* TAB 6: USER PROFILE APPROVALS (DIRECTOR & PURCHASE HEAD) */}
        {activeTab === 'users' && (currentUser.role === 'director' || currentUser.role === 'purchase_head') && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-2">
              <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
                {t('nav_users')} &amp; Access Approvals
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                Review and approve pending team profile registrations for your authority scope
              </p>
            </div>

            <UserApprovalsView />
          </div>
        )}
      </main>

      {/* Floating Action Button (FAB) on Mobile */}
      {!isCreatingRequirement && !isCreatingPO && !isCreatingGRN && (
        <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 sm:hidden z-30">
          {activeTab === 'requirements' && !isViewOnly(currentUser) && (
            <button
              onClick={() => {
                setRequirementPrefill(null);
                setIsCreatingRequirement(true);
              }}
              className="flex items-center gap-2 pl-3.5 pr-4 py-3 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-2xl shadow-amber-500/40 active:scale-95 transition-all"
            >
              <Plus className="w-5 h-5 stroke-[2.5]" />
              <span>{t('fab_new_requirement')}</span>
            </button>
          )}

          {activeTab === 'pos' && canCreatePO(currentUser.role) && (
            <button
              onClick={() => {
                setSourceRequirementForPO(null);
                setIsCreatingPO(true);
              }}
              className="flex items-center gap-2 pl-3.5 pr-4 py-3 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-2xl shadow-amber-500/40 active:scale-95 transition-all"
            >
              <Plus className="w-5 h-5 stroke-[2.5]" />
              <span>{t('fab_new_po')}</span>
            </button>
          )}

          {activeTab === 'grn' && canDispatchChallan(currentUser.role) && (
            <button
              onClick={() => {
                setPreselectedPOForGRN(null);
                setIsCreatingGRN(true);
              }}
              className="flex items-center gap-2 pl-3.5 pr-4 py-3 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-2xl shadow-amber-500/40 active:scale-95 transition-all"
            >
              <Plus className="w-5 h-5 stroke-[2.5]" />
              <span>{t('fab_new_grn')}</span>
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

      {/* Vendor Invoice Upload Modal (3-Way Side-by-Side View) */}
      {isInvoiceModalOpen && (
        <InvoiceUploadModal
          isOpen={isInvoiceModalOpen}
          onClose={() => {
            setIsInvoiceModalOpen(false);
            setPreselectedPOForInvoice(undefined);
          }}
          onSuccess={() => {
            setIsInvoiceModalOpen(false);
            setPreselectedPOForInvoice(undefined);
          }}
          preselectedPOId={preselectedPOForInvoice}
        />
      )}

      {/* Purchase Return / Debit Note Modal */}
      {isReturnModalOpen && (
        <PurchaseReturnModal
          isOpen={isReturnModalOpen}
          onClose={() => {
            setIsReturnModalOpen(false);
            setPreselectedPOForReturn(undefined);
          }}
          onSuccess={() => {
            setIsReturnModalOpen(false);
            setPreselectedPOForReturn(undefined);
          }}
          preselectedPOId={preselectedPOForReturn}
          preselectedChallanId={returnSource.challanId}
          preselectedGrnId={returnSource.grnId}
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

      {/* Interactive Document & Slip Lightbox Modal */}
      <ImageLightboxModal />

      {/* Session Sign-In / Switch Account Modal */}
      <LoginModal />

      {/* Global Command Search (Ctrl/Cmd + K) */}
      <GlobalSearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onNavigateTab={navigateToTab}
        onNavigateToPO={handleNavigateToPO}
        onOpenLifecycle={currentUser.role === 'explorer' ? openLifecycle : undefined}
      />

      {/* Mobile Bottom Thumb Navigation */}
      <BottomNav
        activeTab={activeTab}
        onTabChange={handleNavTabChange}
        pendingRequirementsCount={pendingReqsCount}
        pendingPOsCount={tabBadges.pos}
        pendingPaymentsCount={pendingPaysCount}
        pendingChallansCount={pendingChallansCount}
        pendingReceiptsCount={pendingReceiptsCount}
        pendingInvoicesCount={tabBadges.invoice}
        pendingUsersCount={pendingUsersCount}
      />
    </div>
  );
}

export default function Home() {
  return (
    <AuthProvider>
      <LanguageProvider>
        <CompanyProvider>
          <Suspense fallback={<div className="min-h-screen bg-canvas dark:bg-canvas" />}>
            <PeriodFilterProvider>
              <ToastProvider>
                <RealtimeProvider>
                  <LightboxProvider>
                    <AppContent />
                    <SiteMoveRedirect />
                  </LightboxProvider>
                </RealtimeProvider>
              </ToastProvider>
            </PeriodFilterProvider>
          </Suspense>
        </CompanyProvider>
      </LanguageProvider>
    </AuthProvider>
  );
}
