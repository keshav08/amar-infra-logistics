'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { dateKeyToDisplay, dateLimitProblem, maskDateTyping, parseDisplayDate } from '@/lib/date-entry';

interface DateFieldProps {
  /** YYYY-MM-DD, or '' for none. */
  value: string;
  /** Called with YYYY-MM-DD when a whole, allowed date is typed or picked, and with '' when the box is cleared. */
  onChange: (dateKey: string) => void;
  id?: string;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  /** Classes for the box. Leave room on the right for the calendar button (pr-9). */
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
  /** Set by a form whose save stopped at this box: it shows red (Karan, 15 Dec). */
  'aria-invalid'?: boolean;
  'data-field'?: string;
}

/**
 * The one date box of the app (Changes.pdf 1.3): shows and takes DD/MM/YYYY typed by hand, the slashes added as he
 * types, and a calendar button inside the box opens the phone's own date picker. Saves YYYY-MM-DD. An impossible date
 * or one outside min and max is refused with a message, and the form will not submit while it stands.
 */
export function DateField({ value, onChange, id, min, max, required, disabled, className = '', ...rest }: DateFieldProps) {
  const autoId = useId();
  const boxId = id ?? `date-${autoId}`;
  const [text, setText] = useState(() => dateKeyToDisplay(value));
  const [problem, setProblem] = useState<string | undefined>();
  const [showProblem, setShowProblem] = useState(false);
  const boxRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);

  // A value set from outside (a default, a reset) shows in the box: adjusted while rendering, as React advises
  const [shownValue, setShownValue] = useState(value);
  if (value !== shownValue) {
    setShownValue(value);
    if (parseDisplayDate(text).key !== value) {
      setText(dateKeyToDisplay(value));
      setProblem(undefined);
    }
  }

  // The form refuses to submit while the box holds no allowed date
  useEffect(() => {
    boxRef.current?.setCustomValidity(problem ?? '');
  }, [problem]);

  const accept = (shown: string) => {
    setText(shown);
    if (!shown) {
      setProblem(undefined);
      onChange('');
      return;
    }
    if (shown.length < 10) {
      setProblem('Type the whole date as DD/MM/YYYY.');
      return;
    }
    const parsed = parseDisplayDate(shown);
    const why = parsed.problem ?? dateLimitProblem(parsed.key!, min, max);
    setProblem(why);
    setShowProblem(Boolean(why));
    if (!why) onChange(parsed.key!);
  };

  const openCalendar = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    try {
      picker.showPicker();
    } catch {
      picker.focus();
      picker.click();
    }
  };

  return (
    <div>
      <div className="relative">
        <input
          ref={boxRef}
          id={boxId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="DD/MM/YYYY"
          maxLength={10}
          value={text}
          onChange={(e) => accept(maskDateTyping(e.target.value))}
          onBlur={() => setShowProblem(Boolean(problem))}
          required={required}
          disabled={disabled}
          aria-invalid={(showProblem && problem) || rest['aria-invalid'] ? true : undefined}
          aria-describedby={showProblem && problem ? `${boxId}-problem` : undefined}
          data-date-value={value}
          data-min={min}
          data-max={max}
          className={`${className} pr-9`}
          aria-label={rest['aria-label']}
          data-testid={rest['data-testid']}
          data-field={rest['data-field']}
        />
        <button
          type="button"
          onClick={openCalendar}
          disabled={disabled}
          aria-label="Open the calendar"
          className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-teal-600 hover:bg-teal-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-500"
        >
          <Calendar className="w-3.5 h-3.5" />
        </button>
        {/* The phone's own calendar, opened by the button; it sits under the box so it opens in place */}
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value}
          min={min}
          max={max}
          disabled={disabled}
          onChange={(e) => {
            const key = e.target.value;
            setText(dateKeyToDisplay(key));
            const why = dateLimitProblem(key, min, max);
            setProblem(why);
            setShowProblem(Boolean(why));
            if (!why) onChange(key);
          }}
          className="absolute inset-x-0 bottom-0 h-0 w-full opacity-0 pointer-events-none"
        />
      </div>
      {showProblem && problem && (
        <p id={`${boxId}-problem`} role="alert" className="mt-1 text-xs font-semibold text-rose-600 dark:text-rose-400">
          {problem}
        </p>
      )}
    </div>
  );
}
