'use client';

import React, { useState, useEffect } from 'react';
import { CreateLoginDialog } from '@/components/users/CreateLoginDialog';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { playChime, formatDateTime } from '@/lib/utils';
import { UserProfile, UserRole } from '@/types';
import {
  UserCheck,
  UserPlus,
  UserX,
  Clock,
  CheckCircle2,
  XCircle,
  Phone,
  ShieldCheck,
  HardHat,
  Briefcase,
  ShoppingCart,
  Crown,
  Eye,
  Search,
  Pencil,
  Check,
  X,
  KeyRound,
  Trash2,
  Boxes,
  EyeOff,
  Telescope,
  Truck,
  Users,
} from 'lucide-react';
import { PinDialog } from '@/components/auth/PinDialog';
import { DeleteUserDialog } from '@/components/users/DeleteUserDialog';
import { HiddenDetailsDialog } from '@/components/users/HiddenDetailsDialog';
import { ItemHeadsDialog } from '@/components/users/ItemHeadsDialog';
import { PurchaseHeadsDialog } from '@/components/users/PurchaseHeadsDialog';
import { TransportSettingsDialog } from '@/components/users/TransportSettingsDialog';
import { headNamesOf } from '@/lib/purchase-team';
import { tdBadges } from '@/lib/transport-dept';
import { dateColumn, textColumn, useListSort, type SortColumn } from '@/lib/list-sort';
import { SortMenu, SortableTh } from '@/components/common/SortControls';

type StatusFilter = 'Pending' | 'Approved' | 'Rejected' | 'All';

/** The roles a Director gives. "View only" is no longer one of them (Karan, 28 Dec): the Auditor login sees every record. */
const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'site_engineer', label: 'Site Engineer' },
  { value: 'purchase_head', label: 'Purchase Head' },
  { value: 'purchaser', label: 'Purchase Associate' },
  { value: 'director', label: 'Admin / Director' },
  { value: 'explorer', label: 'Auditor' },
];

const ROLE_META: Record<
  UserRole,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  site_engineer: { label: 'Site Engineer', icon: HardHat },
  purchase_head: { label: 'Purchase Head', icon: Briefcase },
  purchaser: { label: 'Purchase Associate', icon: ShoppingCart },
  director: { label: 'Admin / Director', icon: Crown },
  viewer: { label: 'View only', icon: Eye },
  explorer: { label: 'Auditor', icon: Telescope },
};

/** What the role box offers: an old View only login still shows its own role, until the Director picks another. */
const roleOptionsFor = (role: UserRole) => (role === 'viewer' ? [...ROLE_OPTIONS, { value: role, label: ROLE_META[role].label }] : ROLE_OPTIONS);

const STATUS_TEXT: Record<'Pending' | 'Approved' | 'Rejected', string> = {
  Pending: 'Pending',
  Approved: 'Approved',
  Rejected: 'Declined',
};

/** How the user list can be sorted: newest account first unless a header or the phone menu says otherwise. */
const USER_SORT_COLUMNS: SortColumn<UserProfile>[] = [
  // An account has no created date: `updated_at` is set when it registers (and on each later change).
  dateColumn('date', 'Date', (u) => u.updated_at ?? u.approved_at),
  textColumn('user', 'User', (u) => u.name),
  textColumn('contact', 'Contact', (u) => u.phone),
  textColumn('role', 'Role', (u) => ROLE_META[u.role]?.label || u.role),
  textColumn('status', 'Status', (u) => STATUS_TEXT[u.account_status || 'Approved']),
  textColumn('reviewedBy', 'Reviewed By', (u) => u.approved_by_name),
];

/** "Works under Piyush Sir, Yogesh Sir", on an associate's row. */
const worksUnder = (u: UserProfile) => (u.role === 'purchaser' && headNamesOf(u).length > 0 ? `Works under ${headNamesOf(u).join(', ')}` : '');

function canReviewUser(reviewerRole: UserRole, targetRole: UserRole): boolean {
  if (reviewerRole === 'director') return true;
  if (reviewerRole === 'purchase_head') return targetRole === 'purchaser';
  return false;
}

export function UserApprovalsView() {
  const { currentUser, updateProfile } = useAuth();
  const { showToast } = useToast();
  const [, setTick] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<UserProfile | null>(null);
  const [deleteFor, setDeleteFor] = useState<UserProfile | null>(null);
  // The Director sets a Purchase Head's item heads (Changes.pdf point 7)
  const [hidingFor, setHidingFor] = useState<UserProfile | null>(null);
  const [headsFor, setHeadsFor] = useState<UserProfile | null>(null);
  // and which Purchase Heads an associate works under (Sunny, 29 Dec)
  const [teamFor, setTeamFor] = useState<UserProfile | null>(null);
  const [transportOpen, setTransportOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');

  useEffect(() => {
    return dbStore.subscribe(() => setTick((v) => v + 1));
  }, []);

  const isDirector = currentUser.role === 'director';
  const allManagedUsers = dbStore
    .getUsers()
    .filter((u) => canReviewUser(currentUser.role, u.role));

  const pendingUsers = dbStore.getPendingUsersForRole(currentUser.role);
  const approvedUsers = allManagedUsers.filter(
    (u) => (u.account_status || 'Approved') === 'Approved'
  );
  const rejectedUsers = allManagedUsers.filter((u) => u.account_status === 'Rejected');

  const statusScopedUsers: UserProfile[] =
    statusFilter === 'Pending'
      ? pendingUsers
      : statusFilter === 'Approved'
        ? approvedUsers
        : statusFilter === 'Rejected'
          ? rejectedUsers
          : allManagedUsers;

  const sort = useListSort(USER_SORT_COLUMNS, 'date');
  const q = searchQuery.trim().toLowerCase();
  const sortedUsers = sort.apply(statusScopedUsers);
  const filteredUsers = q
    ? sortedUsers.filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          (ROLE_META[u.role]?.label || u.role).toLowerCase().includes(q)
      )
    : sortedUsers;

  const handleApprove = (user: UserProfile) => {
    try {
      dbStore.approveUser(user.id, currentUser.name, currentUser.role);
      playChime('approve');
      showToast(`Approved ${user.name} (${ROLE_META[user.role]?.label || user.role})`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval failed', 'error');
    }
  };

  const handleReject = (user: UserProfile) => {
    try {
      dbStore.rejectUser(user.id, currentUser.name, currentUser.role);
      playChime('reject');
      showToast(`Declined ${user.name}'s access request`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Decline failed', 'error');
    }
  };

  const handleRoleChange = (user: UserProfile, nextRole: UserRole) => {
    if (nextRole === user.role) return;
    try {
      dbStore.updateUserRole(user.id, nextRole, currentUser.name, currentUser.role);
      playChime('notification');
      showToast(
        `Updated ${user.name}'s role to ${ROLE_META[nextRole]?.label || nextRole}`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Role update failed', 'error');
    }
  };

  const startEditUser = (user: UserProfile) => {
    setEditingUserId(user.id);
    setEditName(user.name);
    setEditPhone(user.phone);
  };

  const saveEditUser = (user: UserProfile) => {
    try {
      const updated = dbStore.updateUserDetails(
        user.id,
        { name: editName, phone: editPhone },
        currentUser.id,
        currentUser.role
      );
      if (user.id === currentUser.id) {
        updateProfile({ name: editName.trim(), phone: editPhone.trim() });
      }
      setEditingUserId(null);
      playChime('notification');
      showToast(`Updated profile for ${updated?.name || editName.trim()}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Profile update failed', 'error');
    }
  };

  const scopeNote = isDirector
    ? 'Director Authority: Approve profiles and reassign any team role'
    : 'Purchase Head Authority: Approve Purchase Associate profiles';

  return (
    <div className="space-y-4">
      {pinFor && (
        <PinDialog
          mode={pinFor.id === currentUser.id ? 'change' : 'reset'}
          target={{ id: pinFor.id, name: pinFor.name }}
          onClose={() => setPinFor(null)}
          onDone={(message) => showToast(message, 'success')}
        />
      )}
      {hidingFor && <HiddenDetailsDialog person={hidingFor} actor={currentUser} onClose={() => setHidingFor(null)} onDone={(message) => showToast(message, 'success')} />}
      {headsFor && (
        <ItemHeadsDialog
          person={headsFor}
          actor={currentUser}
          onClose={() => setHeadsFor(null)}
          onDone={(message) => showToast(message, 'success')}
        />
      )}
      {teamFor && <PurchaseHeadsDialog person={teamFor} actor={currentUser} onClose={() => setTeamFor(null)} onDone={(message) => showToast(message, 'success')} />}
      {creating && <CreateLoginDialog roles={ROLE_OPTIONS} onClose={() => setCreating(false)} onDone={(message) => showToast(message, 'success')} />}
      {transportOpen && (
        <TransportSettingsDialog actor={currentUser} onClose={() => setTransportOpen(false)} onDone={(message) => showToast(message, 'success')} />
      )}
      {deleteFor && (
        <DeleteUserDialog
          user={deleteFor}
          actor={currentUser}
          onClose={() => setDeleteFor(null)}
          onDone={(message) => showToast(message, 'success')}
        />
      )}
      {/* Authority Banner, Search & Filter Tabs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{scopeNote}</span>
          </div>
          {isDirector && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              data-testid="create-login-open"
              className="ml-auto px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              Create login
            </button>
          )}
          {isDirector && (
            <button
              type="button"
              onClick={() => setTransportOpen(true)}
              data-testid="transport-settings-open"
              className="px-3 py-1.5 rounded-xl border border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300 text-xs font-bold flex items-center gap-1.5"
            >
              <Truck className="w-3.5 h-3.5" aria-hidden="true" />
              Transport Department and stores
            </button>
          )}
          {pendingUsers.length > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold">
              {pendingUsers.length} Pending Approval{pendingUsers.length > 1 ? 's' : ''}
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter user profiles">
            {(
              [
                { key: 'All', count: allManagedUsers.length },
                { key: 'Pending', count: pendingUsers.length },
                { key: 'Approved', count: approvedUsers.length },
                { key: 'Rejected', count: rejectedUsers.length },
              ] as { key: StatusFilter; count: number }[]
            ).map(({ key, count }) => {
              const active = statusFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    active
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{key}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-xs ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, phone, role..."
              aria-label="Search users"
              className="w-full h-8.5 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-teal-500"
            />
          </div>
        </div>
      </div>

      {/* Tabulated User List */}
      {filteredUsers.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 text-center space-y-2 shadow-sm">
          <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
          <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
            {statusFilter === 'Pending'
              ? 'No pending user profile requests'
              : 'No matching user profiles'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            New user registrations requiring your approval will appear here automatically.
          </p>
        </div>
      ) : (
        <>
          {/* Shown on every screen: the table has no date column, so this is the way back to date order */}
          <SortMenu sort={sort} />
          {/* Mobile Card List (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredUsers.map((u) => {
              const meta = ROLE_META[u.role] || ROLE_META.purchaser;
              const RoleIcon = meta.icon;
              const status = u.account_status || 'Approved';
              const isSelf = u.id === currentUser.id;
              const isEditingRow = editingUserId === u.id;
              const canEditRow = isDirector || isSelf;

              return (
                <div
                  key={u.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 shadow-sm space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="w-8 h-8 rounded-lg bg-teal-500/10 border border-teal-500/20 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                        <RoleIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        {isEditingRow ? (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              aria-label={`Edit name for ${u.name}`}
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              className="w-full h-8 px-2.5 rounded-lg border border-teal-500 bg-white dark:bg-slate-800 text-xs font-semibold"
                            />
                            <input
                              type="tel"
                              aria-label={`Edit phone for ${u.name}`}
                              value={editPhone}
                              onChange={(e) => setEditPhone(e.target.value)}
                              className="w-full h-8 px-2.5 rounded-lg border border-teal-500 bg-white dark:bg-slate-800 text-xs font-mono"
                            />
                          </div>
                        ) : (
                          <>
                            <div className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span className="truncate">{u.name}</span>
                              {isSelf && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-500">
                                  You
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                              {u.phone}
                            </div>
                            {worksUnder(u) && <div className="text-xs text-slate-600 dark:text-slate-300">{worksUnder(u)}</div>}
                            {tdBadges(u).length > 0 && (
                              <div className="text-xs font-semibold text-teal-700 dark:text-teal-300">{tdBadges(u).join(' · ')}</div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {status === 'Pending' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold status-chip-pending shrink-0">
                        <Clock className="w-3 h-3" />
                        Pending
                      </span>
                    )}
                    {status === 'Approved' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold status-chip-approved shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        Approved
                      </span>
                    )}
                    {status === 'Rejected' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold status-chip-rejected shrink-0">
                        <XCircle className="w-3 h-3" />
                        Declined
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {isDirector && !isSelf ? (
                      <select
                        aria-label={`Change role for ${u.name}`}
                        value={u.role}
                        onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                        className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                      >
                        {roleOptionsFor(u.role).map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-xs font-semibold text-teal-600 dark:text-teal-400">
                        {meta.label}
                      </span>
                    )}

                    <div className="flex items-center gap-1.5 ml-auto">
                      {isEditingRow ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setEditingUserId(null)}
                            className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEditUser(u)}
                            className="px-2.5 py-1 rounded-lg bg-teal-600 text-white text-xs font-bold"
                          >
                            Save
                          </button>
                        </>
                      ) : (
                        <>
                          {canEditRow && (
                            <button
                              type="button"
                              onClick={() => startEditUser(u)}
                              aria-label={`Edit ${u.name}`}
                              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isDirector && u.role === 'explorer' && (u.account_status || 'Approved') === 'Approved' && (
                            <button
                              type="button"
                              onClick={() => setHidingFor(u)}
                              aria-label={`Details hidden from ${u.name}`}
                              title="Hidden details"
                              className="p-1.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300"
                              data-testid="hidden-details"
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isDirector && u.role === 'purchase_head' && (u.account_status || 'Approved') === 'Approved' && (
                            <button
                              type="button"
                              onClick={() => setHeadsFor(u)}
                              aria-label={`Item heads of ${u.name}`}
                              title="Item heads"
                              className="p-1.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300"
                            >
                              <Boxes className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isDirector && u.role === 'purchaser' && (u.account_status || 'Approved') === 'Approved' && (
                            <button
                              type="button"
                              onClick={() => setTeamFor(u)}
                              aria-label={`Purchase Heads of ${u.name}`}
                              title="Purchase Heads"
                              className="p-1.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300"
                              data-testid="purchase-heads"
                            >
                              <Users className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isDirector && (
                            <button
                              type="button"
                              onClick={() => setPinFor(u)}
                              aria-label={isSelf ? 'Change my PIN' : `Reset PIN for ${u.name}`}
                              title={isSelf ? 'Change my PIN' : 'Reset PIN'}
                              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isDirector && !isSelf && (
                            <button
                              type="button"
                              onClick={() => setDeleteFor(u)}
                              aria-label={`Delete ${u.name}`}
                              title="Delete account"
                              className="p-1.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!isSelf && status === 'Pending' && (
                            <button
                              type="button"
                              onClick={() => handleReject(u)}
                              className="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-bold"
                            >
                              Decline
                            </button>
                          )}
                          {!isSelf && status !== 'Approved' && (
                            <button
                              type="button"
                              onClick={() => handleApprove(u)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                            >
                              {status === 'Rejected' ? 'Re-Approve' : 'Approve'}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop/Tablet Tabulated List (md+) */}
          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-bold text-slate-500 dark:text-slate-400">
                  <SortableTh sort={sort} column="user" className="py-3 px-4" />
                  <SortableTh sort={sort} column="contact" className="py-3 px-4" />
                  <SortableTh sort={sort} column="role" className="py-3 px-4" />
                  <SortableTh sort={sort} column="status" className="py-3 px-4" />
                  <SortableTh sort={sort} column="reviewedBy" className="py-3 px-4" />
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredUsers.map((u) => {
                  const meta = ROLE_META[u.role] || ROLE_META.purchaser;
                  const RoleIcon = meta.icon;
                  const status = u.account_status || 'Approved';
                  const isSelf = u.id === currentUser.id;
                  const isEditingRow = editingUserId === u.id;
                  const canEditRow = isDirector || isSelf;

                  return (
                    <tr
                      key={u.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-lg bg-teal-500/10 border border-teal-500/20 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                            <RoleIcon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            {isEditingRow ? (
                              <input
                                type="text"
                                aria-label={`Edit name for ${u.name}`}
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="h-8 px-2.5 rounded-lg border border-teal-500 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none w-40"
                              />
                            ) : (
                              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                <span className="truncate">{u.name}</span>
                                {isSelf && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-500">
                                    You
                                  </span>
                                )}
                              </div>
                            )}
                            {!isEditingRow && worksUnder(u) && <div className="text-slate-600 dark:text-slate-300 max-w-56">{worksUnder(u)}</div>}
                            {!isEditingRow && tdBadges(u).length > 0 && (
                              <div className="text-xs font-semibold text-teal-700 dark:text-teal-300">{tdBadges(u).join(' · ')}</div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {isEditingRow ? (
                          <input
                            type="tel"
                            aria-label={`Edit phone for ${u.name}`}
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            className="h-8 px-2.5 rounded-lg border border-teal-500 bg-white dark:bg-slate-800 text-xs font-mono text-slate-900 dark:text-white focus:outline-none w-36"
                          />
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-slate-400" />
                            {u.phone}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {isDirector && !isSelf ? (
                          <select
                            aria-label={`Change role for ${u.name}`}
                            value={u.role}
                            onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-teal-500 cursor-pointer"
                          >
                            {roleOptionsFor(u.role).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-semibold text-teal-700 dark:text-teal-300">
                            {meta.label}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {status === 'Pending' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold status-chip-pending">
                            <Clock className="w-3 h-3" />
                            Pending
                          </span>
                        )}
                        {status === 'Approved' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold status-chip-approved">
                            <CheckCircle2 className="w-3 h-3" />
                            Approved
                          </span>
                        )}
                        {status === 'Rejected' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold status-chip-rejected">
                            <XCircle className="w-3 h-3" />
                            Declined
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {u.approved_by_name ? (
                          <span>
                            <strong className="text-slate-700 dark:text-slate-300">
                              {u.approved_by_name}
                            </strong>
                            {u.approved_at ? ` • ${formatDateTime(u.approved_at)}` : ''}
                          </span>
                        ) : (
                          <span>Awaiting review</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isEditingRow ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditingUserId(null)}
                                className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Cancel</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => saveEditUser(u)}
                                className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Save</span>
                              </button>
                            </>
                          ) : (
                            <>
                              {canEditRow && (
                                <button
                                  type="button"
                                  onClick={() => startEditUser(u)}
                                  aria-label={`Edit ${u.name}`}
                                  title="Edit Name & Contact"
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isDirector && u.role === 'explorer' && (u.account_status || 'Approved') === 'Approved' && (
                                <button
                                  type="button"
                                  onClick={() => setHidingFor(u)}
                                  aria-label={`Details hidden from ${u.name}`}
                                  title="Hidden details"
                                  className="p-1.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300"
                                  data-testid="hidden-details"
                                >
                                  <EyeOff className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isDirector && u.role === 'purchase_head' && (u.account_status || 'Approved') === 'Approved' && (
                                <button
                                  type="button"
                                  onClick={() => setHeadsFor(u)}
                                  aria-label={`Item heads of ${u.name}`}
                                  title="Item heads"
                                  className="p-1.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300"
                                >
                                  <Boxes className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isDirector && u.role === 'purchaser' && (u.account_status || 'Approved') === 'Approved' && (
                                <button
                                  type="button"
                                  onClick={() => setTeamFor(u)}
                                  aria-label={`Purchase Heads of ${u.name}`}
                                  title="Purchase Heads"
                                  className="p-1.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300"
                                  data-testid="purchase-heads"
                                >
                                  <Users className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isDirector && (
                                <button
                                  type="button"
                                  onClick={() => setPinFor(u)}
                                  aria-label={isSelf ? 'Change my PIN' : `Reset PIN for ${u.name}`}
                                  title={isSelf ? 'Change my PIN' : 'Reset PIN'}
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                  <KeyRound className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isDirector && !isSelf && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteFor(u)}
                                  aria-label={`Delete ${u.name}`}
                                  title="Delete account"
                                  className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {!isSelf && status === 'Pending' && (
                                <button
                                  type="button"
                                  onClick={() => handleReject(u)}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  <span>Decline</span>
                                </button>
                              )}
                              {!isSelf && status !== 'Approved' && (
                                <button
                                  type="button"
                                  onClick={() => handleApprove(u)}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>{status === 'Rejected' ? 'Re-Approve' : 'Approve'}</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
