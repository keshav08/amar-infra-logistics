import { describe, it, expect, beforeEach, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: mockStorage,
    atob: globalThis.atob.bind(globalThis),
    btoa: globalThis.btoa.bind(globalThis),
  });
  return { memoryStorage: store };
});

import { readFileSync } from 'node:fs';
import { dbStore } from '@/lib/db-store';
import { addDaysToDateKey } from '@/lib/requirement-date';
import { mayBackDate } from '@/lib/step-dates';
import { hasFullRights, receivesAtSite } from '@/lib/transport-dept';
import { authorizeWrite, indiaDateKey, stepDateWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { todayDateKey } from '@/lib/utils';
import type { PurchaseOrder, SiteRequirement, UserProfile } from '@/types';
import { REQUIRED_PHOTOS } from './helpers/lifecycle-fixtures';

/** Client 15 Dec, item 10: a Purchase Associate the Director gives "Full rights: A to Z". */
const KARAN = { id: 'user-karan', name: 'Karan', role: 'director' as const };
const ALOK_ID = 'user-purchaser';
const today = todayDateKey();
const daysAgo = (n: number) => addDaysToDateKey(today, -n);
const alok = () => dbStore.getUsers().find((u) => u.id === ALOK_ID)!;

function giveFullRights(on: boolean) {
  dbStore.setTransportSettings(
    [
      {
        userId: ALOK_ID,
        transport_department: false,
        may_issue_from_stock: false,
        approves_td_requirements: false,
        may_enter_opening_stock: false,
        full_rights: on,
      },
    ],
    KARAN
  );
}

function oldRequirement(date: string): SiteRequirement {
  const site = dbStore.getSites()[0];
  return dbStore.createRequirement({
    site_id: site.id,
    site_name: site.name,
    item_category: 'Cement',
    input_mode: 'photo',
    item_details: { item_name: 'OPC 53 Cement', quantity: 10, unit: 'Bags' },
    priority: 'normal',
    requirement_date: date,
    required_by_date: addDaysToDateKey(date, 7),
    requested_by_id: ALOK_ID,
    requested_by_name: 'Alok Khandelwal',
    requested_by_phone: '9826144556',
    status: 'Submitted',
  });
}

function alokPO(req: SiteRequirement, poDate?: string): PurchaseOrder {
  const site = dbStore.getSites()[0];
  const vendor = dbStore.getVendors()[0];
  return dbStore.createPO(
    {
      requirement_id: req.id,
      site_id: site.id,
      site_name: site.name,
      site_address: site.address,
      site_incharge_name: site.incharge_name,
      site_incharge_mobile: site.incharge_phone,
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      vendor_gstin: vendor.gstin,
      vendor_phone: vendor.phone,
      vendor_address: vendor.address,
      items: [{ id: 'cement', item_name: 'OPC 53 Cement', specifications: '', unit: 'Bags', quantity: 10, rate: 400, gst_percent: 18, amount: 4000, freight_amount: 0 }],
      total_base_amount: 4000,
      total_tax_amount: 720,
      total_freight: 0,
      grand_total: 4720,
      advance_amount_paid: 0,
      balance_payable: 4720,
      delivery_date: today,
      terms_and_conditions: '30 days net',
      status: 'Issued',
      challan_required: false,
      created_by_id: ALOK_ID,
      created_by_name: 'Alok Khandelwal',
      ...(poDate ? { po_date: poDate } : {}),
    },
    'Alok Khandelwal',
    'purchaser'
  );
}

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
  dbStore.setAllowPastRequirementDates(true, KARAN);
});

describe('who has full rights', () => {
  it('is a purchase account the Director ticked, approved and not deleted', () => {
    const base = { role: 'purchaser' as const, full_rights: true, account_status: 'Approved' as const };
    expect(hasFullRights(base)).toBe(true);
    expect(hasFullRights({ ...base, role: 'purchase_head' })).toBe(true);
    expect(hasFullRights({ ...base, full_rights: false })).toBe(false);
    expect(hasFullRights({ ...base, role: 'site_engineer' })).toBe(false);
    expect(hasFullRights({ ...base, account_status: 'Pending' })).toBe(false);
    expect(hasFullRights({ ...base, deleted_at: '2026-12-15T00:00:00Z' })).toBe(false);
    expect(hasFullRights(undefined)).toBe(false);
  });

  it('back-dates only while past dates are on, and receives at any site', () => {
    const acct = { id: 'a', role: 'purchaser' as const, full_rights: true } as UserProfile;
    expect(mayBackDate(acct, { allow_past_requirement_dates: true })).toBe(true);
    expect(mayBackDate(acct, { allow_past_requirement_dates: false })).toBe(false);
    expect(mayBackDate({ ...acct, full_rights: false }, { allow_past_requirement_dates: true })).toBe(false);
    expect(receivesAtSite(acct, 'site-odi')).toBe(true);
    // An associate without the tick receives at sites too (Sunny, 28 Dec), but not at Transport Dept, which full rights do
    expect(receivesAtSite({ ...acct, full_rights: false }, 'site-odi')).toBe(true);
    expect(receivesAtSite(acct, 'site-transport')).toBe(true);
    expect(receivesAtSite({ ...acct, full_rights: false }, 'site-transport')).toBe(false);
  });

  it('is set by the Director and logged, and an old account without it has none', () => {
    expect(alok().full_rights).toBeUndefined();
    expect(hasFullRights(alok())).toBe(false);
    giveFullRights(true);
    expect(alok().full_rights).toBe(true);
    expect(dbStore.getAuditLogs().map((a) => a.comment).join('\n')).toMatch(/full rights A to Z/);
  });
});

describe('a Purchase Associate with full rights does A to Z with real past dates', () => {
  it('approves naming the Director, orders, receives and pays, every date sticking', () => {
    giveFullRights(true);
    const req = oldRequirement(daysAgo(15));
    dbStore.updateRequirementStatus(
      req.id,
      'Approved',
      'Approved by Alok Khandelwal, confirmed with Director Karan',
      'Alok Khandelwal',
      'purchaser',
      { id: KARAN.id, name: KARAN.name },
      ALOK_ID,
      { date: daysAgo(14) }
    );
    const approved = dbStore.getRequirementById(req.id)!;
    expect(approved.status).toBe('Approved');
    expect(approved.reviewed_by).toBe('Alok Khandelwal');
    expect(approved.confirmed_with_director_name).toBe('Karan');
    expect(approved.approval_date).toBe(daysAgo(14));

    const po = alokPO(approved, daysAgo(13));
    expect(po.po_date).toBe(daysAgo(13));

    const grns = dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'cement', qty_received: 10 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: ALOK_ID,
      receivedByName: 'Alok Khandelwal',
      actorRole: 'purchaser',
      receivedDate: daysAgo(12),
    });
    expect(grns.map((g) => g.received_date)).toEqual([daysAgo(12)]);

    const row = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(row.id, KARAN.name, 'director');
    const paid = dbStore.markPaymentPaid(row.id, 4720, 'NEFT/RTGS', 'UTR-FR', '', false, 'Alok Khandelwal', undefined, undefined, {
      date: daysAgo(10),
      actorRole: 'purchaser',
      actorId: ALOK_ID,
    })!;
    expect(paid.payment_date).toBe(daysAgo(10));
  });

  it('must still name the Director', () => {
    giveFullRights(true);
    const req = oldRequirement(daysAgo(2));
    expect(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Alok Khandelwal', 'purchaser', undefined, ALOK_ID)).toThrow(
      /Select the director/
    );
  });

  it('without the tick, an associate still cannot approve or back-date, but receives at the site', () => {
    const req = oldRequirement(daysAgo(15));
    expect(() =>
      dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Alok Khandelwal', 'purchaser', { id: KARAN.id, name: KARAN.name }, ALOK_ID)
    ).toThrow(/Only Purchase Head or Director/);
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id);
    // Within this month anyone dates a PO (Karan, 21 Dec); earlier needs the tick
    expect(() => alokPO(dbStore.getRequirementById(req.id)!, addDaysToDateKey(`${today.slice(0, 7)}-01`, -1))).toThrow(/only in the current month/);
    const po = alokPO(dbStore.getRequirementById(req.id)!);
    const [grn] = dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'cement', qty_received: 10 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: ALOK_ID,
      receivedByName: 'Alok Khandelwal',
      actorRole: 'purchaser',
    });
    expect(grn.qty_received).toBe(10);
  });
});

describe('the server takes a full-rights account’s past dates', () => {
  const NOW = new Date('2026-12-11T12:00:00+05:30');
  const po = (po_date: string) => ({ collection: 'siteprocure_pos', record: { id: 'PO-1', po_date } });
  const plain = { id: ALOK_ID, name: 'Alok', role: 'purchaser', account_status: 'Approved' } as PublicUser;

  it('lets the ticked account back-date, and nobody date a step after today', () => {
    const ticked = { ...plain, full_rights: true } as PublicUser;
    expect(stepDateWrite(ticked, po('2026-11-27'), undefined, NOW)).toBeNull();
    expect(stepDateWrite(plain, po('2026-11-27'), undefined, NOW)).toEqual({ ok: false, reason: 'Only the Director dates a step before today.' });
    expect(stepDateWrite(ticked, po('2026-12-12'), undefined, NOW)).toEqual({ ok: false, reason: 'A date cannot be after today.' });
  });

  it('never lets an associate tick full rights on their own account', () => {
    const existing = { ...plain } as unknown as Record<string, unknown>;
    const decision = authorizeWrite(plain, { collection: 'siteprocure_users', record: { ...existing, full_rights: true } }, existing);
    expect(decision.ok).toBe(false);
    expect(indiaDateKey(NOW)).toBe('2026-12-11');
  });
});

describe('the screens follow the setting', () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  it('shows Approve, the date boxes and the settings column', () => {
    expect(src('src/components/requirement/RequirementList.tsx')).toMatch(/hasFullRights\(currentUser\)/);
    expect(src('src/components/common/StepDateField.tsx')).toMatch(/mayBackDate\(currentUser,/);
    expect(src('src/components/payment/PaymentTaskQueue.tsx')).toMatch(/actorId: currentUser\.id/);
    expect(src('src/components/users/TransportSettingsDialog.tsx')).toMatch(/Full rights: A to Z/);
  });
});
