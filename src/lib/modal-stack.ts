'use client';

import { useEffect, useRef } from 'react';

type ModalCloseHandler = () => void;

interface ModalEntry {
  id: string;
  close: ModalCloseHandler;
  priority: number;
}

let modalStack: ModalEntry[] = [];

/**
 * Discard guards (client 15 Dec, item 5): a form that holds typing names its modal and says what would be lost
 * ("Discard 3 lines?"). Escape, Back and the form's own X then ask before closing; a click outside never closes it.
 */
const guards = new Map<string, () => string | null>();

export interface DiscardRequest {
  message: string;
  discard: () => void;
  keep: () => void;
}
let pendingDiscard: DiscardRequest | null = null;
const discardListeners = new Set<(r: DiscardRequest | null) => void>();
const showDiscard = (r: DiscardRequest | null) => {
  pendingDiscard = r;
  discardListeners.forEach((l) => l(r));
};

/** The confirm "Discard …?" waiting for an answer, for the one host that shows it. */
export function subscribeDiscard(listener: (r: DiscardRequest | null) => void): () => void {
  discardListeners.add(listener);
  listener(pendingDiscard);
  return () => discardListeners.delete(listener);
}

/** Sets (or clears, with null) what closing this modal would lose. */
export function setModalGuard(id: string, guard: (() => string | null) | null) {
  if (guard) guards.set(id, guard);
  else guards.delete(id);
}

/**
 * Closes now when nothing would be lost; otherwise asks first. `fromBack`: the history entry is already gone, so
 * "Keep editing" puts it back, and Back still works once more.
 */
export function closeWithGuard(id: string, close: () => void, fromBack = false) {
  confirmDiscard(guards.get(id)?.() ?? null, close, fromBack ? id : undefined);
}

/**
 * Asks `message` ("Discard 3 lines?") and closes only on "Discard"; no message closes at once. `backOf`: the modal
 * whose history entry Back already took, put back on "Keep editing".
 */
export function confirmDiscard(message: string | null, close: () => void, backOf?: string) {
  const id = backOf;
  const fromBack = Boolean(backOf);
  if (!message) return close();
  showDiscard({
    message,
    discard: () => {
      showDiscard(null);
      close();
    },
    keep: () => {
      showDiscard(null);
      if (fromBack && typeof window !== 'undefined') {
        try {
          window.history.pushState({ modalId: id, ts: Date.now() }, '', window.location.href);
        } catch {
          // ignore
        }
      }
    },
  });
}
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
        if (pendingDiscard) {
          // Escape on "Discard …?" keeps the form
          e.preventDefault();
          e.stopPropagation();
          pendingDiscard.keep();
          return;
        }
        // Escape in a search box with its list open closes only the list (client 15 Dec, item 6)
        const target = e.target as HTMLElement | null;
        if (target?.getAttribute?.('aria-expanded') === 'true' && target.getAttribute('role') === 'combobox') return;
        if (modalStack.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          // Pop and dismiss the topmost modal, asking first when it holds typing
          const top = modalStack[modalStack.length - 1];
          closeWithGuard(top.id, top.close);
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

    if (pendingDiscard) {
      // Back while "Discard …?" is showing: keep the form, and put back the history entry Back just took
      showDiscard(null);
      try {
        window.history.pushState({ modalId: modalStack[modalStack.length - 1]?.id, ts: Date.now() }, '', window.location.href);
      } catch {
        // ignore
      }
      return;
    }
    if (modalStack.length > 0) {
      const top = modalStack[modalStack.length - 1];
      isHandlingPopState = true;
      try {
        closeWithGuard(top.id, top.close, true);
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


/**
 * A form's guard: `message` is what closing would lose ("Discard 3 lines?"), or null when nothing was entered.
 * Returns `askThenClose`, for the form's own X and Cancel: it asks the same question before calling `close`.
 */
export function useDiscardGuard(modalId: string | string[], message: string | null) {
  const messageRef = useRef(message);
  useEffect(() => {
    messageRef.current = message;
  }, [message]);
  // A form can sit in more than one registered layer (the page's and its own): each asks the same question
  const ids = Array.isArray(modalId) ? modalId : [modalId];
  const idsKey = ids.join('|');
  useEffect(() => {
    const list = idsKey.split('|');
    list.forEach((id) => setModalGuard(id, () => messageRef.current));
    return () => list.forEach((id) => setModalGuard(id, null));
  }, [idsKey]);
  return (close: () => void) => closeWithGuard(ids[0], close);
}
