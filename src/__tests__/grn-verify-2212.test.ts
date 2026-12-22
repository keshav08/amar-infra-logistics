import { beforeEach, describe, expect, it, vi } from 'vitest';

const { memoryStorage } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', mockStorage);
  vi.stubGlobal('navigator', { onLine: false });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), localStorage: mockStorage, atob: globalThis.atob.bind(globalThis), btoa: globalThis.btoa.bind(globalThis) });
  return { memoryStorage: store };
});

import { dbStore } from '@/lib/db-store';
import { buildBankBatch } from '@/lib/bank-batch';
import { grnVerifierIds, keptVerifications, paymentVerifyHold, verifierChoices, verifiersPending } from '@/lib/grn-verify';
import { createTwoLinePO, dispatch, receiveAll, DIRECTOR } from './helpers/lifecycle-fixtures';

/** Sunny, 22 Dec: after the site's GRN, Karan and Ansari ji both verify it, and its bill is not paid before both have. */
const KARAN = { id: DIRECTOR.id, name: DIRECTOR.name, role: 'director' as const };
const second = () => {
  const u = dbStore.getUsers().find((x) => x.role === 'purchase_head' && (x.account_status || 'Approved') === 'Approved')!;
  return { id: u.id, name: u.name, role: u.role };
};
const receive = () => {
  const { grns } = receiveAll(dispatch(createTwoLinePO(), [{ lineId: 'steel', qty: 10 }]));
  const bill = dbStore.getPayments().find((p) => p.grn_ids.includes(grns[0].id))!;
  dbStore.approvePayment(bill.id, 'Karan', 'director');
  return { grn: grns[0], bill };
};
const pay = (id: string) => dbStore.markPaymentPaid(id, 100, 'UPI', 'UTR1', '', true, 'Karan');

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('two people verify the goods received', () => {
  it('is off until the Director names two people, and then holds only new receipts', () => {
    const before = receive();
    expect(dbStore.paymentVerifyHold(before.bill)).toBeNull();
    expect(() => dbStore.setGRNVerifiers([KARAN.id, second().id], second())).toThrow(/Only the Director/);
    expect(() => dbStore.setGRNVerifiers([KARAN.id], KARAN)).toThrow(/two different people/);
    expect(() => dbStore.setGRNVerifiers([KARAN.id, KARAN.id], KARAN)).toThrow(/two different people/);
    const engineer = dbStore.getUsers().find((u) => u.role === 'site_engineer')!;
    expect(() => dbStore.setGRNVerifiers([KARAN.id, engineer.id], KARAN)).toThrow(/not site engineers/);
    expect(verifierChoices(dbStore.getUsers()).every((u) => u.role !== 'site_engineer')).toBe(true);

    vi.useFakeTimers({ now: Date.now() + 5000, toFake: ['Date'] });
    try {
      dbStore.setGRNVerifiers([KARAN.id, second().id], KARAN);
      expect(dbStore.paymentVerifyHold(before.bill)).toBeNull();
      expect(dbStore.paymentVerifyHold(receive().bill)).toContain(`${KARAN.name} and ${second().name}`);
      dbStore.setGRNVerifiers([], KARAN);
      expect(grnVerifierIds(dbStore.getAppSettings())).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the payment until both have verified, whoever pays', () => {
    dbStore.setGRNVerifiers([KARAN.id, second().id], KARAN);
    const { grn, bill } = receive();
    expect(() => pay(bill.id)).toThrow(/cannot be paid yet/);
    expect(() => dbStore.recordPaymentDone(bill.id, { amountPaid: 1, mode: 'UPI', utr: 'U', paidBy: 'Karan' })).toThrow(/cannot be paid yet/);
    expect(() => dbStore.verifyGRN(grn.id, { id: 'someone', name: 'Someone', role: 'purchaser' })).toThrow(/Only the two people/);
    dbStore.verifyGRN(grn.id, KARAN);
    dbStore.verifyGRN(grn.id, KARAN);
    expect(dbStore.getGRNs().find((g) => g.id === grn.id)!.verifications).toHaveLength(1);
    expect(dbStore.paymentVerifyHold(bill)).toBe(`${grn.id} still to be verified by ${second().name}.`);
    expect(() => pay(bill.id)).toThrow(/cannot be paid yet/);
    dbStore.verifyGRN(grn.id, second());
    expect(pay(bill.id)?.status).toBe('Partially Paid');
  });

  it('tells the two people once for a delivery of several items', async () => {
    dbStore.setGRNVerifiers([KARAN.id, second().id], KARAN);
    receiveAll(dispatch(createTwoLinePO(), [{ lineId: 'steel', qty: 10 }, { lineId: 'cement', qty: 5 }]));
    await Promise.resolve();
    const told = dbStore.getNotifications().filter((n) => n.type === 'GRN_VERIFY');
    expect(told).toHaveLength(1);
    expect(told[0].targetUserIds).toEqual([KARAN.id, second().id]);
    expect(told[0].message).toMatch(/10 MT TMT Steel.*5 Bags OPC 53 Cement/);
  });

  it('leaves an unverified bill out of the bank file, and names it', () => {
    dbStore.setGRNVerifiers([KARAN.id, second().id], KARAN);
    const { bill } = receive();
    const billed = { ...dbStore.getPayments().find((p) => p.id === bill.id)!, bill_amount: 100 };
    const batch = buildBankBatch([billed], [], () => ({ account_number: '1234567890', ifsc: 'HDFC0000001' }), (p) => Boolean(dbStore.paymentVerifyHold(p)));
    expect(batch.lines).toHaveLength(0);
    expect(batch.notVerified).toHaveLength(1);
  });
});

describe('the rules both sides share', () => {
  const settings = { grn_verifier_ids: ['a', 'b'], grn_verify_from: '2026-12-22T10:00:00.000Z' };
  const v = (user_id: string) => ({ user_id, name: user_id.toUpperCase(), at: '2026-12-22T12:00:00.000Z' });

  it('keeps stored verifications and adds only the writer\'s own', () => {
    expect(keptVerifications([v('a'), v('b')], [], { id: 'a', name: 'A' }, settings).map((x) => x.user_id)).toEqual(['a']);
    expect(keptVerifications(undefined, [v('a')], { id: 'x', name: 'X' }, settings)).toEqual([v('a')]);
    expect(keptVerifications([v('b')], [v('a')], { id: 'b', name: 'B' }, settings).map((x) => x.user_id)).toEqual(['a', 'b']);
    expect(keptVerifications([v('x')], [], { id: 'x', name: 'X' }, settings)).toEqual([]);
  });

  it('stays verified when a name is changed after both have verified', () => {
    const grn = { id: 'g', created_at: '2026-12-22T11:00:00.000Z', verifications: [v('a'), v('b')] };
    expect(verifiersPending(grn, { ...settings, grn_verifier_ids: ['a', 'c'] })).toEqual([]);
    expect(verifiersPending({ ...grn, verifications: [v('a')] }, { ...settings, grn_verifier_ids: ['a', 'c'] })).toEqual(['c']);
  });

  it('a bill naming no receipt waits for every receipt of its PO', () => {
    const grns = [{ id: 'g1', po_id: 'p', created_at: '2026-12-22T11:00:00.000Z' }, { id: 'g2', po_id: 'q', created_at: '2026-12-22T11:00:00.000Z' }];
    expect(paymentVerifyHold({ po_id: 'p', grn_ids: [] }, grns, settings, [])).toMatch(/^g1 still/);
    expect(paymentVerifyHold({ po_id: 'z', grn_ids: [] }, grns, settings, [])).toBeNull();
  });
});
