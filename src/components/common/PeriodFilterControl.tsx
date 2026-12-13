'use client';

import React, { useState, useRef, useEffect } from 'react';
import { usePeriodFilter, PRESET_LABELS, PeriodPreset } from '@/context/PeriodFilterContext';
import { Calendar, ChevronDown, Check, ArrowRight } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { DateField } from '@/components/common/DateField';

interface PeriodFilterControlProps {
  isOpen?: boolean;
  onToggle?: () => void;
  onClose?: () => void;
}

export function PeriodFilterControl({
  isOpen: controlledOpen,
  onToggle,
  onClose,
}: PeriodFilterControlProps = {}) {
  const { preset, range, setPreset, setCustomRange, presetLabel, presetShortLabel } = usePeriodFilter();
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : internalOpen;
  const setIsOpen = (next: boolean) => {
    if (isControlled) {
      if (!next) onClose?.();
    } else {
      setInternalOpen(next);
    }
  };
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Custom date inputs
  const [customFrom, setCustomFrom] = useState(range.from);
  const [customTo, setCustomTo] = useState(range.to);

  // Sync inputs with current range
  useEffect(() => {
    const t = setTimeout(() => {
      setCustomFrom(range.from);
      setCustomTo(range.to);
    }, 0);
    return () => clearTimeout(t);
  }, [range.from, range.to]);

  // Click outside to close (when uncontrolled)
  useEffect(() => {
    if (isControlled || !internalOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setInternalOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isControlled, internalOpen]);

  const presets: PeriodPreset[] = [
    'today',
    'yesterday',
    'this_week',
    'this_month',
    'last_month',
    'this_quarter',
    'this_financial_year',
    'all_time',
    'custom',
  ];

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (customFrom && customTo && customFrom <= customTo) {
      setCustomRange(customFrom, customTo);
      setIsOpen(false);
    }
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Active Period Chip */}
      <button
        type="button"
        onClick={() => (isControlled ? onToggle?.() : setInternalOpen(!internalOpen))}
        className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 hover:bg-teal-500/15 dark:bg-teal-500/10 dark:hover:bg-teal-500/20 text-teal-800 dark:text-teal-300 font-semibold text-xs transition-all shadow-sm active:scale-95 min-h-[38px] sm:min-h-[40px]"
        title={`Filter by period: ${presetLabel} (${range.from} to ${range.to})`}
      >
        <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
        <div className="flex items-center gap-1 min-w-0">
          {/* The short label up to a tablet, the dates only on a wide screen: the header must fit (QA 1112, defect 10) */}
          <span className="truncate max-w-[110px] lg:max-w-[180px]">
            <span className="lg:hidden">{presetShortLabel}</span>
            <span className="hidden lg:inline">{presetLabel}</span>
          </span>
          <span className="hidden xl:inline text-xs text-teal-700/80 dark:text-teal-400/80 font-normal">
            ({range.from} to {range.to})
          </span>
        </div>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Flyout Menu */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="fixed left-3 right-3 top-[68px] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-80 rounded-xl bg-surface border border-line shadow-xl p-3 z-50 text-slate-800 dark:text-slate-100"
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-500 dark:text-slate-400">
              <span>Select Active Period</span>
              <span className="text-xs lowercase font-normal">url synced</span>
            </div>

            {/* Presets List */}
            <div className="space-y-1">
              {presets.map((p) => {
                const isSelected = preset === p;
                return (
                  <button
                    key={p}
                    onClick={() => {
                      if (p !== 'custom') {
                        setPreset(p);
                        setIsOpen(false);
                      } else {
                        setPreset('custom');
                      }
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 font-bold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span>{PRESET_LABELS[p]}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />}
                  </button>
                );
              })}
            </div>

            {/* Custom Range Inputs (Shown when custom is selected) */}
            {preset === 'custom' && (
              <form onSubmit={handleApplyCustom} className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label htmlFor="period-custom-from" className="block text-xs text-slate-500 font-medium mb-1">From</label>
                    <DateField
                      id="period-custom-from"
                      value={customFrom}
                      onChange={setCustomFrom}
                      className="w-full h-8 px-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="period-custom-to" className="block text-xs text-slate-500 font-medium mb-1">To</label>
                    <DateField
                      id="period-custom-to"
                      value={customTo}
                      onChange={setCustomTo}
                      className="w-full h-8 px-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                      required
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full py-1.5 px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold text-xs flex items-center justify-center gap-1 transition-all"
                >
                  <span>Apply Custom Range</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </form>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

