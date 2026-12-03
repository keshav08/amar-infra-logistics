'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { dbStore } from '@/lib/db-store';
import { offlineSyncManager } from '@/lib/offline-sync';
import { playChime } from '@/lib/utils';
import { startChangeSignal } from '@/lib/realtime-signal';
import { useAuth } from '@/context/AuthContext';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { SiteRequirement, PaymentRecord, UserRole, NotificationType } from '@/types';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  entityId?: string;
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
}

const RealtimeContext = createContext<RealtimeContextType | undefined>(undefined);

/** Which notifications a user has opened is kept per user on this device. */
const readStorageKey = (userId: string) => `siteprocure_notif_read:${userId}`;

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

  // False on the server and the first client render, so the bell matches the server-rendered HTML.
  const [hydrated, setHydrated] = useState(false);

  // Notifications live in the store and sync through Neon, so they reach the recipient on any device.
  const visibleRecords = hydrated
    ? dbStore.getNotifications().filter((n) => shouldDeliverNotification(n, currentUser))
    : [];

  useEffect(() => {
    // Defer so the read state loads after hydration, like the rest of the app's localStorage reads.
    const t = setTimeout(() => {
      setReadIds(loadReadIds(currentUser.id));
      setHydrated(true);
    }, 0);
    seenIdsRef.current = null;
    return () => clearTimeout(t);
  }, [currentUser.id]);

  useEffect(() => {
    const announceNew = () => {
      const mine = dbStore.getNotifications().filter((n) => shouldDeliverNotification(n, currentUser));
      const seen = seenIdsRef.current;
      seenIdsRef.current = new Set(mine.map((n) => n.id));
      if (!seen) return; // first look for this user: the list is shown, but nothing is announced
      const fresh = mine.filter((n) => !seen.has(n.id));
      if (fresh.length === 0) return;
      playChime('notification');
      // The payment pop-up approves a payment, so it is only ever opened for the Director.
      const paymentDue =
        currentUser.role === 'director' ? fresh.find((n) => n.type === 'PAYMENT_DUE' && n.entity_id) : undefined;
      const payment = paymentDue && dbStore.getPayments().find((p) => p.id === paymentDue.entity_id);
      if (payment) {
        setActivePopupItem(payment);
        setPopupType('payment');
      }
    };
    announceNew();
    return dbStore.subscribe(() => {
      setStoreTick((v) => v + 1);
      announceNew();
    });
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
      const current = new Set(dbStore.getNotifications().map((n) => n.id));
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

  const visibleNotifications: AppNotification[] = visibleRecords.map((n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    entityId: n.entity_id,
    timestamp: n.created_at,
    read: readIds.has(n.id),
    targetRoles: n.targetRoles,
    targetUserIds: n.targetUserIds,
    targetNames: n.targetNames,
  }));
  const unreadCount = visibleNotifications.filter((n) => !n.read).length;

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
