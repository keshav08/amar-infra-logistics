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

import { dbStore } from '@/lib/db-store';
import { addDaysToDateKey } from '@/lib/requirement-date';
import {
  approvalDateOf,
  mayBackDate,
  poDateOf,
  receivedDateOf,
  stepBeforePayment,
  stepBeforePO,
  stepBeforeReceipt,
  stepDateProblem,
  stepDateWindow,
} from '@/lib/step-dates';
import { authorizeWrite, indiaDateKey, stepDateWrite } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { todayDateKey } from '@/lib/utils';
import { ageingDays } from '@/lib/finance';
import { posAwaitingInvoice } from '@/lib/invoice-queue';
import { pendingWork } from '@/lib/pending-work';
import { receivedAtOf } from '@/lib/step-dates';
import type { PurchaseOrder, SiteRequirement } from '@/types';
import { DIRECTOR, REQUIRED_PHOTOS } from './helpers/lifecycle-fixtures';

const KARAN = { id: DIRECTOR.id, name: DIRECTOR.name, role: 'director' as const };
const today = todayDateKey();
/** The last day of the month before this one: a PO may not be dated then without past dates on (Karan, 21 Dec). */
const lastMonth = addDaysToDateKey(`${today.slice(0, 7)}-01`, -1);
const daysAgo = (n: number) => addDaysToDateKey(today, -n);

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('the rules for a step date (QA 1112, K1)', () => {
  it('lets only the Director back-date, and only with past dates on', () => {
    expect(mayBackDate('director', { allow_past_requirement_dates: true })).toBe(true);
    expect(mayBackDate('director', { allow_past_requirement_dates: false })).toBe(false);
    expect(mayBackDate('purchase_head', { allow_past_requirement_dates: true })).toBe(false);
    expect(mayBackDate('purchaser', { allow_past_requirement_dates: true })).toBe(false);
  });

  it('refuses a day after today, before the step before, or before today for anyone else', () => {
    const before = { date: '2026-11-26', label: 'requirement date' };
    const at = { today: '2026-12-11', before };
    expect(stepDateProblem('2026-11-27', 'approval date', { ...at, backDating: true })).toBeNull();
    expect(stepDateProblem('2026-11-26', 'approval date', { ...at, backDating: true })).toBeNull();
    expect(stepDateProblem('2026-12-12', 'approval date', { ...at, backDating: true })).toMatch(/cannot be after today/);
    expect(stepDateProblem('2026-11-25', 'approval date', { ...at, backDating: true })).toBe(
      'The approval date cannot be before the requirement date (26 Nov 2026).'
    );
    expect(stepDateProblem('2026-11-27', 'approval date', { ...at, backDating: false })).toMatch(/Only the Director/);
    expect(stepDateProblem('2026-12-11', 'approval date', { ...at, backDating: false })).toBeNull();
    expect(stepDateProblem('', 'PO date', { ...at, backDating: true })).toBe('Pick the PO date.');
  });

  it('offers the days from the step before to today', () => {
    expect(stepDateWindow({ date: '2026-11-26', label: 'x' }, '2026-12-11')).toEqual({ min: '2026-11-26', max: '2026-12-11' });
    expect(stepDateWindow(undefined, '2026-12-11')).toEqual({ min: undefined, max: '2026-12-11' });
  });

  it('reads older records by the day they were entered', () => {
    expect(approvalDateOf({ reviewed_at: '2026-12-05T06:00:00Z' })).toBe('2026-12-05');
    expect(approvalDateOf({ approval_date: '2026-11-27', reviewed_at: '2026-12-11T06:00:00Z' })).toBe('2026-11-27');
    expect(poDateOf({ created_at: '2026-12-05T06:00:00Z' })).toBe('2026-12-05');
    expect(receivedDateOf({ received_date: '2026-11-29', created_at: '2026-12-11T06:00:00Z' })).toBe('2026-11-29');
  });

  it('puts each step after the one before it', () => {
    const approved = { requirement_date: '2026-11-26', created_at: '2026-12-11T06:00:00Z', approval_date: '2026-11-27', status: 'Approved' } as SiteRequirement;
    expect(stepBeforePO(approved)).toEqual({ date: '2026-11-27', label: 'approval date' });
    expect(stepBeforePO({ ...approved, status: 'Submitted', approval_date: undefined })).toEqual({ date: '2026-11-26', label: 'requirement date' });
    const po = { po_date: '2026-11-27', created_at: '2026-12-11T06:00:00Z' };
    expect(stepBeforeReceipt(po, { challan_date: '2026-11-28', date: '2026-12-11T06:00:00Z' })).toEqual({ date: '2026-11-28', label: 'challan date' });
    expect(stepBeforeReceipt(po)).toEqual({ date: '2026-11-27', label: 'PO date' });
    const grns = [{ id: 'G1', received_date: '2026-11-29', created_at: '2026-12-11T06:00:00Z' }];
    expect(stepBeforePayment({ grn_ids: ['G1'], bill_amount: 100, bill_date: '2026-11-30' }, grns, po)).toEqual({ date: '2026-11-30', label: 'invoice date' });
    expect(stepBeforePayment({ grn_ids: ['G1'] }, grns, po)).toEqual({ date: '2026-11-29', label: 'received date' });
  });
});

/** A requirement dated `date`, raised by Karan with past dates on. */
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
    requested_by_id: KARAN.id,
    requested_by_name: KARAN.name,
    requested_by_phone: '9999999999',
    status: 'Submitted',
  });
}

function poFor(req: SiteRequirement, poDate?: string, role: 'director' | 'purchaser' = 'director'): PurchaseOrder {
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
      created_by_id: KARAN.id,
      created_by_name: KARAN.name,
      ...(poDate ? { po_date: poDate } : {}),
    },
    role === 'director' ? KARAN.name : 'Alok',
    role
  );
}

describe('the Director enters an old purchase with its real dates (QA 1112, K1)', () => {
  beforeEach(() => {
    dbStore.setAllowPastRequirementDates(true, KARAN);
  });

  it('dates the approval, PO, receipt and payment as entered, and logs them as dated', () => {
    const req = oldRequirement(daysAgo(15));
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id, { date: daysAgo(14) });
    expect(dbStore.getRequirementById(req.id)?.approval_date).toBe(daysAgo(14));

    const po = poFor(dbStore.getRequirementById(req.id)!, daysAgo(13));
    expect(po.po_date).toBe(daysAgo(13));

    const grns = dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'cement', qty_received: 10 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: KARAN.id,
      receivedByName: KARAN.name,
      actorRole: 'director',
      receivedDate: daysAgo(12),
    });
    expect(grns.map((g) => g.received_date)).toEqual([daysAgo(12)]);

    const row = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    dbStore.approvePayment(row.id, KARAN.name, 'director');
    const paid = dbStore.markPaymentPaid(row.id, 4720, 'NEFT/RTGS', 'UTR-K1', '', false, KARAN.name, undefined, undefined, {
      date: daysAgo(10),
      actorRole: 'director',
    })!;
    expect(paid.payment_date).toBe(daysAgo(10));
    expect(paid.payment_parts?.[0].date).toBe(daysAgo(10));

    const audit = dbStore.getAuditLogs().map((a) => a.comment).join('\n');
    expect(audit).toMatch(/dated \d{2} \w{3} \d{4}/);
  });

  it('never takes a day after today, or before the step before it', () => {
    const req = oldRequirement(daysAgo(15));
    expect(() =>
      dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id, { date: addDaysToDateKey(today, 1) })
    ).toThrow(/cannot be after today/);
    expect(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id, { date: daysAgo(16) })).toThrow(
      /cannot be before the requirement date/
    );
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id, { date: daysAgo(14) });
    // A PO may come before the approval is recorded (Karan, 21 Dec), never before the requirement
    expect(() => poFor(dbStore.getRequirementById(req.id)!, daysAgo(16))).toThrow(/PO date cannot be before the requirement date/);
    expect(dbStore.getPOs().some((p) => p.requirement_id === req.id)).toBe(false);
  });

  it('dates everyone else’s steps today, and refuses their earlier days', () => {
    dbStore.setAllowPastRequirementDates(true, KARAN);
    const req = oldRequirement(daysAgo(15));
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', DIRECTOR);
    expect(dbStore.getRequirementById(req.id)?.approval_date).toBe(today);
    // A PO is the exception: its maker dates it any day of this month (Karan, 21 Dec)
    expect(() => poFor(dbStore.getRequirementById(req.id)!, lastMonth, 'purchaser')).toThrow(/only in the current month/);
    expect(poFor(dbStore.getRequirementById(req.id)!, undefined, 'purchaser').po_date).toBe(today);
  });

  it('refuses the Director an earlier day once past dates are off', () => {
    dbStore.setAllowPastRequirementDates(false, KARAN);
    const req = oldRequirement(today);
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id);
    expect(() => poFor(dbStore.getRequirementById(req.id)!, lastMonth)).toThrow(/only in the current month/);
  });
});

describe('the server checks a step date when it changes (QA 1112, K1)', () => {
  const NOW = new Date('2026-12-11T12:00:00+05:30');
  const purchaser = { id: 'u-alok', name: 'Alok', role: 'purchaser' } as PublicUser;
  const director = { id: 'user-karan', name: 'Karan', role: 'director' } as PublicUser;
  const po = (po_date: string) => ({ collection: 'siteprocure_pos', record: { id: 'PO-1', po_date } });

  it('knows the day in India from the UTC clock', () => {
    expect(indiaDateKey(new Date('2026-12-10T19:00:00Z'))).toBe('2026-12-11');
    expect(indiaDateKey(new Date('2026-12-10T18:00:00Z'))).toBe('2026-12-10');
  });

  it('lets the Director back-date; anyone else only the last few days, from a phone that was offline', () => {
    expect(stepDateWrite(director, po('2026-11-27'), undefined, NOW)).toBeNull();
    expect(stepDateWrite(purchaser, po('2026-12-11'), undefined, NOW)).toBeNull();
    expect(stepDateWrite(purchaser, po('2026-12-09'), undefined, NOW)).toBeNull();
    expect(stepDateWrite(purchaser, po('2026-11-27'), undefined, NOW)).toEqual({ ok: false, reason: 'Only the Director dates a step before today.' });
  });

  it('refuses a day after today, and leaves a date that did not change alone', () => {
    expect(stepDateWrite(director, po('2026-12-12'), undefined, NOW)).toEqual({ ok: false, reason: 'A date cannot be after today.' });
    expect(stepDateWrite(purchaser, po('2026-11-01'), { id: 'PO-1', po_date: '2026-11-01' }, NOW)).toBeNull();
    expect(stepDateWrite(purchaser, { collection: 'siteprocure_payments', record: { id: 'P', payment_date: '11/12/2026' } }, undefined, NOW)).toEqual({
      ok: false,
      reason: 'That date is not a day.',
    });
  });

  it('applies to every role through authorizeWrite', () => {
    const tomorrow = addDaysToDateKey(indiaDateKey(), 1);
    expect(authorizeWrite(director, { collection: 'siteprocure_grns', record: { id: 'G', received_date: tomorrow } }, undefined).ok).toBe(false);
    expect(authorizeWrite(director, { collection: 'siteprocure_grns', record: { id: 'G', received_date: indiaDateKey() } }, undefined).ok).toBe(true);
  });
});

describe('an old purchase waits from the dates it was entered with (QA 1112, K2)', () => {
  beforeEach(() => {
    dbStore.setAllowPastRequirementDates(true, KARAN);
  });

  it('ages an invoice still to come from the day the goods came, not the day it was entered', () => {
    const req = oldRequirement(daysAgo(15));
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id, { date: daysAgo(14) });
    const po = poFor(dbStore.getRequirementById(req.id)!, daysAgo(13));
    const [grn] = dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'cement', qty_received: 10 }],
      attachments: REQUIRED_PHOTOS,
      receivedById: KARAN.id,
      receivedByName: KARAN.name,
      actorRole: 'director',
      receivedDate: daysAgo(12),
    });
    expect(receivedAtOf(grn)).toBe(daysAgo(12));

    const data = { pos: dbStore.getPOs(), grns: dbStore.getGRNs(), invoices: dbStore.getInvoices(), returns: dbStore.getPurchaseReturns(), payments: dbStore.getPayments() };
    expect(posAwaitingInvoice([dbStore.getPOs().find((p) => p.id === po.id)!], data)[0].firstReceivedAt).toBe(daysAgo(12));
    const due = pendingWork(data, 'all').invoices.rows.find((r) => r.poId === po.id);
    expect(due?.days).toBe(ageingDays(daysAgo(12)));
    expect(due!.days).toBeGreaterThanOrEqual(11);
  });

  it('keeps the time of a receipt recorded on the day', () => {
    expect(receivedAtOf({ received_date: '2026-12-11', created_at: '2026-12-11T09:30:00+05:30' })).toBe('2026-12-11T09:30:00+05:30');
    expect(receivedAtOf({ created_at: '2026-12-11T09:30:00+05:30' })).toBe('2026-12-11T09:30:00+05:30');
  });
});
