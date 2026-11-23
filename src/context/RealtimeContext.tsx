'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { dbStore } from '@/lib/db-store';
import { playChime } from '@/lib/utils';
import { SiteRequirement, PaymentRecord } from '@/types';

export interface AppNotification {
  id: string;
  type: 'NEW_REQUIREMENT' | 'REQUIREMENT_APPROVED' | 'GRN_CREATED' | 'PAYMENT_DUE' | 'PAYMENT_APPROVED';
  title: string;
  message: string;
  data: unknown;
  timestamp: string;
  read: boolean;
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
}

const RealtimeContext = createContext<RealtimeContextType | undefined>(undefined);

const NOTIFS_STORAGE_KEY = 'siteprocure_notifications';

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [activePopupItem, setActivePopupItem] = useState<SiteRequirement | PaymentRecord | null>(null);
  const [popupType, setPopupType] = useState<'requirement' | 'payment' | null>(null);

  useEffect(() => {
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
      }
    } catch {
      // ignore
    }
  }, []);

  const saveNotifs = useCallback((notifs: AppNotification[]) => {
    try {
      localStorage.setItem(NOTIFS_STORAGE_KEY, JSON.stringify(notifs));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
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
      };

      setNotifications((prev) => {
        const updated = [newNotif, ...prev];
        saveNotifs(updated);
        return updated;
      });

      // Play alert chime
      playChime('notification');

      // If new requirement or payment due, display spring slide-in popup
      if (payload.type === 'NEW_REQUIREMENT') {
        setActivePopupItem(payload.data as SiteRequirement);
        setPopupType('requirement');
      } else if (payload.type === 'PAYMENT_DUE') {
        setActivePopupItem(payload.data as PaymentRecord);
        setPopupType('payment');
      }
    });

    return () => unsubscribe();
  }, [saveNotifs]);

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

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <RealtimeContext.Provider
      value={{
        notifications,
        unreadCount,
        markAsRead,
        markAllAsRead,
        activePopupItem,
        popupType,
        dismissPopup,
        openPopupForRequirement,
        openPopupForPayment,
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

