'use client';

import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { decimalsTyped, formatQty, parseNumberInput } from '@/lib/amounts';

type NativeProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'inputMode' | 'min' | 'max' | 'step'>;

export interface NumberFieldProps extends NativeProps {
  /** The number held by the form; undefined (or 0) shows an empty box. */
  value: number | undefined | null;
  /** Called with what was typed: undefined when the box is empty. Never rounded. */
  onValueChange: (value: number | undefined) => void;
  /** Most decimals allowed: 3 for a quantity, 2 for money and rates (the default). */
  decimals?: number;
  /** Smallest value allowed (default 0, so no negatives). */
  min?: number;
  /** Largest value allowed, if any. */
  max?: number;
  /** Refuse a keystroke that would go above max (stock in hand, QA 1313), telling why through onRefused. */
  refuseAboveMax?: boolean;
  onRefused?: (typed: number) => void;
}

/** The same number, with an empty box and 0 counted alike (a cleared box the form keeps as 0 stays empty). */
const sameNumber = (a: number | undefined | null, b: number | undefined | null) => (a ?? 0) === (b ?? 0);
const textOf = (value: number | undefined | null) => (value === undefined || value === null || !Number.isFinite(value) || value === 0 ? '' : String(value));
/** Digits with one decimal point; commas and spaces as people type them in Indian amounts (1,51,200.50). */
const TYPABLE = /^-?[\d,\s]*\.?\d*$/;

/**
 * A box for a quantity, rate or amount. It keeps exactly what is typed: it can be left empty, it never puts a 0 in
 * front of what is typed, and it never rounds. A value with too many decimals, or out of range, is shown in red and
 * stops the form being saved, with a message saying why, instead of being changed silently.
 */
export function NumberField({ value, onValueChange, decimals = 2, min = 0, max, refuseAboveMax = false, onRefused, className = '', placeholder = '0', ...rest }: NumberFieldProps) {
  const [text, setText] = useState(() => textOf(value));
  // When the form changes the number itself (Fill Remaining, a reset), the box follows it
  const [seen, setSeen] = useState(value);
  if (!sameNumber(seen, value)) {
    setSeen(value);
    if (!sameNumber(parseNumberInput(text), value)) setText(textOf(value));
  }

  const typed = parseNumberInput(text);
  const problem =
    typed === undefined
      ? ''
      : decimalsTyped(text) > decimals
        ? decimals === 0
          ? 'Enter a whole number.'
          : `Use up to ${decimals} decimal${decimals === 1 ? '' : 's'}.`
        : typed < min
          ? min === 0
            ? 'Cannot be negative.'
            : `Must be at least ${formatQty(min)}.`
          : max !== undefined && typed > max
            ? `Cannot be more than ${formatQty(max)}.`
            : '';

  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.setCustomValidity(problem);
  }, [problem]);

  return (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      data-number-field=""
      placeholder={placeholder}
      value={text}
      aria-invalid={problem || rest['aria-invalid'] ? true : undefined}
      title={problem || rest.title}
      className={`${className} aria-[invalid=true]:border-red-500 aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-red-500`}
      onChange={(e) => {
        const next = e.target.value;
        if (!TYPABLE.test(next) || (min >= 0 && next.includes('-'))) return;
        const nextValue = parseNumberInput(next);
        if (refuseAboveMax && max !== undefined && nextValue !== undefined && nextValue > max) {
          onRefused?.(nextValue);
          return;
        }
        setText(next);
        setSeen(parseNumberInput(next));
        onValueChange(parseNumberInput(next));
      }}
    />
  );
}
