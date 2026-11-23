'use client';

import React from 'react';
import { SiteMaster } from '@/types';
import { useLanguage } from '@/context/LanguageContext';
import { Building2, Plus, CheckCircle, Clock } from 'lucide-react';

interface SiteSwitcherBarProps {
  sites: SiteMaster[];
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
  onAddSite: () => void;
}

export function SiteSwitcherBar({
  sites,
  selectedSiteId,
  onSelectSite,
  onAddSite,
}: SiteSwitcherBarProps) {
  const { t } = useLanguage();

  return (
    <div className="w-full overflow-x-auto scrollbar-none py-1.5 scroll-smooth snap-x snap-mandatory -mx-3 px-3 sm:mx-0 sm:px-0">
      <div className="flex items-center gap-2 sm:gap-2.5 min-w-max">
        {/* "All Sites" Tile */}
        <button
          onClick={() => onSelectSite('all')}
          className={`snap-start group flex items-center gap-2.5 sm:gap-3 p-2.5 sm:p-3 rounded-2xl border text-left transition-all duration-200 min-h-[58px] active:scale-[0.98] ${
            selectedSiteId === 'all'
              ? 'bg-amber-500/15 border-amber-500/50 text-slate-100 shadow-lg shadow-amber-500/5 scale-[1.02]'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-xs transition-colors shrink-0 ${
              selectedSiteId === 'all'
                ? 'bg-amber-500 text-slate-950 font-black'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 group-hover:bg-slate-200 dark:group-hover:bg-slate-700'
            }`}
          >
            ALL
          </div>
          <div>
            <div className="font-bold text-xs text-slate-900 dark:text-slate-200 leading-tight">
              {t('all_sites')}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5">
              {sites.length} Active Sites
            </div>
          </div>
        </button>

        {/* Individual Site Tiles */}
        {sites.map((site) => {
          const isSelected = selectedSiteId === site.id;
          return (
            <button
              key={site.id}
              onClick={() => onSelectSite(site.id)}
              className={`snap-start group flex items-center gap-2.5 sm:gap-3 p-2.5 sm:p-3 rounded-2xl border text-left transition-all duration-200 min-h-[58px] active:scale-[0.98] ${
                isSelected
                  ? 'bg-amber-500/15 border-amber-500/50 text-slate-100 shadow-lg shadow-amber-500/5 scale-[1.02]'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-xs transition-colors shrink-0 ${
                  isSelected
                    ? 'bg-amber-500 text-slate-950 font-black'
                    : 'bg-slate-100 dark:bg-slate-800 text-amber-600 dark:text-amber-400/90 group-hover:bg-slate-200 dark:group-hover:bg-slate-700'
                }`}
              >
                {site.code}
              </div>

              <div>
                <div className="font-bold text-xs text-slate-900 dark:text-slate-200 truncate max-w-[125px] sm:max-w-[140px] leading-tight">
                  {site.name}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <span className="truncate max-w-[85px]">{site.incharge_name.split(' ')[0]}</span>
                  {site.open_requirements_count !== undefined && site.open_requirements_count > 0 && (
                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  )}
                </div>
              </div>
            </button>
          );
        })}

        {/* Add Site Tile */}
        <button
          onClick={onAddSite}
          className="snap-start flex items-center gap-2 px-3.5 py-2.5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-amber-500/60 bg-slate-50 dark:bg-slate-900/50 text-slate-600 dark:text-slate-400 hover:text-amber-500 text-xs font-bold transition-all min-h-[58px] active:scale-[0.98]"
        >
          <div className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center">
            <Plus className="w-4 h-4" />
          </div>
          <span className="whitespace-nowrap">{t('add_site')}</span>
        </button>
      </div>
    </div>
  );
}
