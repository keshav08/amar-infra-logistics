'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { dbStore } from '@/lib/db-store';
import { offlineSyncManager } from '@/lib/offline-sync';
import { playChime } from '@/lib/utils';
import { startChangeSignal } from '@/lib/realtime-signal';
import { useAuth } from '@/context/AuthContext';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { paymentApprovalSettled } from '@/lib/finance';
import { arrivalsFor } from '@/lib/notification-alerts';
import { SiteRequirement, PaymentRecord, UserRole, NotificationType, NotificationRecord } from '@/types';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  entityId?: string;
  /** The PO and requirement the notice is about, when it has them. */
  poId?: string;
  requirementId?: string;
  timestamp: string;
  read: boolean;
  targetRoles?: UserRole[];
  targetUserIds?: string[];
  targetNames?: string[];
}

interface RealtimeContextType {
  notifications: AppNotification[];
  unreadCount: number;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  activePopupItem: SiteRequirement | PaymentRecord | null;
  popupType: 'requirement' | 'payment' | null;
  dismissPopup: () => void;
  openPopupForRequirement: (req: SiteRequirement) => void;
  openPopupForPayment: (pay: PaymentRecord) => void;
  offlineQueueCount: number;
  isSyncing: boolean;
  syncNow: () => Promise<void>;
  /** Called with notifications that have just arrived for the signed-in user, to show them on screen. */
  onNotificationArrival: (listener: (fresh: AppNotification[]) => void) => () => void;
  /** This user turned pop-ups off: new notices show no pop-up and make no sound; the bell and badges still count them. */
  popupsMuted: boolean;
  setPopupsMuted: (muted: boolean) => void;
}

/** The stored notices, with those of the requirements this login follows (Sunny, 25 Dec). */
const noticesFor = (userId: string): NotificationRecord[] => [...dbStore.getFollowNotices(userId), ...dbStore.getNotifications()].sort((a, b) => b.created_at.localeCompare(a.created_at));

const RealtimeContext = createContext<RealtimeContextType | undefined>(undefined);

/** A stored notification as the screen shows it (unread until the reader opens it). */
function toAppNotification(n: NotificationRecord): AppNotification {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    entityId: n.entity_id,
    poId: n.po_id,
    requirementId: n.requirement_id,
    timestamp: n.created_at,
    read: false,
    targetRoles: n.targetRoles,
    targetUserIds: n.targetUserIds,
    targetNames: n.targetNames,
  };
}

/** Which notifications a user has opened is kept per user on this device. */
const readStorageKey = (userId: string) => `siteprocure_notif_read:${userId}`;
/** Each user's own choice on this phone or computer. */
const mutedStorageKey = (userId: string) => `siteprocure_popups_muted:${userId}`;
function loadMuted(userId: string): boolean {
  try {
    return localStorage.getItem(mutedStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

/** How long a Director's Payment Due waits for its payment to reach the phone before it is shown as a plain alert. */
const PAYMENT_WAIT_MS = 45_000;

function loadReadIds(userId: string): Set<string> {
  try {
    const stored = localStorage.getItem(readStorageKey(userId));
    return new Set(stored ? (JSON.parse(stored) as string[]) : []);
  } catch {
    return new Set();
  }
}

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { currentUser } = useAuth();
  const [, setStoreTick] = useState(0);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [activePopupItem, setActivePopupItem] = useState<SiteRequirement | PaymentRecord | null>(null);
  const [popupType, setPopupType] = useState<'requirement' | 'payment' | null>(null);
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  // Notifications already shown to the signed-in user; anything new beyond these gets the chime.
  const seenIdsRef = useRef<Set<string> | null>(null);
  const arrivalListenersRef = useRef(new Set<(fresh: AppNotification[]) => void>());

  // False on the server and the first client render, so the bell matches the server-rendered HTML.
  const [hydrated, setHydrated] = useState(false);

  // Notifications live in the store and sync through Neon, so they reach the recipient on any device.
  const visibleRecords = hydrated
    ? (() => {
        // A notice about an entry deleted since leaves the bell: it would open a record that is gone
        const deleted = dbStore.deletedRecordIds();
        return noticesFor(currentUser.id).filter((n) => shouldDeliverNotification(n, currentUser) && !dbStore.isAboutDeletedRecord(n, deleted));
      })()
    : [];

  const [popupsMuted, setPopupsMutedState] = useState(false);
  const popupsMutedRef = useRef(false);
  const setPopupsMuted = useCallback(
    (muted: boolean) => {
      popupsMutedRef.current = muted;
      setPopupsMutedState(muted);
      try {
        if (muted) localStorage.setItem(mutedStorageKey(currentUser.id), '1');
        else localStorage.removeItem(mutedStorageKey(currentUser.id));
      } catch {
        // ignore
      }
      if (muted) {
        setActivePopupItem(null);
        setPopupType(null);
      }
    },
    [currentUser.id]
  );

  useEffect(() => {
    // Defer so the read state loads after hydration, like the rest of the app's localStorage reads.
    const t = setTimeout(() => {
      setReadIds(loadReadIds(currentUser.id));
      const muted = loadMuted(currentUser.id);
      popupsMutedRef.current = muted;
      setPopupsMutedState(muted);
      setHydrated(true);
    }, 0);
    seenIdsRef.current = null;
    return () => clearTimeout(t);
  }, [currentUser.id]);

  useEffect(() => {
    // Only what is sent from now on pops up (with a margin for clocks that differ a little between phones)
    const announceSince = new Date(Date.now() - 2 * 60_000).toISOString();
    // Payment Dues waiting for their payment to reach this phone, and since when
    const waiting = new Map<string, { note: NotificationRecord; since: number }>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const announceNew = () => {
      const mine = noticesFor(currentUser.id).filter((n) => shouldDeliverNotification(n, currentUser));
      const paymentExists = (id: string) => dbStore.getPayments().some((p) => p.id === id);
      const awaitsApproval = (id: string) => dbStore.getPayments().some((p) => p.id === id && !paymentApprovalSettled(p));
      const arrivals = arrivalsFor(seenIdsRef.current, mine, currentUser.role, paymentExists, announceSince, awaitsApproval);
      const firstLook = seenIdsRef.current === null;
      seenIdsRef.current = arrivals.seen;
      if (firstLook) return;

      let paymentPopup = arrivals.paymentPopup;
      const alerts = [...arrivals.alerts];
      for (const note of arrivals.waitingForPayment) {
        waiting.set(note.id, { note, since: Date.now() });
        // Give the payment time to arrive; if it never does, the notice is shown as an ordinary alert
        const timer = setTimeout(() => {
          timers.delete(timer);
          announceNew();
        }, PAYMENT_WAIT_MS + 500);
        timers.add(timer);
      }
      for (const [id, { note, since }] of waiting) {
        if (paymentExists(note.entity_id!) && !awaitsApproval(note.entity_id!)) {
          waiting.delete(id);
        } else if (!paymentPopup && paymentExists(note.entity_id!)) {
          paymentPopup = note;
          waiting.delete(id);
        } else if (Date.now() - since >= PAYMENT_WAIT_MS) {
          alerts.push(note);
          waiting.delete(id);
        }
      }
      if (!paymentPopup && alerts.length === 0) return;
      // Pop-ups switched off: the notice is on the bell and in the badges, with no pop-up or sound
      if (popupsMutedRef.current) return;
      playChime('notification');
      const payment = paymentPopup && dbStore.getPayments().find((p) => p.id === paymentPopup.entity_id);
      if (payment) {
        setActivePopupItem(payment);
        setPopupType('payment');
      }
      // Everything else is shown as an alert on screen; the payment above has its own pop-up
      if (alerts.length > 0) {
        const toShow = alerts.map(toAppNotification);
        arrivalListenersRef.current.forEach((listener) => listener(toShow));
      }
    };
    announceNew();
    // Once the records are up to date and have settled: has a requirement this login follows moved on?
    let looking: ReturnType<typeof setTimeout> | undefined;
    const lookAtFollowed = () => {
      clearTimeout(looking);
      looking = setTimeout(() => dbStore.hasFinishedFirstSync() && dbStore.noteFollowedMoves(currentUser.id), 800);
    };
    // Also at the start: a change to the login's own record restarts this, and the look then waiting was dropped
    lookAtFollowed();
    const unsubscribe = dbStore.subscribe(() => {
      setStoreTick((v) => v + 1);
      announceNew();
      lookAtFollowed();
    });
    return () => {
      unsubscribe();
      clearTimeout(looking);
      timers.forEach(clearTimeout);
    };
  }, [currentUser]);

  useEffect(() => {
    // Hydrate from Neon Postgres on boot, then pull changes as soon as Neon Realtime says something was saved.
    // The 25-second check stays as a safety net for when the live connection is down.
    let pulling = false;
    let pullAgain = false;
    const pull = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (pulling) {
        pullAgain = true;
        return;
      }
      pulling = true;
      try {
        do {
          pullAgain = false;
          await dbStore.hydrateFromNeon();
        } while (pullAgain);
      } finally {
        pulling = false;
      }
    };

    void pull();
    const interval = setInterval(() => void pull(), 25000);
    const stopLive = startChangeSignal(() => void pull());

    const unsubQueue = offlineSyncManager.subscribeQueue((q) => {
      setOfflineQueueCount(q.length);
    });

    return () => {
      stopLive();
      clearInterval(interval);
      unsubQueue();
    };
  }, []);

  const syncNow = useCallback(async () => {
    setIsSyncing(true);
    try {
      await offlineSyncManager.replayQueue();
      await dbStore.hydrateFromNeon();
    } finally {
      setIsSyncing(false);
    }
  }, []);

  const saveReadIds = (ids: Set<string>) => {
    setReadIds(ids);
    try {
      // Only ids still on the list are worth remembering
      const current = new Set(noticesFor(currentUser.id).map((n) => n.id));
      localStorage.setItem(readStorageKey(currentUser.id), JSON.stringify([...ids].filter((id) => current.has(id))));
    } catch {
      // ignore
    }
  };

  const markAsRead = (id: string) => {
    if (readIds.has(id)) return;
    saveReadIds(new Set([...readIds, id]));
  };

  const markAllAsRead = () => {
    saveReadIds(new Set([...readIds, ...visibleRecords.map((n) => n.id)]));
  };

  const dismissPopup = () => {
    setActivePopupItem(null);
    setPopupType(null);
  };

  const openPopupForRequirement = (req: SiteRequirement) => {
    setActivePopupItem(req);
    setPopupType('requirement');
  };

  const openPopupForPayment = (pay: PaymentRecord) => {
    setActivePopupItem(pay);
    setPopupType('payment');
  };

  const onNotificationArrival = useCallback((listener: (fresh: AppNotification[]) => void) => {
    const listeners = arrivalListenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const visibleNotifications: AppNotification[] = visibleRecords.map((n) => ({
    ...toAppNotification(n),
    read: readIds.has(n.id),
  }));
  const unreadCount = visibleNotifications.filter((n) => !n.read).length;

  // The unread count on the browser tab ("(2) Amar Infra …") and on the installed app's icon, where the phone supports it
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\)\s*/, '');
    document.title = unreadCount > 0 ? `(${unreadCount > 99 ? '99+' : unreadCount}) ${base}` : base;
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (unreadCount > 0) void nav.setAppBadge?.(unreadCount).catch(() => undefined);
    else void nav.clearAppBadge?.().catch(() => undefined);
  }, [unreadCount]);

  return (
    <RealtimeContext.Provider
      value={{
        notifications: visibleNotifications,
        unreadCount,
        markAsRead,
        markAllAsRead,
        activePopupItem,
        popupType,
        dismissPopup,
        openPopupForRequirement,
        openPopupForPayment,
        offlineQueueCount,
        isSyncing,
        syncNow,
        onNotificationArrival,
        popupsMuted,
        setPopupsMuted,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  const context = useContext(RealtimeContext);
  if (!context) {
    throw new Error('useRealtime must be used within a RealtimeProvider');
  }
  return context;
}
