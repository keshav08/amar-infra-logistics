import type { ActiveTab } from '@/components/layout/BottomNav';

/**
 * The screens load on demand (app/page.tsx), so a tab tapped for the first time with no signal had no code to run and
 * showed "This page couldn't load" (demo test, 23 Dec). A little after sign-in, while online, every screen the account
 * can open is fetched, one at a time. Fetching also puts it in the service worker's cache for the next visit.
 */
type Load = () => Promise<unknown>;

/**
 * Every part of the app that loads on demand. The screens use these same functions (dynamic(SCREENS.GRNList)): an
 * import() written a second time elsewhere is built into files of its own, and fetching those does not help the first.
 */
export const SCREENS = {
  ChecksScreen: () => import('@/components/explorer/ChecksScreen').then((m) => m.ChecksScreen),
  ExploreScreen: () => import('@/components/explorer/ExploreScreen').then((m) => m.ExploreScreen),
  LifecycleScreen: () => import('@/components/explorer/LifecycleScreen').then((m) => m.LifecycleScreen),
  GlobalSearchModal: () => import('@/components/common/GlobalSearchModal').then((m) => m.GlobalSearchModal),
  DirectorApprovalPopup: () => import('@/components/layout/DirectorApprovalPopup').then((m) => m.DirectorApprovalPopup),
  DirectorHome: () => import('@/components/dashboard/DirectorHome').then((m) => m.DirectorHome),
  OwnerDashboard: () => import('@/components/dashboard/OwnerDashboard').then((m) => m.OwnerDashboard),
  UserApprovalsView: () => import('@/components/users/UserApprovalsView').then((m) => m.UserApprovalsView),
  RequirementForm: () => import('@/components/requirement/RequirementForm').then((m) => m.RequirementForm),
  RequirementList: () => import('@/components/requirement/RequirementList').then((m) => m.RequirementList),
  NewPurchaseOrder: () => import('@/components/po/NewPurchaseOrder').then((m) => m.NewPurchaseOrder),
  POList: () => import('@/components/po/POList').then((m) => m.POList),
  GRNList: () => import('@/components/grn/GRNList').then((m) => m.GRNList),
  ChallanList: () => import('@/components/challan/ChallanList').then((m) => m.ChallanList),
  ChallanReceiveView: () => import('@/components/grn/ChallanReceiveView').then((m) => m.ChallanReceiveView),
  ChallanDeliveryView: () => import('@/components/challan/ChallanDeliveryView').then((m) => m.ChallanDeliveryView),
  POOutstandingView: () => import('@/components/challan/POOutstandingView').then((m) => m.POOutstandingView),
  InvoiceUploadModal: () => import('@/components/invoice/InvoiceUploadModal').then((m) => m.InvoiceUploadModal),
  InvoiceUploadPanel: () => import('@/components/invoice/InvoiceUploadPanel').then((m) => m.InvoiceUploadPanel),
  PurchaseReturnModal: () => import('@/components/returns/PurchaseReturnModal').then((m) => m.PurchaseReturnModal),
  PaymentTaskQueue: () => import('@/components/payment/PaymentTaskQueue').then((m) => m.PaymentTaskQueue),
  AdminSettingsModal: () => import('@/components/admin/AdminSettingsModal').then((m) => m.AdminSettingsModal),
  LoginModal: () => import('@/components/auth/LoginModal').then((m) => m.LoginModal),
  ImageLightboxModal: () => import('@/components/ui/ImageLightboxModal').then((m) => m.ImageLightboxModal),
  AuditLogDrawer: () => import('@/components/audit/AuditLogDrawer').then((m) => m.AuditLogDrawer),
  OwnerAnalyticsCharts: () => import('@/components/dashboard/OwnerAnalyticsCharts').then((m) => m.OwnerAnalyticsCharts),
  OwnerCreditorsTab: () => import('@/components/dashboard/OwnerCreditorsTab').then((m) => m.OwnerCreditorsTab),
  OwnerPurchasesTab: () => import('@/components/dashboard/OwnerPurchasesTab').then((m) => m.OwnerPurchasesTab),
  PendingApprovalsWidget: () => import('@/components/dashboard/PendingApprovalsWidget').then((m) => m.PendingApprovalsWidget),
  PurchaseTrailModal: () => import('@/components/dashboard/PurchaseTrailModal').then((m) => m.PurchaseTrailModal),
  RequirementLifecycleModal: () => import('@/components/requirement/RequirementLifecycleModal').then((m) => m.RequirementLifecycleModal),
};

const ON_EVERY_SCREEN: Load[] = [SCREENS.GlobalSearchModal, SCREENS.ImageLightboxModal, SCREENS.RequirementLifecycleModal, SCREENS.AuditLogDrawer];

/** What each tab opens, its windows included. A screen added to SCREENS must be added here: demo-test-fixes-23dec.test.ts checks. */
const BY_TAB: Record<ActiveTab, Load[]> = {
  checks: [SCREENS.ChecksScreen],
  explore: [SCREENS.ExploreScreen],
  lifecycle: [SCREENS.LifecycleScreen],
  dashboard: [
    SCREENS.DirectorHome,
    SCREENS.OwnerDashboard,
    SCREENS.PendingApprovalsWidget,
    SCREENS.OwnerPurchasesTab,
    SCREENS.PurchaseTrailModal,
    SCREENS.OwnerCreditorsTab,
    SCREENS.OwnerAnalyticsCharts,
    SCREENS.DirectorApprovalPopup,
    SCREENS.AdminSettingsModal,
  ],
  requirements: [SCREENS.RequirementList, SCREENS.RequirementForm],
  pos: [SCREENS.POList, SCREENS.NewPurchaseOrder],
  challan: [SCREENS.ChallanList, SCREENS.ChallanDeliveryView, SCREENS.POOutstandingView],
  grn: [SCREENS.GRNList, SCREENS.ChallanReceiveView, SCREENS.PurchaseReturnModal],
  // Part of the first page load
  stock: [],
  invoice: [SCREENS.InvoiceUploadPanel, SCREENS.InvoiceUploadModal],
  payments: [SCREENS.PaymentTaskQueue],
  users: [SCREENS.UserApprovalsView],
};

/** The loaders for these tabs, in the order the account sees them. */
export const screensFor = (tabs: readonly ActiveTab[]): Load[] => [...tabs.flatMap((t) => BY_TAB[t]), ...ON_EVERY_SCREEN];

/** Runs each loader once, in order. A failure (the signal dropped) stops it; the ones left are returned for the next try. */
export async function fetchScreens(loads: readonly Load[], stopped: () => boolean = () => false): Promise<Load[]> {
  for (let i = 0; i < loads.length; i++) {
    if (stopped()) return loads.slice(i);
    try {
      await loads[i]();
    } catch {
      return loads.slice(i);
    }
  }
  return [];
}

/** About three releases' worth. */
const MAX_KEPT_FILES = 200;

/** On the first visit the app's own files load before the service worker is in charge: asked for again, they are kept. */
async function keepLoadedFiles(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) return;
  const files = [...new Set(performance.getEntriesByType('resource').map((e) => e.name))].filter((url) => url.startsWith(`${location.origin}/_next/static/`));
  for (const url of files) {
    if (!(await caches.match(url))) await fetch(url);
  }
  // Each release brings new files: the oldest go, so the phone does not fill up with those of past releases
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    const kept = (await cache.keys()).filter((r) => r.url.startsWith(`${location.origin}/_next/static/`));
    for (const old of kept.slice(0, Math.max(0, kept.length - MAX_KEPT_FILES))) await cache.delete(old);
  }
}

/** Starts fetching a few seconds after sign-in, and again when the signal comes back. Returns what stops it. */
export function keepScreensForOffline(tabs: readonly ActiveTab[], delayMs = 3000): () => void {
  let left = screensFor(tabs);
  let stopped = false;
  let running = false;
  const run = async () => {
    if (running || stopped || !navigator.onLine) return;
    running = true;
    try {
      left = await fetchScreens(left, () => stopped);
      if (left.length === 0 && !stopped) await keepLoadedFiles();
    } catch {
      // Tried again when the signal is back
    } finally {
      running = false;
    }
  };
  const timer = setTimeout(() => void run(), delayMs);
  const onOnline = () => void run();
  window.addEventListener('online', onOnline);
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener('online', onOnline);
  };
}
