'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { dbStore } from '@/lib/db-store';
import { offlineSyncManager } from '@/lib/offline-sync';
import { playChime } from '@/lib/utils';
import { apiFetch } from '@/lib/api-client';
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
    let disposed = false;
    let ws: WebSocket | null = null;

    // Hydrate from Neon Postgres on boot & poll incrementally for multi-user updates
    void dbStore.hydrateFromNeon();
    const interval = setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        void dbStore.hydrateFromNeon();
      }
    }, 25000);

    // Connect WebSocket realtime stream when Neon Realtime credentials are active
    const connectRealtime = async () => {
      try {
        if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
        const res = await apiFetch('/api/neon/realtime');
        if (!res.ok || disposed) return;
        const cfg = (await res.json()) as {
          enabled?: boolean;
          realtimeUrl?: string;
          token?: string;
        };
        if (!cfg.enabled || !cfg.realtimeUrl || !cfg.token || disposed) return;

        const wsUrl = cfg.realtimeUrl
          .replace(/^https:\/\//i, 'wss://')
          .replace(/^http:\/\//i, 'ws://');

        ws = new WebSocket(wsUrl);
        ws.onopen = () => {
          try {
            ws?.send(
              JSON.stringify({
                type: 'subscribe',
                token: cfg.token,
                sql: 'SELECT collection, record_id, updated_at FROM public.siteprocure_entities ORDER BY updated_at DESC LIMIT 20',
              })
            );
          } catch {
            // Ignore send error on closing socket
          }
        };
        ws.onmessage = () => {
          if (!disposed) {
            void dbStore.hydrateFromNeon();
          }
        };
        ws.onerror = () => {
          // Polling interval continues cleanly as resilient fallback
        };
      } catch {
        // Realtime endpoint optional; fallback polling stays active
      }
    };
    void connectRealtime();

    const unsubQueue = offlineSyncManager.subscribeQueue((q) => {
      setOfflineQueueCount(q.length);
    });

    return () => {
      disposed = true;
      if (ws && ws.readyState <= WebSocket.OPEN) {
        try {
          ws.close();
        } catch {
          // Ignore close error
        }
      }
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
