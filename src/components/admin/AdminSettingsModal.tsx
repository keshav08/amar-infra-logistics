'use client';

import React, { useState } from 'react';
import { StepLimits } from '@/components/explorer/StepLimits';
import { BillingCompaniesSetting } from '@/components/admin/BillingCompaniesSetting';
import { grnVerifierIds, verifierChoices } from '@/lib/grn-verify';
import { listedDirectorNames } from '@/lib/directors';
import { dbStore } from '@/lib/db-store';
import { grnPhotosRequired } from '@/lib/grn-rules';
import { purchaseHeadReceivesOn } from '@/lib/transport-dept';
import { useAuth } from '@/context/AuthContext';
import { DeletedEntriesList } from '@/components/common/DeleteEntry';
import { useLanguage } from '@/context/LanguageContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { playChime, formatINR, formatDate } from '@/lib/utils';
import {
  X,
  ArrowLeft,
  Settings,
  Plus,
  Building,
  RotateCcw,
  CheckCircle2,
  Clock,
  AlertCircle,
  Check,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { NumberField } from '@/components/common/NumberField';
import { PartyBankDetailsModal } from '@/components/payment/PartyBankDetails';
import { hasBankDetails } from '@/lib/party-bank';

interface AdminSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AdminSettingsModal({ isOpen, onClose }: AdminSettingsModalProps) {
  const { t } = useLanguage();
  const { currentUser } = useAuth();

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen,
    onDismiss: onClose,
    modalId: 'admin-settings-modal',
    priority: 10,
  });

  const approvedSites = dbStore.getSites(true);
  const pendingSites = dbStore.getPendingSites();

  // Sub-tab view in Sites Management: 'pending' | 'active' | 'add'
  const [siteViewTab, setSiteViewTab] = useState<'pending' | 'active' | 'add'>(
    pendingSites.length > 0 ? 'pending' : 'active'
  );

  // New site form state
  const [siteName, setSiteName] = useState('');
  const [siteCode, setSiteCode] = useState('');
  const [siteState, setSiteState] = useState('Chhattisgarh');
  const [siteAddress, setSiteAddress] = useState('');
  const [inchargeName, setInchargeName] = useState('');
  const [inchargePhone, setInchargePhone] = useState('+91 ');
  const [budget, setBudget] = useState(150000000);
  const [autoApproveAsAdmin, setAutoApproveAsAdmin] = useState(currentUser.role === 'director');

  // SLA setting
  const [slaHours, setSlaHours] = useState(4);
  const [saveMsg, setSaveMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [decliningSiteId, setDecliningSiteId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [newDirectorName, setNewDirectorName] = useState('');
  const [verifiers, setVerifiers] = useState<[string, string] | null>(null);
  const [quotesAbove, setQuotesAbove] = useState<string | null>(null);
  const [showBankDetails, setShowBankDetails] = useState(false);

  if (!isOpen) return null;

  // The Director's switch for everyone: read from the synced settings on every render
  const pastDatesSetting = dbStore.getAppSettings();
  const allowPastDates = pastDatesSetting.allow_past_requirement_dates;
  const togglePastDates = () => {
    try {
      dbStore.setAllowPastRequirementDates(!allowPastDates, currentUser);
      setErrorMsg('');
      setSaveMsg(
        !allowPastDates
          ? 'Requirements can now be dated any day up to today.'
          : 'Requirements can now be dated only from the 1st of this month.'
      );
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
    }
  };

  // Deleting wrong entries (Changes.pdf 3.1): off by default, on until the Director turns it off
  const deletingOn = Boolean(pastDatesSetting.allow_deleting_entries);
  const toggleDeleting = () => {
    try {
      dbStore.setAllowDeletingEntries(!deletingOn, currentUser);
      setErrorMsg('');
      setSaveMsg(!deletingOn ? 'Deleting is on. Turn it off when the wrong entries are gone.' : 'Deleting is off.');
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
    }
  };

  // Who makes logins (Sunny, 23 Dec): people may ask for one, unless the Director turns that off
  const signUpOpen = pastDatesSetting.sign_up_open !== false;
  const toggleSignUp = () => {
    try {
      dbStore.setSignUpOpen(!signUpOpen, currentUser);
      setErrorMsg('');
      setSaveMsg(!signUpOpen ? 'People can ask for an account on the sign-in page.' : 'Only you make logins now.');
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
    }
  };

  // Stock count update (client 15 Dec, item 4): off by default, a banner while on
  const stockCountOn = Boolean(pastDatesSetting.allow_stock_count);
  const toggleStockCount = () => {
    try {
      dbStore.setAllowStockCount(!stockCountOn, currentUser);
      setErrorMsg('');
      setSaveMsg(!stockCountOn ? 'Stock count update is on. Turn it off when the count is done.' : 'Stock count update is off.');
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
    }
  };

  // Purchase Head and Purchase Associate verify & receive at sites (Sunny, 21 and 28 Dec): on unless the Director turns it off
  const purchaseHeadGRNOn = purchaseHeadReceivesOn(pastDatesSetting);
  const togglePurchaseHeadGRN = () => {
    try {
      dbStore.setAllowPurchaseHeadGRN(!purchaseHeadGRNOn, currentUser);
      setErrorMsg('');
      setSaveMsg(!purchaseHeadGRNOn ? 'Purchase Heads and Purchase Associates can verify and receive at sites.' : 'Only site engineers (and you) receive at sites now.');
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
    }
  };

  // The two people who verify each receipt before its bill is paid (Sunny, 22 Dec): off until both are picked
  const savedVerifiers = grnVerifierIds(pastDatesSetting);
  const verifierPick: [string, string] = verifiers ?? [savedVerifiers[0] ?? '', savedVerifiers[1] ?? ''];
  const verifierOptions = verifierChoices(dbStore.getUsers());
  const saveVerifiers = (ids: string[]) => {
    try {
      const saved = grnVerifierIds(dbStore.setGRNVerifiers(ids, currentUser));
      setVerifiers(null);
      setErrorMsg('');
      setSaveMsg(saved.length > 0 ? 'Saved. Both must verify each new receipt before its bill can be paid.' : 'Receipts no longer wait for two people.');
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
    }
  };

  const photosRequired = grnPhotosRequired(pastDatesSetting);
  const togglePhotosRequired = () => {
    try {
      dbStore.setGrnPhotosRequired(!photosRequired, currentUser);
      setErrorMsg('');
      setSaveMsg(
        !photosRequired
          ? 'Receipts now need the PDF of their documents.'
          : 'The GRN document is now optional.'
      );
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
    }
  };

  // Directors without a login, offered with the Director accounts when an approval names which Director approved
  const directorNames = [...listedDirectorNames(pastDatesSetting)];
  const directorAccounts = dbStore.getDirectorChoices().filter((d) => d.userId);
  const saveDirectorNames = (names: string[], message: string) => {
    try {
      dbStore.setDirectorNames(names, currentUser);
      setErrorMsg('');
      setSaveMsg(message);
      setTimeout(() => setSaveMsg(''), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change the Directors list.');
    }
  };
  const addDirectorName = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newDirectorName.replace(/\s+/g, ' ').trim();
    if (!name) return;
    const key = name.toLowerCase();
    if ([...directorNames, ...directorAccounts.map((d) => d.name)].some((n) => n.trim().toLowerCase() === key)) {
      setErrorMsg(`${name} is already on the list.`);
      return;
    }
    saveDirectorNames([...directorNames, name], `${name} added to the Directors list.`);
    setNewDirectorName('');
  };

  const handleCreateSite = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!siteName.trim() || !siteCode.trim()) {
      setErrorMsg('Site project name and code are required.');
      return;
    }

    const cleanCode = siteCode.trim().toUpperCase();
    if (cleanCode.length > 5) {
      setErrorMsg('Site code should be 3-4 letters (e.g. BIL, JGD).');
      return;
    }

    const isDirector = currentUser.role === 'director';
    const shouldAutoApprove = isDirector && autoApproveAsAdmin;

    dbStore.addSite(
      {
        name: siteName.trim(),
        code: cleanCode,
        state: siteState,
        address: siteAddress.trim() || `${siteName.trim()}, ${siteState}`,
        incharge_name: inchargeName.trim() || 'Site Incharge',
        incharge_phone: inchargePhone.trim(),
        allocated_budget: budget,
        spent_amount: 0,
        active: shouldAutoApprove,
      },
      currentUser.name,
      currentUser.role,
      shouldAutoApprove
    );

    playChime('success');
    if (shouldAutoApprove) {
      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.6 } });
      } catch {}
      setSaveMsg(`Site "${siteName}" (${cleanCode}) created and activated successfully.`);
      setSiteViewTab('active');
    } else {
      setSaveMsg(`Site proposal for "${siteName}" (${cleanCode}) submitted for Director / Admin approval.`);
      setSiteViewTab('pending');
    }

    setSiteName('');
    setSiteCode('');
    setSiteAddress('');
    setInchargeName('');
    setInchargePhone('+91 ');
    setTimeout(() => setSaveMsg(''), 4000);
  };

  const handleApproveSite = (siteId: string) => {
    dbStore.approveSite(siteId, currentUser.name);
    playChime('approve');
    try {
      confetti({ particleCount: 60, spread: 70, origin: { y: 0.6 } });
    } catch {}
    setSaveMsg(`Site proposal approved and activated for operations.`);
    setTimeout(() => setSaveMsg(''), 3000);
  };

  const handleConfirmRejectSite = (siteId: string) => {
    const reason = declineReason.trim() || 'Declined by administrator';
    dbStore.rejectSite(siteId, currentUser.name, reason);
    playChime('notification');
    setDecliningSiteId(null);
    setDeclineReason('');
    setSaveMsg(`Site proposal declined.`);
    setTimeout(() => setSaveMsg(''), 3000);
  };

  const handleConfirmResetData = () => {
    dbStore.resetToDefaults();
    playChime('notification');
    setConfirmingReset(false);
    setSaveMsg('System database successfully re-seeded to default demo state.');
    setTimeout(() => setSaveMsg(''), 3000);
  };

  return (
    <div className="fixed inset-0 z-60 bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 overflow-y-auto max-h-[92vh] space-y-4 text-slate-900 dark:text-slate-100 text-xs">
        {/* Mobile Pull Handle */}
        <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-1 sm:hidden shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                {t('admin_settings_title')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sites, approvals and system settings
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 transition-all"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <button
              onClick={onClose}
              className="p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-900 dark:hover:text-white"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {saveMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center gap-2 font-semibold animate-pulse">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{saveMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* SECTION 1: EXPANDABLE CONSTRUCTION SITES & ADMIN APPROVALS */}
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <div>
              <span className="font-extrabold text-slate-900 dark:text-slate-100 text-xs flex items-center gap-1.5">
                <Building className="w-4 h-4 text-amber-500" />
                <span>Sites</span>
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sites can be expanded across states. All new sites require Admin approval.
              </p>
            </div>

            {/* Sub-view switcher */}
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/80 dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSiteViewTab('pending')}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 ${
                  siteViewTab === 'pending'
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Pending</span>
                {pendingSites.length > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-xs font-black ${
                    siteViewTab === 'pending' ? 'bg-slate-950 text-amber-400' : 'bg-rose-500 text-white'
                  }`}>
                    {pendingSites.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setSiteViewTab('active')}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 ${
                  siteViewTab === 'active'
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>Active ({approvedSites.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setSiteViewTab('add')}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 ${
                  siteViewTab === 'add'
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Add Site</span>
              </button>
            </div>
          </div>

          {/* VIEW A: PENDING SITES AWAITING ADMIN APPROVAL */}
          {siteViewTab === 'pending' && (
            <div className="space-y-2.5">
              {pendingSites.length === 0 ? (
                <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-1">
                  <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto" />
                  <p className="font-bold text-slate-800 dark:text-slate-200">All sites approved</p>
                  <p className="text-xs text-slate-400">No sites are waiting for approval.</p>
                </div>
              ) : (
                pendingSites.map((site) => (
                  <div
                    key={site.id}
                    className="p-3.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-800/60 space-y-2.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-amber-500 text-slate-950 font-mono font-black text-xs">
                          {site.code}
                        </span>
                        <span className="font-extrabold text-sm text-slate-900 dark:text-slate-100">
                          {site.name}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 flex items-center gap-1 self-start sm:self-auto">
                        <Clock className="w-3 h-3" />
                        <span>Awaiting Admin Approval</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <div>
                        <span className="text-slate-400 block text-xs">Location & State:</span>
                        <span className="font-semibold">{site.address} ({site.state})</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-xs">Site Incharge:</span>
                        <span className="font-semibold">{site.incharge_name} • {site.incharge_phone}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-xs">Allocated Budget:</span>
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {formatINR(site.allocated_budget)}
                        </span>
                      </div>
                    </div>

                    {site.requested_by_name && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                        Proposed by {site.requested_by_name} {site.requested_at ? `on ${formatDate(site.requested_at)}` : ''}
                      </p>
                    )}

                    {/* Admin Actions */}
                    <div className="space-y-2 pt-1 border-t border-amber-200 dark:border-amber-800/40">
                      {decliningSiteId === site.id ? (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={declineReason}
                            onChange={(e) => setDeclineReason(e.target.value)}
                            placeholder="Reason for declining site proposal..."
                            className="flex-1 h-8 px-2.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-xs"
                          />
                          <div className="flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setDecliningSiteId(null);
                                setDeclineReason('');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleConfirmRejectSite(site.id)}
                              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold"
                            >
                              Confirm Decline
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDecliningSiteId(site.id);
                              setDeclineReason('');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-bold transition-all"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApproveSite(site.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black shadow transition-all flex items-center gap-1 active:scale-95"
                          >
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            <span>Approve & Activate Site</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* VIEW B: ACTIVE APPROVED SITES */}
          {siteViewTab === 'active' && (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {approvedSites.map((s) => (
                <div
                  key={s.id}
                  className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="min-w-[34px] px-1.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono font-bold text-amber-600 dark:text-amber-400 text-center text-xs shrink-0">
                      {s.code}
                    </span>
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900 dark:text-slate-100 truncate block">
                        {s.name}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 truncate block">
                        Incharge: {s.incharge_name} • {s.state}
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300 block">
                      {formatINR(s.allocated_budget)}
                    </span>
                    <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">
                      ✓ Approved & Active
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* VIEW C: ADD / PROPOSE NEW SITE FORM */}
          {siteViewTab === 'add' && (
            <form onSubmit={handleCreateSite} className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-800">
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  Register a new site
                </span>
                <span className="text-xs text-amber-600 dark:text-amber-400 font-semibold">
                  {currentUser.role === 'director' ? 'Admin Action' : 'Requires Admin Approval'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-slate-500 dark:text-slate-400 block mb-1 font-semibold">
                    Site Code (3-4 Letters) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={5}
                    placeholder="e.g. JGD, BLS, BMG"
                    value={siteCode}
                    onChange={(e) => setSiteCode(e.target.value.toUpperCase())}
                    className="w-full h-9 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 font-mono text-slate-900 dark:text-slate-100 font-bold focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="text-slate-500 dark:text-slate-400 block mb-1 font-semibold">
                    Site name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Jagdalpur Bypass, Bhilai Factory"
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 text-slate-900 dark:text-slate-100 font-semibold focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-slate-500 dark:text-slate-400 block mb-1 font-semibold">
                    State *
                  </label>
                  <select
                    value={siteState}
                    onChange={(e) => setSiteState(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 text-slate-900 dark:text-slate-100"
                  >
                    <option value="Chhattisgarh">Chhattisgarh</option>
                    <option value="Jharkhand">Jharkhand</option>
                    <option value="Madhya Pradesh">Madhya Pradesh</option>
                    <option value="Maharashtra">Maharashtra</option>
                    <option value="Odisha">Odisha</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-500 dark:text-slate-400 block mb-1 font-semibold">
                    Site Location / Address
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. NH-30 KM 45 to 80, or a town and street"
                    value={siteAddress}
                    onChange={(e) => setSiteAddress(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 text-slate-900 dark:text-slate-100 focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="text-slate-500 dark:text-slate-400 block mb-1 font-semibold">
                    Site Incharge Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. R. K. Verma"
                    value={inchargeName}
                    onChange={(e) => setInchargeName(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-slate-500 dark:text-slate-400 block mb-1 font-semibold">
                    Incharge Phone
                  </label>
                  <input
                    type="text"
                    value={inchargePhone}
                    onChange={(e) => setInchargePhone(e.target.value)}
                    className="w-full h-9 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 text-slate-900 dark:text-slate-100 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-500 dark:text-slate-400 block mb-1 font-semibold">
                    Allocated Budget (₹)
                  </label>
                  <NumberField
                    decimals={2}
                    value={budget}
                    onValueChange={(v) => setBudget(v ?? 0)}
                    aria-label="Allocated budget in rupees"
                    className="w-full h-9 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 text-slate-900 dark:text-slate-100 font-mono"
                  />
                </div>
              </div>

              {/* Admin auto-approve toggle */}
              {currentUser.role === 'director' ? (
                <div className="flex items-center gap-2 p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <input
                    type="checkbox"
                    id="autoApproveCheck"
                    checked={autoApproveAsAdmin}
                    onChange={(e) => setAutoApproveAsAdmin(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <label htmlFor="autoApproveCheck" className="text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer">
                    Approve and activate site immediately as Director / Admin
                  </label>
                </div>
              ) : (
                <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 text-xs">
                  <strong>Admin Gate Notice:</strong> This proposal will be submitted to Amar Agarwal (Director) for approval before becoming active.
                </div>
              )}

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black shadow-md transition-all active:scale-95"
              >
                {currentUser.role === 'director' && autoApproveAsAdmin
                  ? 'Register and activate the site'
                  : 'Send the site for approval'}
              </button>
            </form>
          )}
        </div>

        {/* Requirement dates: the current month only, or any past day (Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <span id="past-requirement-dates-label" className="block font-bold text-slate-900 dark:text-slate-100 text-xs">
                Allow past requirement dates
              </span>
              <p id="past-requirement-dates-help" className="text-xs text-slate-500 dark:text-slate-400">
                {allowPastDates
                  ? 'On: a requirement can be dated any day up to today, including earlier months.'
                  : 'Off: a requirement can be dated only from the 1st of the current month to today.'}{' '}
                Applies to everyone who raises requirements.{' '}
                {allowPastDates
                  ? 'You can also date an approval, PO, receipt or payment on an earlier day, to enter old purchases: never after today, never before the step before it.'
                  : 'On, it also lets you date an approval, PO, receipt or payment on an earlier day, to enter old purchases.'}
              </p>
              {pastDatesSetting.updated_by && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Settings last changed by {pastDatesSetting.updated_by}, {formatDate(pastDatesSetting.updated_at)}
                </p>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={allowPastDates}
              aria-labelledby="past-requirement-dates-label"
              aria-describedby="past-requirement-dates-help"
              onClick={togglePastDates}
              className={`relative shrink-0 w-11 h-6 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 ${
                allowPastDates ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${allowPastDates ? 'translate-x-5' : ''}`}
              />
            </button>
          </div>
        )}

        {/* How full this phone's storage is (enhancement 9): browsers keep about 5 million characters for the app */}
        {(() => {
          const use = dbStore.localStorageUse();
          const pct = Math.min(100, Math.round((use.total / 5_000_000) * 100));
          const biggest = Object.entries(use.byKey).sort((a, b) => b[1] - a[1])[0];
          const chars = (n: number) => (n >= 100_000 ? `${(n / 1_000_000).toFixed(1)} million` : `${Math.max(1, Math.round(n / 1000))} thousand`);
          return (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1" data-testid="storage-use">
              <span className="block font-bold text-slate-900 dark:text-slate-100 text-xs">This phone&apos;s storage for the app</span>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden" aria-hidden>
                <div className={`h-full ${pct >= 80 ? 'bg-rose-500' : pct >= 60 ? 'bg-amber-500' : 'bg-teal-500'}`} style={{ width: `${pct}%` }} />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                About {pct}% used ({chars(use.total)} of about 5 million characters)
                {biggest ? `; the largest is ${biggest[0].replace('siteprocure_', '').replace('_packed', '')} at ${chars(biggest[1])}` : ''}. Past 100%, this phone stops keeping a copy
                and needs signal to work.
              </p>
            </div>
          );
        })()}

        {/* Quotes before a big PO (enhancement 6): the PO amount from which 3 parties' quotes are needed (Director only) */}
        {currentUser.role === 'director' && (
          <form
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
            data-testid="quotes-setting"
            onSubmit={(e) => {
              e.preventDefault();
              const typed = (quotesAbove ?? '').trim();
              const amount = typed === '' ? 0 : Number(typed);
              try {
                dbStore.setQuotesRequiredAbove(amount, currentUser);
                setErrorMsg('');
                setQuotesAbove(null);
                setSaveMsg(amount > 0 ? `POs of ${formatINR(amount)} or more now need quotes from 3 parties.` : 'Quotes are now optional on every PO.');
                setTimeout(() => setSaveMsg(''), 3000);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Could not change the setting.');
              }
            }}
          >
            <label htmlFor="quotes-required-above" className="block font-bold text-slate-900 dark:text-slate-100 text-xs">
              Quotes needed for POs from (₹)
            </label>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {pastDatesSetting.quotes_required_above
                ? `Now: a PO of ${formatINR(pastDatesSetting.quotes_required_above)} or more needs quotes from 3 parties, its own included, and a reason when the cheapest is not taken. Leave empty and save to make quotes optional.`
                : 'Now: quotes are optional on every PO. Type an amount to ask for quotes from 3 parties on POs of that amount or more.'}
            </p>
            <div className="flex gap-2">
              <input
                id="quotes-required-above"
                type="number"
                inputMode="numeric"
                min={0}
                step={1000}
                value={quotesAbove ?? (pastDatesSetting.quotes_required_above ? String(pastDatesSetting.quotes_required_above) : '')}
                onChange={(e) => setQuotesAbove(e.target.value)}
                placeholder="e.g. 200000"
                className="flex-1 h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <button type="submit" className="h-9 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold">
                Save
              </button>
            </div>
          </form>
        )}

        {/* How long each step of a requirement may take, for the red on Lifecycle (Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2" data-testid="step-limits-setting">
            <h3 className="font-bold text-slate-900 dark:text-slate-100 text-xs">Time limit for each step</h3>
            <StepLimits user={currentUser} />
          </div>
        )}

        {/* The GRN document (one PDF): required or optional when goods are received (Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <span id="grn-photos-required-label" className="block font-bold text-slate-900 dark:text-slate-100 text-xs">
                GRN document required
              </span>
              <p id="grn-photos-required-help" className="text-xs text-slate-500 dark:text-slate-400">
                {photosRequired
                  ? 'On: goods can be received only with one PDF (or photos) of the challan or bill, the vehicle and any slip. "No document available" is not offered.'
                  : 'Off: the PDF is optional when goods are received, and "No document available" can be chosen with a reason.'}{' '}
                Applies to everyone who receives goods.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={photosRequired}
              aria-labelledby="grn-photos-required-label"
              aria-describedby="grn-photos-required-help"
              data-testid="grn-photos-required"
              onClick={togglePhotosRequired}
              className={`relative shrink-0 w-11 h-6 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 ${
                photosRequired ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${photosRequired ? 'translate-x-5' : ''}`}
              />
            </button>
          </div>
        )}

        {/* Deleting wrong entries (Changes.pdf 3.1): the switch, and every delete made (Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3" data-testid="deleting-setting">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <span id="allow-deleting-label" className="block font-bold text-slate-900 dark:text-slate-100 text-xs">
                  Allow deleting entries
                </span>
                <p id="allow-deleting-help" className="text-xs text-slate-500 dark:text-slate-400">
                  Whoever made an entry, and you, can delete it while this is on. A delete takes everything after it in the chain, and
                  needs a remark.
                </p>
                {deletingOn && (
                  <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                    Deleting is on
                    {pastDatesSetting.deleting_turned_on_by
                      ? ` (turned on by ${pastDatesSetting.deleting_turned_on_by}, ${formatDate(pastDatesSetting.deleting_turned_on_at ?? pastDatesSetting.updated_at)})`
                      : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={deletingOn}
                aria-labelledby="allow-deleting-label"
                aria-describedby="allow-deleting-help"
                data-testid="allow-deleting-switch"
                onClick={toggleDeleting}
                className={`relative shrink-0 w-11 h-6 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 ${
                  deletingOn ? 'bg-rose-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${deletingOn ? 'translate-x-5' : ''}`}
                />
              </button>
            </div>
            <div className="space-y-1">
              <span className="block font-bold text-slate-900 dark:text-slate-100 text-xs">Deleted entries</span>
              <DeletedEntriesList />
              <p className="text-xs text-slate-500 dark:text-slate-400">Tap a row for its remark and full list.</p>
            </div>
          </div>
        )}

        {/* Purchase Head verify & receive (Sunny, 21 Dec): the switch (Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" data-testid="purchase-head-grn-setting">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <span id="allow-purchase-head-grn-label" className="block font-bold text-slate-900 dark:text-slate-100 text-xs">
                  Purchase Head and Purchase Associate can verify &amp; receive (GRN)
                </span>
                <p id="allow-purchase-head-grn-help" className="text-xs text-slate-500 dark:text-slate-400">
                  While this is on, a Purchase Head or Purchase Associate can verify and receive POs and challans at every site except Transport
                  Dept, as the site engineer does. Turn it off when the sites receive their own material again.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={purchaseHeadGRNOn}
                aria-labelledby="allow-purchase-head-grn-label"
                aria-describedby="allow-purchase-head-grn-help"
                data-testid="allow-purchase-head-grn-switch"
                onClick={togglePurchaseHeadGRN}
                className={`relative shrink-0 w-11 h-6 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 ${
                  purchaseHeadGRNOn ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${purchaseHeadGRNOn ? 'translate-x-5' : ''}`}
                />
              </button>
            </div>
          </div>
        )}

        {/* The two people who verify the goods received (Sunny, 22 Dec; Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3" data-testid="grn-verifiers-setting">
            <div className="space-y-1">
              <span className="block font-bold text-slate-900 dark:text-slate-100 text-xs">Two people verify the goods received</span>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                The site receives as usual. Then both people verify each receipt on the GRN tab, and its bill cannot be paid until both have.
                Receipts recorded before you turn this on do not wait. Site engineers cannot be picked.
              </p>
              <p className="text-xs font-bold text-amber-700 dark:text-amber-300" data-testid="grn-verifiers-state">
                {savedVerifiers.length > 0
                  ? `On: ${savedVerifiers.map((id) => dbStore.getUsers().find((u) => u.id === id)?.name ?? 'an account that was deleted').join(' and ')}`
                  : 'Off: nobody is picked yet'}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {([0, 1] as const).map((slot) => (
                <select
                  key={slot}
                  aria-label={slot === 0 ? 'First person to verify' : 'Second person to verify'}
                  data-testid={`grn-verifier-${slot + 1}`}
                  value={verifierPick[slot]}
                  onChange={(e) => setVerifiers(slot === 0 ? [e.target.value, verifierPick[1]] : [verifierPick[0], e.target.value])}
                  className="h-11 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs"
                >
                  <option value="">{slot === 0 ? 'First person' : 'Second person'}</option>
                  {verifierOptions.map((u) => (
                    <option key={u.id} value={u.id} disabled={u.id === verifierPick[slot === 0 ? 1 : 0]}>{u.name}</option>
                  ))}
                </select>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => saveVerifiers(verifierPick)}
                disabled={!verifierPick[0] || !verifierPick[1]}
                data-testid="grn-verifiers-save"
                className="px-3 h-9 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-bold"
              >
                Save both people
              </button>
              {savedVerifiers.length > 0 && (
                <button type="button" onClick={() => saveVerifiers([])} data-testid="grn-verifiers-off" className="px-3 h-9 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold">
                  Turn off
                </button>
              )}
            </div>
          </div>
        )}

        {/* The companies vendors bill, and who makes logins (Sunny, 23 Dec; Director only) */}
        {currentUser.role === 'director' && <BillingCompaniesSetting actor={currentUser} />}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4" data-testid="sign-up-setting">
            <div className="space-y-1">
              <span id="sign-up-open-label" className="block font-bold text-slate-900 dark:text-slate-100 text-xs">
                People may ask for an account themselves
              </span>
              <p id="sign-up-open-help" className="text-xs text-slate-500 dark:text-slate-400">
                {signUpOpen
                  ? 'On: the sign-in page offers “New User Request”, and you approve each one. Turn it off to make every login yourself on the Users tab.'
                  : 'Off: only you make logins, with “Create login” on the Users tab.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={signUpOpen}
              aria-labelledby="sign-up-open-label"
              aria-describedby="sign-up-open-help"
              data-testid="sign-up-open-switch"
              onClick={toggleSignUp}
              className={`relative shrink-0 w-11 h-6 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 ${
                signUpOpen ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span aria-hidden="true" className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${signUpOpen ? 'translate-x-5' : ''}`} />
            </button>
          </div>
        )}

        {/* Stock count update (client 15 Dec, item 4): the switch (Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800" data-testid="stock-count-setting">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <span id="allow-stock-count-label" className="block font-bold text-slate-900 dark:text-slate-100 text-xs">
                  Allow stock count update
                </span>
                <p id="allow-stock-count-help" className="text-xs text-slate-500 dark:text-slate-400">
                  While this is on, T.D (with stock rights) and you can enter what was counted on the Stock page. Each difference is added as an
                  adjustment with its reason; nothing already entered is changed.
                </p>
                {stockCountOn && (
                  <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
                    Stock count update is on
                    {pastDatesSetting.stock_count_turned_on_by
                      ? ` (turned on by ${pastDatesSetting.stock_count_turned_on_by}, ${formatDate(pastDatesSetting.stock_count_turned_on_at ?? pastDatesSetting.updated_at)})`
                      : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={stockCountOn}
                aria-labelledby="allow-stock-count-label"
                aria-describedby="allow-stock-count-help"
                data-testid="allow-stock-count-switch"
                onClick={toggleStockCount}
                className={`relative shrink-0 w-11 h-6 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 ${
                  stockCountOn ? 'bg-amber-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${stockCountOn ? 'translate-x-5' : ''}`}
                />
              </button>
            </div>
          </div>
        )}

        {/* Which Directors an approval can name (Changes.pdf 2.0): the accounts, and names without a login (Director only) */}
        {currentUser.role === 'director' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2" data-testid="directors-setting">
            <span className="block font-bold text-slate-900 dark:text-slate-100 text-xs">Directors</span>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Approve asks which Director approved. It offers every Director with a login
              {directorAccounts.length > 0 ? ` (${directorAccounts.map((d) => d.name).join(', ')})` : ''} and the names below,
              for Directors who do not sign in.
            </p>
            {directorNames.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {directorNames.map((name) => (
                  <li key={name} className="flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                    <span>{name}</span>
                    <button
                      type="button"
                      onClick={() => saveDirectorNames(directorNames.filter((n) => n !== name), `${name} removed from the Directors list.`)}
                      aria-label={`Remove ${name}`}
                      className="w-6 h-6 rounded-full text-slate-500 hover:bg-rose-500/10 hover:text-rose-600 flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={addDirectorName} className="flex gap-2">
              <label className="sr-only" htmlFor="new-director-name">
                Director&apos;s name
              </label>
              <input
                id="new-director-name"
                type="text"
                value={newDirectorName}
                onChange={(e) => setNewDirectorName(e.target.value)}
                placeholder="Director's name"
                className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
              />
              <button type="submit" disabled={!newDirectorName.trim()} className="h-10 px-4 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-bold">
                Add
              </button>
            </form>
          </div>
        )}

        {/* Party bank details (19 Dec): the accounts the bank file pays into, the Director's alone */}
        {(() => {
          const vendors = dbStore.getVendors();
          const saved = vendors.filter((v) => hasBankDetails(v)).length;
          return (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="font-bold text-slate-900 dark:text-slate-100 text-xs">Party bank details</span>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {saved} of {vendors.length} parties have an account and IFSC. The bank file pays only these, and only you can change them.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBankDetails(true)}
                className="h-9 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold shrink-0"
                data-testid="open-party-bank-details"
              >
                Open
              </button>
            </div>
          );
        })()}
        <PartyBankDetailsModal isOpen={showBankDetails} onClose={() => setShowBankDetails(false)} />

        {/* SECTION 2: SLA THRESHOLD */}
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-900 dark:text-slate-100 text-xs">
              Requisition Approval SLA Threshold
            </span>
            <span className="font-mono text-amber-600 dark:text-amber-400 font-extrabold">{slaHours} Hours</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Requisitions pending longer than this threshold trigger priority escalation alerts.
          </p>
          <input
            type="range"
            min="1"
            max="24"
            value={slaHours}
            onChange={(e) => setSlaHours(parseInt(e.target.value))}
            className="w-full accent-amber-500 cursor-pointer"
          />
        </div>

        {/* SECTION 3: SYSTEM RESET */}
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
          <span className="font-bold text-rose-600 dark:text-rose-400 text-xs">
            Reset Demonstration Database
          </span>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Revert all Requirements, POs, GRNs, payments, and site masters back to clean pre-seeded data.
          </p>
          {confirmingReset ? (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                Confirm resetting all local records to seed data?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmResetData}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold"
                >
                  Yes, Reset Now
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setConfirmingReset(true)}
              className="py-2.5 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-bold flex items-center justify-center gap-2 w-full transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset Database to Seed State</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
