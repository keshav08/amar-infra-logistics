'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { dbStore } from '@/lib/db-store';
import { offlineSyncManager } from '@/lib/offline-sync';
import { playChime } from '@/lib/utils';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { SiteRequirement, PaymentRecord, UserRole } from '@/types';

export interface AppNotification {
  id: string;
  type: 'NEW_REQUIREMENT' | 'REQUIREMENT_APPROVED' | 'REQUIREMENT_QUERY' | 'GRN_CREATED' | 'PAYMENT_DUE' | 'PAYMENT_APPROVED' | 'NEW_SITE_PROPOSAL';
  title: string;
  message: string;
  data: unknown;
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

const NOTIFS_STORAGE_KEY = 'siteprocure_notifications';

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { currentUser } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [activePopupItem, setActivePopupItem] = useState<SiteRequirement | PaymentRecord | null>(null);
  const [popupType, setPopupType] = useState<'requirement' | 'payment' | null>(null);
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const stored = localStorage.getItem(NOTIFS_STORAGE_KEY);
        if (stored) {
          setNotifications(JSON.parse(stored));
        } else {
          // Pre-fill initial notifications
          const initial: AppNotification[] = [
            {
              id: 'notif-1',
              type: 'NEW_REQUIREMENT',
              title: 'New Requirement: Cement (Deck Slab)',
              message: 'Sunil Deshmukh submitted REQ-2026-002 at CG3 Flyover (1,200 Bags)',
              data: null,
              timestamp: new Date(Date.now() - 3600000).toISOString(),
              read: false,
            },
            {
              id: 'notif-2',
              type: 'PAYMENT_DUE',
              title: 'Payment Verification Due: PO-2026-0042',
              message: 'GRN-2026-0105 received 34.2 MT steel at Odisha site. 3-Way Match ready.',
              data: null,
              timestamp: new Date(Date.now() - 7200000).toISOString(),
              read: false,
            },
          ];
          setNotifications(initial);
          localStorage.setItem(NOTIFS_STORAGE_KEY, JSON.stringify(initial));
        }
      } catch {
        // ignore
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const saveNotifs = useCallback((list: AppNotification[]) => {
    try {
      localStorage.setItem(NOTIFS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }, []);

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

    // Listen to dbStore events
    const unsubscribe = dbStore.subscribeNotifications((payload) => {
      const newNotif: AppNotification = {
        id: `notif-${Date.now()}`,
        type: payload.type,
        title: payload.title,
        message: payload.message,
        data: payload.data,
        timestamp: new Date().toISOString(),
        read: false,
        targetRoles: payload.targetRoles,
        targetUserIds: payload.targetUserIds,
        targetNames: payload.targetNames,
      };

      setNotifications((prev) => {
        const updated = [newNotif, ...prev];
        saveNotifs(updated);
        return updated;
      });

      if (shouldDeliverNotification(newNotif, currentUser)) {
        // Play alert chime only if this notification is for the current user
        playChime('notification');

        // If payment due, display spring slide-in popup
        if (payload.type === 'PAYMENT_DUE') {
          setActivePopupItem(payload.data as PaymentRecord);
          setPopupType('payment');
        }
      }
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
      unsubscribe();
    };
  }, [saveNotifs, currentUser]);

  const syncNow = useCallback(async () => {
    setIsSyncing(true);
    try {
      await offlineSyncManager.replayQueue();
      await dbStore.hydrateFromNeon();
    } finally {
      setIsSyncing(false);
    }
  }, []);

  const markAsRead = (id: string) => {
    setNotifications((prev) => {
      const updated = prev.map((n) => (n.id === id ? { ...n, read: true } : n));
      saveNotifs(updated);
      return updated;
    });
  };

  const markAllAsRead = () => {
    setNotifications((prev) => {
      const updated = prev.map((n) => ({ ...n, read: true }));
      saveNotifs(updated);
      return updated;
    });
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

  const visibleNotifications = notifications.filter((n) =>
    shouldDeliverNotification(n, currentUser)
  );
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
