'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { calendarWeeks, dateKeyToDisplay, dateLimitProblem, shiftMonth } from '@/lib/date-entry';
import { useModalDismiss } from '@/lib/modal-stack';
import { todayDateKey } from '@/lib/utils';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WIDTH = 304;
const GAP = 8;
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The app's own calendar, opened from a date box. The phone's date picker could not be used for this: Safari on the
 * iPad opens it only from a date box that is itself on the screen, so the button did nothing there (Karan, 26 Dec
 * evening: "Calendar not showing"). It is drawn over the whole page, so a form that scrolls does not cut it.
 */
export function CalendarPopup({ id, anchor, value, min, max, onPick, onClose }: { id: string; anchor: React.RefObject<HTMLElement | null>; value: string; min?: string; max?: string; onPick: (dateKey: string) => void; onClose: () => void }) {
  const today = todayDateKey();
  const start = value || (max && today > max ? max : min && today < min ? min : today);
  const [month, setMonth] = useState(start.slice(0, 7));
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [year, monthNumber] = month.split('-').map(Number);
  // Escape and Back close the calendar, not the form behind it
  useModalDismiss({ isOpen: true, onDismiss: onClose, modalId: `calendar-${id}`, priority: 95 });

  useLayoutEffect(() => {
    const put = () => {
      const at = anchor.current?.getBoundingClientRect();
      const height = box.current?.offsetHeight ?? 360;
      if (!at) return;
      const below = at.bottom + 4;
      const top = below + height + GAP <= window.innerHeight ? below : at.top - height - 4 >= GAP ? at.top - height - 4 : Math.max(GAP, window.innerHeight - height - GAP);
      setPlace({ top, left: Math.max(GAP, Math.min(at.left, window.innerWidth - WIDTH - GAP)) });
    };
    put();
    window.addEventListener('resize', put);
    window.addEventListener('scroll', put, true);
    return () => {
      window.removeEventListener('resize', put);
      window.removeEventListener('scroll', put, true);
    };
  }, [anchor, month]);

  // The day picked (or today) takes the focus, for the arrow keys
  const focusDay = useRef(start);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay.current}"]`)?.focus({ preventScroll: true });
  }, [month, place]);

  const outside = (key: string) => Boolean(dateLimitProblem(key, min, max));
  const show = (next: string) => {
    focusDay.current = '';
    setMonth(next);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const from = (e.target as HTMLElement).dataset?.day;
    if (!step || !from) return;
    e.preventDefault();
    const day = new Date(`${from}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + step);
    const next = day.toISOString().slice(0, 10);
    focusDay.current = next;
    if (next.slice(0, 7) !== month) setMonth(next.slice(0, 7));
    else box.current?.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus();
  };
  const years = Array.from({ length: 12 }, (_, i) => Number(today.slice(0, 4)) + 1 - i);
  if (!years.includes(year)) years.push(year);
  const field = 'h-10 min-w-0 rounded-lg border border-line bg-surface text-sm font-bold text-fg px-1';
  const arrow = 'grid place-items-center w-10 h-10 shrink-0 rounded-lg text-fg hover:bg-surface-muted';

  // A click in here is not a click on the form's backdrop, though React passes it up to the form
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div className="fixed inset-0 z-[210]" onClick={(e) => { stop(e); onClose(); }} onMouseDown={stop} onPointerDown={stop} data-testid="calendar-scrim">
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="Calendar"
        data-testid="calendar"
        onClick={stop}
        onKeyDown={onKeyDown}
        style={{ width: WIDTH, left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? 'visible' : 'hidden' }}
        className="fixed rounded-2xl border border-line bg-surface text-fg shadow-2xl p-3"
      >
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => show(shiftMonth(month, -1))} aria-label="Month before" className={arrow} data-testid="calendar-before">
            <ChevronLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <select aria-label="Month" value={monthNumber} onChange={(e) => show(`${year}-${pad(Number(e.target.value))}`)} className={`${field} flex-1`}>
            {MONTHS.map((name, i) => (
              <option key={name} value={i + 1}>{name}</option>
            ))}
          </select>
          <select aria-label="Year" value={year} onChange={(e) => show(`${e.target.value}-${pad(monthNumber)}`)} className={`${field} w-19`}>
            {years.sort((a, b) => b - a).map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <button type="button" onClick={() => show(shiftMonth(month, 1))} aria-label="Month after" className={arrow} data-testid="calendar-after">
            <ChevronRight className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <div className="grid grid-cols-7 mt-2">
          {WEEKDAYS.map((d) => (
            <span key={d} className="h-7 grid place-items-center text-xs font-semibold text-fg-muted">{d}</span>
          ))}
          {calendarWeeks(month).flat().map((key, i) =>
            key ? (
              <button
                key={key}
                type="button"
                data-day={key}
                disabled={outside(key)}
                aria-label={dateKeyToDisplay(key)}
                aria-pressed={key === value}
                aria-current={key === today ? 'date' : undefined}
                onClick={() => onPick(key)}
                className={`h-10 rounded-lg text-sm font-bold tabular-nums disabled:text-fg-muted/50 disabled:font-normal disabled:cursor-not-allowed ${
                  key === value ? 'bg-teal-700 text-white' : key === today ? 'border-2 border-teal-600 text-fg' : 'text-fg enabled:hover:bg-surface-muted'
                }`}
              >
                {Number(key.slice(8))}
              </button>
            ) : (
              <span key={`blank-${i}`} />
            )
          )}
        </div>
        <div className="flex justify-between gap-2 mt-2">
          <button type="button" onClick={() => onPick(today)} disabled={outside(today)} className="h-10 px-3 rounded-lg text-sm font-bold text-teal-700 dark:text-teal-300 hover:bg-surface-muted disabled:opacity-50" data-testid="calendar-today">
            Today
          </button>
          <button type="button" onClick={onClose} className="h-10 px-3 rounded-lg text-sm font-bold text-fg hover:bg-surface-muted">
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
