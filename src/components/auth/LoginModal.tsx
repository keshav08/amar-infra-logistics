'use client';

import { isViewOnlyRole } from '@/lib/view-only';
import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useModalDismiss } from '@/lib/modal-stack';
import { playChime } from '@/lib/utils';
import { ThemeToggleButton } from '@/components/common/ThemeToggleButton';
import { DEMO_PIN, demoAccountForRole, IS_DEMO_SITE, SHOW_DEMO_LOGIN } from '@/lib/demo-login';
import { MATERIAL_TYPES, materialTypeLabel } from '@/lib/material-types';
import { UserRole, SiteMaster, UserProfile } from '@/types';
import { apiFetch } from '@/lib/api-client';
import { sortAZ } from '@/lib/sort-az';
import { roleName } from '@/lib/role-name';
import {
  User,
  Phone,
  Lock,
  Eye,
  EyeOff,
  ShieldCheck,
  X,
  ArrowLeft,
  LogIn,
  UserPlus,
  Loader2,
  HardHat,
  Briefcase,
  ShoppingCart,
  Crown,
  Clock,
  CheckCircle2,
  Building2,
  Package,
  ChevronDown,
  Telescope,
} from 'lucide-react';

const ROLE_OPTIONS: {
  role: UserRole;
  label: string;
  subtitle: string;
  approvalRule: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    role: 'site_engineer',
    label: 'Site Engineer',
    subtitle: 'Req, PO & GRN',
    approvalRule: 'Approved by Director',
    icon: HardHat,
  },
  {
    role: 'purchase_head',
    label: 'Purchase Head',
    subtitle: 'Req & PO Approvals',
    approvalRule: 'Approved by Director',
    icon: Briefcase,
  },
  {
    role: 'purchaser',
    label: 'Purchase Associate',
    subtitle: 'PO, Challan, Invoice, Pay',
    approvalRule: 'Approved by Admin / Purchase Head',
    icon: ShoppingCart,
  },
  {
    role: 'director',
    label: 'Admin / Director',
    subtitle: 'Full Governance & Sites',
    approvalRule: 'System Admin',
    icon: Crown,
  },
  {
    role: 'viewer',
    label: 'View only',
    subtitle: 'Sees all, changes nothing',
    approvalRule: '',
    icon: Eye,
  },
  {
    role: 'explorer',
    label: 'Auditor',
    subtitle: 'Every record, any way',
    approvalRule: '',
    icon: Telescope,
  },
];

interface LoginModalProps {
  /** 'page' renders a full-screen architectural split-screen layout; 'modal' renders a centered dialog overlay. */
  variant?: 'page' | 'modal';
}

export function LoginModal({ variant }: LoginModalProps) {
  const { isLoggedIn, isLoginModalOpen, setIsLoginModalOpen, loginWithPhone, demoUsers } = useAuth();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  // Off when the Director makes every login (Sunny, 23 Dec)
  const [signUpOpen, setSignUpOpen] = useState(true);
  const [name, setName] = useState(SHOW_DEMO_LOGIN ? 'Karan' : '');
  const [phone, setPhone] = useState(SHOW_DEMO_LOGIN ? '9876543210' : '');
  const [selectedRole, setSelectedRole] = useState<UserRole>('director');
  const [pinDigits, setPinDigits] = useState<string[]>(SHOW_DEMO_LOGIN ? DEMO_PIN.split('') : ['', '', '', '']);
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pendingNotice, setPendingNotice] = useState<string>('');
  const [assignedSiteIds, setAssignedSiteIds] = useState<string[]>([]);
  const [assignedMaterials, setAssignedMaterials] = useState<string[]>([]);
  const [reportsToHeadId, setReportsToHeadId] = useState<string>('');
  const [availableSites, setAvailableSites] = useState<Array<Pick<SiteMaster, 'id' | 'code' | 'name'>>>([]);
  const availableMaterials = MATERIAL_TYPES.map((t) => t.category);
  const [purchaseHeads, setPurchaseHeads] = useState<Array<Pick<UserProfile, 'id' | 'name' | 'assigned_materials'>>>([]);
  const [openScopeDropdown, setOpenScopeDropdown] = useState<'sites' | 'materials' | null>(null);
  const scopeDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openScopeDropdown) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (scopeDropdownRef.current && !scopeDropdownRef.current.contains(e.target as Node)) {
        setOpenScopeDropdown(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
    };
  }, [openScopeDropdown]);
  const pinRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
  ];

  const showModal = !isLoggedIn || isLoginModalOpen;
  const effectiveVariant = variant ?? (isLoggedIn ? 'modal' : 'page');

  useEffect(() => {
    // The sign-up form's lists come from the server: approved sites and Purchase Heads, names only
    let cancelled = false;
    apiFetch('/api/auth/directory', { cache: 'no-store' })
      .then((res) => res.json())
      .then((json: { sites?: Array<Pick<SiteMaster, 'id' | 'code' | 'name'>>; purchaseHeads?: Array<Pick<UserProfile, 'id' | 'name' | 'assigned_materials'>>; signUpOpen?: boolean }) => {
        if (cancelled) return;
        if (json.signUpOpen === false) {
          setSignUpOpen(false);
          setMode('login');
        }
        if (Array.isArray(json.sites)) setAvailableSites(json.sites);
        if (Array.isArray(json.purchaseHeads)) setPurchaseHeads(json.purchaseHeads);
      })
      .catch(() => {
        // Offline: the lists stay empty and signing up waits for a connection
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useModalDismiss({
    isOpen: isLoggedIn && isLoginModalOpen,
    onDismiss: () => setIsLoginModalOpen(false),
    modalId: 'auth-login-modal',
    priority: 25,
  });

  if (!showModal) return null;

  const pin = pinDigits.join('');

  const handlePinChange = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
      const next = [...pinDigits];
      next[index] = '';
      setPinDigits(next);
      return;
    }
    if (digits.length > 1) {
      const spread = digits.slice(0, 4).split('');
      const next = [0, 1, 2, 3].map((i) => spread[i] || '');
      setPinDigits(next);
      const focusIdx = Math.min(3, spread.length - 1);
      pinRefs[focusIdx].current?.focus();
      return;
    }
    const next = [...pinDigits];
    next[index] = digits;
    setPinDigits(next);
    if (index < 3) {
      pinRefs[index + 1].current?.focus();
    }
  };

  const handlePinKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !pinDigits[index] && index > 0) {
      pinRefs[index - 1].current?.focus();
    }
  };

  const handleFillDemo = (u: (typeof demoUsers)[number]) => {
    setMode('login');
    setName(u.name);
    setPhone(u.phone.replace(/\D/g, '').slice(-10));
    setSelectedRole(u.role);
    setPinDigits((u.pin || DEMO_PIN).split(''));
    setAssignedSiteIds(
      u.assigned_site_ids?.length
        ? u.assigned_site_ids
        : u.site_id && u.site_id !== 'all'
          ? [u.site_id]
          : []
    );
    setAssignedMaterials(
      u.assigned_materials?.length
        ? u.assigned_materials
        : u.role === 'purchase_head'
          ? availableMaterials
          : []
    );
    setReportsToHeadId(
      u.reports_to_head_id || (u.role === 'purchaser' ? purchaseHeads[0]?.id || '' : '')
    );
    setOpenScopeDropdown(null);
    setError('');
    setPendingNotice('');
  };

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError('');
    setPendingNotice('');
    if (nextMode === 'register') {
      // A view-only login is made by the Director, never asked for
      if (isViewOnlyRole(selectedRole)) setSelectedRole('site_engineer');
      setName('');
      setPhone('');
      setPinDigits(['', '', '', '']);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPendingNotice('');

    if (mode === 'register' && !name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (phone.replace(/\D/g, '').length !== 10) {
      setError('Please enter a valid 10-digit contact number.');
      return;
    }
    if (pin.length < 4) {
      setError('Please enter your 4-digit PIN.');
      return;
    }
    if (mode === 'register' && selectedRole === 'site_engineer' && assignedSiteIds.length === 0) {
      setError('Please select at least one site you are incharge of.');
      return;
    }
    if (mode === 'register' && selectedRole === 'purchase_head' && assignedMaterials.length === 0) {
      setError('Please select at least one material category you head.');
      return;
    }
    if (mode === 'register' && selectedRole === 'purchaser' && purchaseHeads.length > 0 && !reportsToHeadId) {
      setError('Please select the Purchase Head you work under.');
      return;
    }

    const selectedHead = purchaseHeads.find((h) => h.id === reportsToHeadId);
    const roleScope =
      selectedRole === 'site_engineer'
        ? { assigned_site_ids: assignedSiteIds }
        : selectedRole === 'purchase_head'
          ? { assigned_materials: assignedMaterials }
          : selectedRole === 'purchaser' && selectedHead
            ? {
                reports_to_head_id: selectedHead.id,
                reports_to_head_name: selectedHead.name,
                assigned_materials: selectedHead.assigned_materials,
              }
            : {};

    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await apiFetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name.trim(), phone: phone.trim(), role: selectedRole, pin, ...roleScope }),
        }).catch(() => null);
        const json = (await res?.json().catch(() => null)) as { success?: boolean; error?: string; user?: UserProfile } | null;
        if (!res || !json) {
          setError('No connection. Signing up needs the internet.');
          return;
        }
        if (!json.success) {
          setError(json.error || 'Could not send the request. Try again.');
          return;
        }
        playChime('notification');
        const approver = selectedRole === 'purchaser' ? 'Admin (Director) or Purchase Head' : 'Director';
        setPendingNotice(
          `Account request submitted for ${json.user?.name ?? name.trim()} (${ROLE_OPTIONS.find((r) => r.role === selectedRole)?.label}). Pending approval by ${approver}. Sign in with your PIN once it is approved.`
        );
        return;
      }

      const result = await loginWithPhone(phone, pin, selectedRole);
      if (result.ok) {
        playChime('approve');
        return;
      }
      if (result.code === 'PENDING_APPROVAL') {
        const approver = selectedRole === 'purchaser' ? 'Admin (Director) or Purchase Head' : 'Director';
        setPendingNotice(`Your account is awaiting approval by ${approver}.`);
        return;
      }
      setError(result.message);
    } finally {
      setLoading(false);
    }
  };

  const formContent = (
    // Signing in still goes on Enter (client 15 Dec, item 6 is about data entry)
    <form onSubmit={handleSubmit} data-enter-submits className="space-y-4 text-xs">
      {/* Mode Switcher */}
      {signUpOpen ? (
<div
        role="tablist"
        aria-label="Authentication mode"
        className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => switchMode('login')}
          className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            mode === 'login'
              ? 'bg-teal-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <LogIn className="w-3.5 h-3.5" />
          <span>Sign In (PIN)</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          onClick={() => switchMode('register')}
          className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            mode === 'register'
              ? 'bg-amber-500 text-slate-950 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>New User Request</span>
        </button>
      </div>
) : (
        <p className="text-center text-slate-500 dark:text-slate-400" data-testid="sign-up-closed">New here? The Director makes your login.</p>
      )}

      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 font-semibold leading-relaxed"
        >
          {error}
        </div>
      )}

      {pendingNotice && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 flex items-start gap-2.5 font-semibold leading-relaxed"
        >
          <Clock className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{pendingNotice}</span>
        </div>
      )}

      {/* Name & Contact Number */}
      <div className={`grid grid-cols-1 gap-3 ${mode === 'register' ? 'sm:grid-cols-2' : ''}`}>
        {mode === 'register' && (
        <div>
          <label
            htmlFor="login-full-name"
            className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Full Name <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <User className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
            <input
              id="login-full-name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ramesh Mohanty"
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 font-semibold placeholder:text-slate-400 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 transition-all"
              required
            />
          </div>
        </div>
        )}

        <div>
          <label
            htmlFor="login-contact-phone"
            className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Contact Number <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
            <input
              id="login-contact-phone"
              type="tel"
              inputMode="numeric"
              maxLength={10}
              pattern="[0-9]{10}"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="9826100001"
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 text-slate-900 dark:text-slate-100 font-mono placeholder:text-slate-400 focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 transition-all"
              required
            />
          </div>
        </div>
      </div>

      {/* Interactive Role Cards */}
      <div>
        <span className="block font-bold text-slate-700 dark:text-slate-300 mb-1.5">
          Select Role <span className="text-rose-500">*</span>
        </span>
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
          {ROLE_OPTIONS.filter((opt) => mode === 'login' || !isViewOnlyRole(opt.role)).map((opt) => {
            const Icon = opt.icon;
            const active = selectedRole === opt.role;
            return (
              <button
                key={opt.role}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSelectedRole(opt.role);
                  setError('');
                  // On the demo, picking a role also fills in its account and PIN
                  const demo = mode === 'login' ? demoAccountForRole(demoUsers, opt.role, phone) : undefined;
                  if (demo) handleFillDemo(demo);
                }}
                className={`p-2.5 rounded-2xl border text-left transition-all active:scale-[0.98] flex items-start gap-2.5 cursor-pointer ${
                  active
                    ? 'border-teal-500 bg-teal-500/10 ring-2 ring-teal-500/25 shadow-xs'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                    active
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-1">
                    <span className="leading-tight">{opt.label}</span>
                    {active && <CheckCircle2 className="w-3.5 h-3.5 text-teal-500 shrink-0" />}
                  </div>
                  <span className="text-xs leading-tight text-slate-500 dark:text-slate-400 block">
                    {opt.subtitle}
                  </span>
                  {mode === 'register' && (
                    <span className="text-xs font-bold text-amber-600 dark:text-amber-400 block mt-0.5">
                      {opt.approvalRule}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Role-Based Ownership & Segregation Dropdowns */}
      {mode === 'register' && selectedRole === 'site_engineer' && (
        <div
          ref={scopeDropdownRef}
          className="relative p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <label className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-teal-500" />
              <span>
                Sites Incharge Of <span className="text-rose-500">*</span>
              </span>
            </label>
            <span className="text-xs font-semibold text-teal-600 dark:text-teal-400">
              {assignedSiteIds.length} selected
            </span>
          </div>
          <button
            type="button"
            aria-expanded={openScopeDropdown === 'sites'}
            onClick={() =>
              setOpenScopeDropdown((prev) => (prev === 'sites' ? null : 'sites'))
            }
            className="w-full h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2 focus:outline-none focus:border-teal-500 cursor-pointer"
          >
            <span className="truncate">
              {assignedSiteIds.length === 0
                ? 'Select sites...'
                : availableSites
                    .filter((s) => assignedSiteIds.includes(s.id))
                    .map((s) => s.code)
                    .join(', ')}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                openScopeDropdown === 'sites' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openScopeDropdown === 'sites' && (
            <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2 space-y-1.5">
              <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100 dark:border-slate-800 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setAssignedSiteIds(availableSites.map((s) => s.id));
                    setError('');
                  }}
                  className="text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setAssignedSiteIds([])}
                  className="text-slate-500 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1">
                {availableSites.map((site) => {
                  const checked = assignedSiteIds.includes(site.id);
                  return (
                    <label
                      key={site.id}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setAssignedSiteIds((prev) =>
                            prev.includes(site.id)
                              ? prev.filter((id) => id !== site.id)
                              : [...prev, site.id]
                          );
                          setError('');
                        }}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      />
                      <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                        <strong className="font-mono text-teal-600 dark:text-teal-400 mr-1">
                          {site.code}
                        </strong>
                        {site.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'register' && selectedRole === 'purchase_head' && (
        <div
          ref={scopeDropdownRef}
          className="relative p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <label className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-teal-500" />
              <span>
                Materials Head Of <span className="text-rose-500">*</span>
              </span>
            </label>
            <span className="text-xs font-semibold text-teal-600 dark:text-teal-400">
              {assignedMaterials.length} selected
            </span>
          </div>
          <button
            type="button"
            aria-expanded={openScopeDropdown === 'materials'}
            onClick={() =>
              setOpenScopeDropdown((prev) => (prev === 'materials' ? null : 'materials'))
            }
            className="w-full h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2 focus:outline-none focus:border-teal-500 cursor-pointer"
          >
            <span className="truncate">
              {assignedMaterials.length === 0
                ? 'Select material categories...'
                : assignedMaterials.join(', ')}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                openScopeDropdown === 'materials' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openScopeDropdown === 'materials' && (
            <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2 space-y-1.5">
              <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100 dark:border-slate-800 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setAssignedMaterials(availableMaterials);
                    setError('');
                  }}
                  className="text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setAssignedMaterials([])}
                  className="text-slate-500 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1">
                {availableMaterials.map((cat) => {
                  const checked = assignedMaterials.includes(cat);
                  return (
                    <label
                      key={cat}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setAssignedMaterials((prev) =>
                            prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
                          );
                          setError('');
                        }}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      />
                      <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                        {materialTypeLabel(cat)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'register' && selectedRole === 'purchaser' && (
        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2">
          <label
            htmlFor="login-purchase-head"
            className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <Briefcase className="w-3.5 h-3.5 text-teal-500" />
            <span>
              Working Under Purchase Head <span className="text-rose-500">*</span>
            </span>
          </label>
          {purchaseHeads.length === 0 ? (
            <p className="text-xs text-amber-600 dark:text-amber-400 font-semibold">
              No approved Purchase Head registered yet. Once a Purchase Head is approved, you can link directly to them.
            </p>
          ) : (
            <>
              <select
                id="login-purchase-head"
                value={reportsToHeadId}
                onChange={(e) => {
                  setReportsToHeadId(e.target.value);
                  setError('');
                }}
                className="w-full h-9 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
              >
                <option value="">Select Purchase Head...</option>
                {sortAZ(purchaseHeads, (head) => head.name).map((head) => (
                  <option key={head.id} value={head.id}>
                    {head.name}
                    {head.assigned_materials?.length
                      ? ` (${head.assigned_materials.join(', ')})`
                      : ''}
                  </option>
                ))}
              </select>
              {reportsToHeadId && (
                <p className="text-xs text-teal-600 dark:text-teal-400 font-semibold">
                  Scope inherits materials managed by{' '}
                  {purchaseHeads.find((h) => h.id === reportsToHeadId)?.name}.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {selectedRole === 'director' && (
        <div className="px-3 py-2 rounded-xl bg-teal-500/10 border border-teal-500/20 text-xs font-semibold text-teal-700 dark:text-teal-300 flex items-center gap-1.5">
          <Crown className="w-3.5 h-3.5 shrink-0" />
          <span>Admin Access: Full visibility across all sites &amp; material categories.</span>
        </div>
      )}

      {/* Interactive 4-Digit PIN */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-teal-500" />
            <span>
              4-Digit Security PIN <span className="text-rose-500">*</span>
            </span>
          </label>
          <button
            type="button"
            onClick={() => setShowPin((v) => !v)}
            aria-label={showPin ? 'Hide security PIN' : 'Show security PIN'}
            className="text-xs font-semibold text-slate-500 hover:text-teal-600 dark:hover:text-teal-400 flex items-center gap-1 cursor-pointer transition-colors"
          >
            {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{showPin ? 'Hide PIN' : 'Show PIN'}</span>
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <input
              key={idx}
              ref={pinRefs[idx]}
              type={showPin ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={4}
              value={pinDigits[idx]}
              onChange={(e) => handlePinChange(idx, e.target.value)}
              onKeyDown={(e) => handlePinKeyDown(idx, e)}
              aria-label={`PIN digit ${idx + 1}`}
              className="h-12 text-center text-lg font-black tracking-widest rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 text-slate-900 dark:text-white focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 transition-all"
            />
          ))}
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        className="w-full h-11 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white font-black text-xs flex items-center justify-center gap-2 shadow-lg shadow-teal-950/20 transition-all active:scale-[0.99] cursor-pointer"
      >
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : mode === 'register' ? (
          <UserPlus className="w-4 h-4" />
        ) : (
          <LogIn className="w-4 h-4" />
        )}
        <span>
          {mode === 'register' ? 'Submit Account for Approval' : 'Sign In with PIN'}
        </span>
      </button>

      {/* Quick Fill Approved Accounts */}
      {SHOW_DEMO_LOGIN && demoUsers.length > 0 && (
        <div className="pt-3 border-t border-line">
          <div className="text-xs font-bold text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-500" />
            <span>Quick Fill Approved Account (PIN: {DEMO_PIN})</span>
          </div>
          {IS_DEMO_SITE && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
              Demo site with dummy data. Changes here never reach the live system.
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {demoUsers.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => handleFillDemo(u)}
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 bg-slate-50 dark:bg-slate-900/70 text-left transition-all active:scale-[0.98] flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <span className="font-bold text-xs text-slate-900 dark:text-slate-100 block truncate">
                    {u.name}
                  </span>
                  <span className="text-xs text-teal-600 dark:text-teal-400 font-mono capitalize">
                    {roleName(u.role)}
                  </span>
                  {u.pin && u.pin !== DEMO_PIN && (
                    <span className="text-xs text-slate-500 dark:text-slate-400 block">PIN: {u.pin}</span>
                  )}
                </div>
                <span className="text-xs font-mono text-slate-400 shrink-0">{u.phone}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </form>
  );

  // Modal variant when switching accounts while already logged in
  if (effectiveVariant === 'modal') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-modal-title"
        className="fixed inset-0 z-70 bg-slate-950/85 backdrop-blur-md flex items-center-safe justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
      >
        <div className="w-full max-w-lg rounded-3xl bg-surface border border-line shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100 my-4">
          <div className="p-4 sm:p-5 border-b border-line bg-surface-muted flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-white px-2.5 py-1 border border-slate-200 shadow-xs shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/amar-logo.png" alt="Amar Infra" className="h-7 w-auto object-contain" />
              </div>
              <div>
                <h2 id="login-modal-title" className="font-black text-sm sm:text-base tracking-tight">
                  SiteProcure Access
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Switch Account • PIN-verified Role Portal
                </p>
              </div>
            </div>

            {isLoggedIn && (
              <div className="flex items-center gap-1.5">
                <ThemeToggleButton />
                <button
                  type="button"
                  onClick={() => setIsLoginModalOpen(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsLoginModalOpen(false)}
                  aria-label="Close login modal"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="p-4 sm:p-5">{formContent}</div>
        </div>
      </div>
    );
  }

  // Centered single-pane page layout
  return (
    <main className="min-h-screen w-full bg-slate-50 dark:bg-canvas text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="rounded-xl bg-white px-3 py-1.5 border border-slate-200 shadow-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/amar-logo.png" alt="Amar Infra" className="h-7 w-auto object-contain" />
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-bold text-teal-600 dark:text-teal-400">
              SiteProcure Portal
            </span>
            <ThemeToggleButton />
          </div>
        </div>

        <div className="rounded-3xl bg-surface border border-line shadow-xl p-5 sm:p-7 space-y-5">
          <div className="space-y-1">
            <h1 className="text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
              {mode === 'login' ? 'Sign in to SiteProcure' : 'Request Team Access'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mode === 'login'
                ? 'Enter your registered contact, role, and 4-digit security PIN.'
                : 'Submit your details for Director or Purchase Head approval.'}
            </p>
          </div>

          {formContent}
        </div>

        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          Authorized Amar Infra personnel only • Session protected by HMAC-signed cookies
        </p>
      </div>
    </main>
  );
}
