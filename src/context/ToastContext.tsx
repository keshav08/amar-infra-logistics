'use client';

import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { ViewOnlyError } from '@/lib/view-only';
import { CheckCircle2, AlertTriangle, Info, X, ShieldAlert } from 'lucide-react';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
  action?: ToastAction;
}

export interface ToastOptions {
  /** A button on the toast, e.g. "View" to open what it is about. */
  action?: ToastAction;
  /** How long it stays, in ms (default 4.2 s). */
  durationMs?: number;
}

interface ToastContextType {
  showToast: (message: string, type?: ToastType, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextType>({
  showToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, type: ToastType = 'success', options: ToastOptions = {}) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      // Two at most, so a burst of alerts never covers the screen
      setToasts((prev) => [...prev.slice(-1), { id, message, type, action: options.action }]);
      setTimeout(() => dismiss(id), options.durationMs ?? 4200);
    },
    [dismiss]
  );

  // A button a view-only login presses that nothing hid: the store refuses it, and this says why
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      if (e.error instanceof ViewOnlyError) showToast(e.error.message, 'warning');
    };
    window.addEventListener('error', onError);
    return () => window.removeEventListener('error', onError);
  }, [showToast]);

  const iconFor = (type: ToastType) => {
    switch (type) {
      case 'success':
        return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />;
      case 'warning':
        return <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />;
      case 'error':
        return <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0" />;
      default:
        return <Info className="w-4 h-4 text-teal-500 shrink-0" />;
    }
  };

  const borderFor = (type: ToastType) => {
    switch (type) {
      case 'success':
        return 'border-emerald-500/40';
      case 'warning':
        return 'border-amber-500/40';
      case 'error':
        return 'border-rose-500/40';
      default:
        return 'border-teal-500/40';
    }
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          // Phones: over the app bar, not over the page below it (which it hid for seconds at a time). Never at the
          // bottom, where it covered the buttons of the approval pop-up (a bottom sheet).
          className="fixed top-[max(env(safe-area-inset-top),6px)] sm:top-20 right-2 left-2 sm:left-auto sm:right-3 z-[90] flex flex-col gap-1.5 sm:w-96 pointer-events-none"
        >
          {toasts.map((item) => (
            <div
              key={item.id}
              className={`pointer-events-auto flex items-center gap-2.5 px-3 py-2.5 rounded-2xl bg-surface border ${borderFor(
                item.type
              )} shadow-2xl text-xs text-slate-900 dark:text-slate-100 animate-in fade-in slide-in-from-bottom-2 duration-150`}
            >
              {iconFor(item.type)}
              <span className="flex-1 font-semibold leading-snug line-clamp-2">{item.message}</span>
              {item.action && (
                <button
                  type="button"
                  onClick={() => {
                    item.action?.onClick();
                    dismiss(item.id);
                  }}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-bold"
                >
                  {item.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

