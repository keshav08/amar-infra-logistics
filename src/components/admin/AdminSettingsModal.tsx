'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { playChime } from '@/lib/utils';
import {
  X,
  Settings,
  Plus,
  Building,
  RotateCcw,
  CheckCircle2,
  Clock,
  Shield,
  Trash2,
} from 'lucide-react';

interface AdminSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AdminSettingsModal({ isOpen, onClose }: AdminSettingsModalProps) {
  const { t } = useLanguage();

  const sites = dbStore.getSites();
  const vendors = dbStore.getVendors();

  // New site form
  const [showAddSite, setShowAddSite] = useState(false);
  const [siteName, setSiteName] = useState('');
  const [siteCode, setSiteCode] = useState('');
  const [siteState, setSiteState] = useState('Chhattisgarh');
  const [siteAddress, setSiteAddress] = useState('');
  const [inchargeName, setInchargeName] = useState('');
  const [inchargePhone, setInchargePhone] = useState('+91 ');
  const [budget, setBudget] = useState(150000000);

  // SLA setting
  const [slaHours, setSlaHours] = useState(4);
  const [saveMsg, setSaveMsg] = useState('');

  if (!isOpen) return null;

  const handleCreateSite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteName || !siteCode) return;

    dbStore.addSite({
      name: siteName,
      code: siteCode.toUpperCase(),
      state: siteState,
      address: siteAddress || `${siteName}, ${siteState}`,
      incharge_name: inchargeName || 'Site Manager',
      incharge_phone: inchargePhone,
      allocated_budget: budget,
      spent_amount: 0,
      active: true,
    });

    playChime('success');
    setShowAddSite(false);
    setSiteName('');
    setSiteCode('');
  };

  const handleResetData = () => {
    if (confirm('Reset entire system database to initial demo state? All records will revert.')) {
      dbStore.resetToDefaults();
      playChime('notification');
      setSaveMsg('System database successfully re-seeded to default demo state.');
      setTimeout(() => setSaveMsg(''), 3000);
    }
  };

  return (
    <div className="fixed inset-0 z-60 bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 overflow-y-auto max-h-[92vh] space-y-4 text-slate-900 dark:text-slate-100 text-xs">
        {/* Mobile Pull Handle */}
        <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-1 sm:hidden shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-100">Amar Infra Administration</h3>
              <p className="text-[11px] text-slate-400">Masters, Sites, SLA Thresholds & Reset</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {saveMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>{saveMsg}</span>
          </div>
        )}

        {/* Section 1: Manage Sites */}
        <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-400 text-xs">Active Construction Sites ({sites.length})</span>
            <button
              onClick={() => setShowAddSite(!showAddSite)}
              className="text-amber-400 hover:underline flex items-center gap-1 font-bold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showAddSite ? 'Cancel' : '+ Add Site'}</span>
            </button>
          </div>

          {showAddSite && (
            <form onSubmit={handleCreateSite} className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 block mb-1">Site Code *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. BIL"
                    value={siteCode}
                    onChange={(e) => setSiteCode(e.target.value.toUpperCase())}
                    className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Site Project Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Bilaspur Express Link"
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 block mb-1">Incharge Name</label>
                  <input
                    type="text"
                    placeholder="Eng. Name"
                    value={inchargeName}
                    onChange={(e) => setInchargeName(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Incharge Phone</label>
                  <input
                    type="text"
                    value={inchargePhone}
                    onChange={(e) => setInchargePhone(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-950 border border-slate-800 px-2 text-slate-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold"
              >
                Save Site
              </button>
            </form>
          )}

          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {sites.map((s) => (
              <div
                key={s.id}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800/80 flex items-center justify-between"
              >
                <div>
                  <span className="font-bold text-slate-200">{s.name}</span>
                  <span className="text-[10px] text-amber-400 font-mono ml-2">({s.code})</span>
                </div>
                <span className="text-[10px] text-slate-400">Incharge: {s.incharge_name}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Section 2: SLA Configuration */}
        <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-400 text-xs">Approval SLA Threshold</span>
            <span className="font-mono text-amber-400 font-bold">{slaHours} Hours</span>
          </div>
          <p className="text-[11px] text-slate-400">
            Requirements pending longer than this threshold trigger priority escalation badges.
          </p>
          <input
            type="range"
            min="1"
            max="24"
            value={slaHours}
            onChange={(e) => setSlaHours(parseInt(e.target.value))}
            className="w-full accent-amber-500"
          />
        </div>

        {/* Section 3: Re-seed / Reset Data */}
        <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
          <span className="font-bold text-rose-400 text-xs">Reset Demonstration State</span>
          <p className="text-[11px] text-slate-400">
            Revert all Requirements, POs, GRNs, and payments back to clean pre-seeded data for presentation.
          </p>
          <button
            onClick={handleResetData}
            className="py-2.5 px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 font-bold flex items-center justify-center gap-2 w-full"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset Database to Seed State</span>
          </button>
        </div>
      </div>
    </div>
  );
}

