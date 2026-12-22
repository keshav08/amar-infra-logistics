'use client';

import React, { useId, useState } from 'react';
import { stepIndex } from '@/lib/keyboard-entry';

export interface SuggestOption {
  key: string;
  label: string;
  /** Shown at the right of the option: "120 PC" in hand. */
  hint?: string;
}

export interface SuggestBoxStyles {
  input: string;
  list: string;
  option: string;
  optionActive: string;
  optionIdle: string;
}

/**
 * A box with its own suggestion list right under it (client 11 Dec, item 6; 15 Dec, items 6 and 7): the PO's item
 * names and Issue from stock's items both use it. The list takes its place in the page, so what is below moves down
 * instead of being covered. Down and Up move through the options, Enter picks the highlighted one, Escape closes
 * the list (and only the list), and it closes when the box loses focus.
 */
export function SuggestBox({
  value,
  onType,
  options,
  onPick,
  ariaLabel,
  listLabel,
  placeholder,
  styles,
  listTestId,
  invalid = false,
  autoFocus = false,
  openOnFocus = true,
  inputClassName = '',
  id,
  inputTestId,
  disabled = false,
}: {
  value: string;
  onType: (value: string) => void;
  /** What matches what is typed, already in order and cut to a sensible length. */
  options: SuggestOption[];
  onPick: (option: SuggestOption) => void;
  ariaLabel: string;
  listLabel: string;
  placeholder?: string;
  styles: SuggestBoxStyles;
  listTestId?: string;
  invalid?: boolean;
  autoFocus?: boolean;
  openOnFocus?: boolean;
  inputClassName?: string;
  /** For a label outside the box. */
  id?: string;
  inputTestId?: string;
  disabled?: boolean;
}) {
  const listId = useId();
  const [open, setOpen] = useState(autoFocus);
  const [activeIndex, setActiveIndex] = useState(-1);
  const shown = open ? options : [];
  const active = activeIndex < shown.length ? activeIndex : -1;
  const pick = (option: SuggestOption) => {
    onPick(option);
    setOpen(false);
    setActiveIndex(-1);
  };
  return (
    <div className="flex-1 min-w-0">
      <input
        type="text"
        id={id}
        data-testid={inputTestId}
        disabled={disabled}
        value={value}
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={() => openOnFocus && setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (shown.length > 0) setOpen(false);
          } else if (e.key === 'ArrowDown' && shown.length > 0) {
            e.preventDefault();
            setActiveIndex(stepIndex(active, shown.length, 1));
          } else if (e.key === 'ArrowUp' && shown.length > 0) {
            e.preventDefault();
            setActiveIndex(stepIndex(active, shown.length, -1));
          } else if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === 'Enter' && active >= 0 && shown[active]) {
            e.preventDefault();
            pick(shown[active]);
          }
        }}
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={`${styles.input} ${inputClassName}`}
      />
      {shown.length > 0 && (
        <ul id={listId} role="listbox" aria-label={listLabel} data-testid={listTestId} className={styles.list}>
          {shown.map((option, i) => (
            <li
              key={option.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              // Keeps the focus in the box, so picking is not lost to its blur
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(option)}
              className={`${styles.option} ${i === active ? styles.optionActive : styles.optionIdle} ${option.hint ? 'flex items-center justify-between gap-3' : ''}`}
            >
              {option.hint ? (
                <>
                  <span className="truncate">{option.label}</span>
                  <span className="font-mono opacity-70 whitespace-nowrap">{option.hint}</span>
                </>
              ) : (
                option.label
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
