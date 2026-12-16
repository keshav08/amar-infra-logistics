'use client';

import { useState, type KeyboardEvent } from 'react';

/**
 * Keyboard entry as people used to Excel expect it (client 15 Dec, item 6).
 *
 * In a search-and-pick list, Down and Up move through the options, Enter picks the highlighted one and Escape
 * closes the list. Enter in a box never submits a form: it moves to the next box, and saving takes a click or tap
 * on the save button. A form that should still submit on Enter (signing in) says so with data-enter-submits.
 */

/** The next index for Down (+1) or Up (-1), going round; -1 (nothing highlighted) starts at the first or last. */
export function stepIndex(current: number, count: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return step === 1 ? 0 : count - 1;
  return (current + step + count) % count;
}

/**
 * Arrow keys for a list under a search box. Spread `onKeyDown` on the box; `active` is the highlighted option (-1:
 * none). `onPick` gets the index picked with Enter; `onClose`, when given, runs on Escape.
 */
export function useListKeys(count: number, onPick: (index: number) => void, onClose?: () => void) {
  const [active, setActive] = useState(-1);
  const highlighted = active < count ? active : -1;
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown' && count > 0) {
      e.preventDefault();
      setActive(stepIndex(highlighted, count, 1));
    } else if (e.key === 'ArrowUp' && count > 0) {
      e.preventDefault();
      setActive(stepIndex(highlighted, count, -1));
    } else if (e.key === 'Enter') {
      // Never submits the form; picks the highlighted option when there is one
      e.preventDefault();
      if (highlighted >= 0) {
        onPick(highlighted);
        setActive(-1);
      }
    } else if (e.key === 'Escape' && onClose) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      setActive(-1);
    }
  };
  return { active: highlighted, setActive, onKeyDown };
}

const SKIP_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden', 'range', 'color']);

/** Whether Enter in this element should move on rather than submit: a typing box, not a button or a text area. */
export function entersMoveOn(el: { tagName: string; type?: string; closest?: (sel: string) => unknown } | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  if (SKIP_TYPES.has((el.type || 'text').toLowerCase())) return false;
  return !el.closest?.('[data-enter-submits]');
}

const FIELD = 'input, select, textarea';

/** The box after `el` in its form (or its dialog, or the page) that can take typing, or null at the last one. */
export function nextField(el: HTMLElement): HTMLElement | null {
  const scope = el.closest('form, [role="dialog"]') ?? document.body;
  const fields = [...scope.querySelectorAll<HTMLElement>(FIELD)].filter((f) => {
    const input = f as HTMLInputElement;
    if (input.disabled || input.readOnly || f.tabIndex < 0) return false;
    if (f.tagName === 'INPUT' && SKIP_TYPES.has((input.type || 'text').toLowerCase()) && input.type !== 'checkbox' && input.type !== 'radio') return false;
    return f.offsetParent !== null;
  });
  const at = fields.indexOf(el);
  return at >= 0 && at < fields.length - 1 ? fields[at + 1] : null;
}

/**
 * Installs "Enter moves to the next box" for the whole page. It listens after the boxes' own handlers, so a list that
 * picks its highlighted option on Enter (and says so with preventDefault) keeps working.
 */
export function installEnterMovesOn(doc: Document = document): () => void {
  const onKey = (e: globalThis.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const el = e.target as HTMLElement | null;
    if (!el || !entersMoveOn(el as unknown as HTMLInputElement)) return;
    e.preventDefault();
    const next = nextField(el);
    if (next) {
      next.focus();
      if (next instanceof HTMLInputElement && typeof next.select === 'function' && !['checkbox', 'radio'].includes(next.type)) {
        try {
          next.select();
        } catch {
          // some input types (date) cannot select
        }
      }
    }
  };
  doc.addEventListener('keydown', onKey);
  return () => doc.removeEventListener('keydown', onKey);
}
