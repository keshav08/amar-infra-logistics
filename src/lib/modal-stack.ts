'use client';

import { useEffect, useRef } from 'react';

type ModalCloseHandler = () => void;

interface ModalEntry {
  id: string;
  close: ModalCloseHandler;
  priority: number;
}

let modalStack: ModalEntry[] = [];
let isHandlingPopState = false;
let ignoringPopStateCount = 0;
let listenersInitialized = false;

function initGlobalListeners() {
  if (typeof window === 'undefined' || listenersInitialized) return;
  listenersInitialized = true;

  // Global Escape keydown listener (Capture phase to ensure highest responsiveness)
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc' || e.keyCode === 27) {
        if (modalStack.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          // Pop and dismiss the topmost modal
          const top = modalStack[modalStack.length - 1];
          top.close();
        }
      }
    },
    true
  );

  // Global popstate (Browser Back button / swipe back gesture) listener
  window.addEventListener('popstate', (_e: PopStateEvent) => {
    if (ignoringPopStateCount > 0) {
      ignoringPopStateCount--;
      return;
    }

    if (modalStack.length > 0) {
      const top = modalStack[modalStack.length - 1];
      isHandlingPopState = true;
      try {
        top.close();
      } finally {
        isHandlingPopState = false;
      }
    }
  });
}

export function registerModal(id: string, close: ModalCloseHandler, priority = 0) {
  if (typeof window === 'undefined') return () => {};
  initGlobalListeners();

  // Push state to browser history
  const stateObj = { modalId: id, ts: Date.now() };
  try {
    window.history.pushState(stateObj, '', window.location.href);
  } catch {
    // ignore
  }

  modalStack = modalStack.filter((m) => m.id !== id);
  modalStack.push({ id, close, priority });
  // Sort ascending by priority so the highest priority modal is at the end of the array
  modalStack.sort((a, b) => a.priority - b.priority);

  return () => {
    unregisterModal(id);
  };
}

export function unregisterModal(id: string) {
  if (typeof window === 'undefined') return;

  const index = modalStack.findIndex((m) => m.id === id);
  if (index !== -1) {
    modalStack.splice(index, 1);

    // If modal was dismissed via UI (Escape or click, not popstate), pop the history entry
    if (!isHandlingPopState) {
      try {
        if (window.history.state && window.history.state.modalId === id) {
          ignoringPopStateCount++;
          window.history.back();
        }
      } catch {
        // ignore
      }
    }
  }
}

export function useModalDismiss({
  isOpen,
  onDismiss,
  modalId,
  priority = 10,
}: {
  isOpen: boolean;
  onDismiss: () => void;
  modalId: string;
  priority?: number;
}) {
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!isOpen) return;

    const unregister = registerModal(modalId, () => onDismissRef.current(), priority);
    return () => {
      unregister();
    };
  }, [isOpen, modalId, priority]);
}

