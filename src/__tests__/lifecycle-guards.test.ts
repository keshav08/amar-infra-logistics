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
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { isPaymentVisibleToUser } from '@/lib/access-scope';
import { DIRECTOR, REQUIRED_PHOTOS, addApprovedUser, createTwoLinePO, dispatch, receiveAll } from './helpers/lifecycle-fixtures';
import { dateKeyDaysFromToday } from '@/lib/utils';

type Notification = Parameters<Parameters<typeof dbStore.subscribeNotifications>[0]>[0];

function collectNotifications() {
  const received: Notification[] = [];
  const unsubscribe = dbStore.subscribeNotifications((n) => received.push(n));
  return { received, stop: unsubscribe };
}

describe('dispatch is limited to what is still outstanding on the PO', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('blocks a challan that would send more than was ordered', () => {
    const po = createTwoLinePO();
    dispatch(po, [{ lineId: 'steel', qty: 6 }]);
    const before = dbStore.getChallans().length;

    expect(() => dispatch(po, [{ lineId: 'steel', qty: 5 }])).toThrow(/outstanding/i);
    expect(dbStore.getChallans()).toHaveLength(before);
  });

  it('allows exactly the outstanding quantity', () => {
    const po = createTwoLinePO();
    dispatch(po, [{ lineId: 'steel', qty: 6 }]);
    expect(dispatch(po, [{ lineId: 'steel', qty: 4 }]).status).toBe('Dispatched');
  });

  it('saves nothing when only one line of a multi-line challan is over the limit', () => {
    const po = createTwoLinePO();
    const before = dbStore.getChallans().length;
    expect(() =>
      dispatch(po, [
        { lineId: 'steel', qty: 5 },
        { lineId: 'cement', qty: 1200 },
      ])
    ).toThrow(/OPC 53 Cement/);
    expect(dbStore.getChallans()).toHaveLength(before);
  });

  it('lets the Director override the limit', () => {
    const po = createTwoLinePO();
    expect(dispatch(po, [{ lineId: 'steel', qty: 14 }], 'director').status).toBe('Dispatched');
  });
});

describe('a Purchase Head can only act on requirements for their own materials', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  const createSteelRequirement = () => {
    const site = dbStore.getSites()[0];
    return dbStore.createRequirement({
      site_id: site.id,
      site_name: site.name,
      item_category: 'Steel',
      input_mode: 'photo',
      item_details: { item_name: 'TMT Steel', quantity: 10, unit: 'MT' },
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(14),
      requested_by_id: 'user-se-1',
      requested_by_name: 'Ramesh',
      requested_by_phone: '9876543210',
      status: 'Submitted',
    });
  };

  it('rejects an approval, rejection or query from a head who does not own the material', () => {
    addApprovedUser({ name: 'Yogesh Sir', phone: '9000000001', role: 'purchase_head', pin: '1111', assigned_materials: ['Steel'] });
    addApprovedUser({ name: 'Vijay Sahu Sir', phone: '9000000002', role: 'purchase_head', pin: '1111', assigned_materials: ['Bitumen'] });
    const req = createSteelRequirement();

    expect(() => dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Vijay Sahu Sir', 'purchase_head', DIRECTOR)).toThrow(/materials/i);
    expect(() => dbStore.updateRequirementStatus(req.id, 'Rejected', 'no', 'Vijay Sahu Sir', 'purchase_head')).toThrow(/materials/i);
    expect(() => dbStore.updateRequirementStatus(req.id, 'Query', 'why', 'Vijay Sahu Sir', 'purchase_head')).toThrow(/materials/i);
    expect(dbStore.getRequirementById(req.id)?.status).toBe('Submitted');
  });

  it('lets the owning head and the director act on it', () => {
    addApprovedUser({ name: 'Yogesh Sir', phone: '9000000001', role: 'purchase_head', pin: '1111', assigned_materials: ['Steel'] });
    const req = createSteelRequirement();
    expect(dbStore.updateRequirementStatus(req.id, 'Approved', 'ok', 'Yogesh Sir', 'purchase_head', DIRECTOR)?.status).toBe('Approved');

    const second = createSteelRequirement();
    expect(dbStore.updateRequirementStatus(second.id, 'Rejected', 'no', 'Karan', 'director')?.status).toBe('Rejected');
  });
});

describe('who can receive a challan', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('rejects an engineer of another site and accepts the assigned engineer and a Purchase Associate (Sunny, 28 Dec)', () => {
    const po = createTwoLinePO();
    const sites = dbStore.getSites();
    const assigned = addApprovedUser({ name: 'Ramesh', phone: '9000000011', role: 'site_engineer', pin: '1111', assigned_site_ids: [po.site_id] });
    const elsewhere = addApprovedUser({ name: 'Other Engineer', phone: '9000000012', role: 'site_engineer', pin: '1111', assigned_site_ids: [sites[1].id] });
    const associate = addApprovedUser({ name: 'Alok', phone: '9000000013', role: 'purchaser', pin: '1111' });
    const challan = dispatch(po, [{ lineId: 'steel', qty: 5 }]);

    expect(() => receiveAll(challan, {}, elsewhere)).toThrow(/site/i);
    expect(dbStore.getChallans().find((c) => c.id === challan.id)?.status).toBe('Dispatched');
    expect(receiveAll(challan, {}, assigned).challan.status).toBe('Received');
    const next = dispatch(po, [{ lineId: 'steel', qty: 2 }]);
    dbStore.setAllowPurchaseHeadGRN(false, dbStore.getUsers().find((u) => u.role === 'director')!);
    expect(() => receiveAll(next, {}, associate)).toThrow(/turned off receiving by the purchase team/);
    dbStore.setAllowPurchaseHeadGRN(true, dbStore.getUsers().find((u) => u.role === 'director')!);
    expect(receiveAll(next, {}, associate).challan.status).toBe('Received');
  });
});

describe('payments are not visible to Site Engineers', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('hides payment tasks from the engineer of the same site', () => {
    const po = createTwoLinePO();
    const engineer = addApprovedUser({ name: 'Ramesh', phone: '9000000011', role: 'site_engineer', pin: '1111', assigned_site_ids: [po.site_id] });
    receiveAll(dispatch(po, [{ lineId: 'steel', qty: 5 }]), {}, engineer);
    const payment = dbStore.getPayments().find((p) => p.po_id === po.id)!;
    expect(isPaymentVisibleToUser(payment, engineer, dbStore.getUsers(), dbStore.getPOs())).toBe(false);
  });
});

describe('challan alerts reach only the people concerned', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('sends the dispatch alert only to the Site Engineers of the destination site', () => {
    const po = createTwoLinePO();
    const sites = dbStore.getSites();
    const local = addApprovedUser({ name: 'Ramesh', phone: '9000000011', role: 'site_engineer', pin: '1111', assigned_site_ids: [po.site_id] });
    const elsewhere = addApprovedUser({ name: 'Other Engineer', phone: '9000000012', role: 'site_engineer', pin: '1111', assigned_site_ids: [sites[1].id] });

    const { received, stop } = collectNotifications();
    dispatch(po, [{ lineId: 'steel', qty: 5 }]);
    stop();

    const alert = received.find((n) => n.title.startsWith('Challan dispatched'))!;
    expect(shouldDeliverNotification(alert, local)).toBe(true);
    expect(shouldDeliverNotification(alert, elsewhere)).toBe(false);
  });

  it('asks the responsible Purchase Head and associate for the invoice when a challan has been received', () => {
    const po = createTwoLinePO();
    const head = addApprovedUser({ name: 'Yogesh Sir', phone: '9000000001', role: 'purchase_head', pin: '1111', assigned_materials: ['Steel'] });
    const otherHead = addApprovedUser({ name: 'Vijay Sahu Sir', phone: '9000000002', role: 'purchase_head', pin: '1111', assigned_materials: ['Bitumen'] });
    const associate = addApprovedUser({ name: 'Alok', phone: '9000000013', role: 'purchaser', pin: '1111', reports_to_head_id: head.id, reports_to_head_name: head.name });
    const engineer = addApprovedUser({ name: 'Ramesh', phone: '9000000011', role: 'site_engineer', pin: '1111', assigned_site_ids: [po.site_id] });
    const challan = dispatch(po, [{ lineId: 'steel', qty: 5 }]);

    const { received, stop } = collectNotifications();
    dbStore.receiveChallan(challan.id, { lines: [{ line_id: challan.lines[0].id, qty_received: 5 }], attachments: REQUIRED_PHOTOS, receivedById: engineer.id, receivedByName: engineer.name });
    stop();

    const alerts = received.filter((n) => n.title.startsWith('Upload invoice'));
    expect(alerts.some((n) => shouldDeliverNotification(n, head))).toBe(true);
    expect(alerts.some((n) => shouldDeliverNotification(n, associate))).toBe(true);
    expect(alerts.some((n) => shouldDeliverNotification(n, otherHead))).toBe(false);
    expect(alerts.some((n) => shouldDeliverNotification(n, engineer))).toBe(false);
  });
});

describe('rejecting a challan at site', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  const reject = (challanId: string, reason = 'Wrong material delivered', who = { id: 'user-se-1', name: 'Raju Goyal' }) =>
    dbStore.rejectChallan(challanId, { reason, rejectedById: who.id, rejectedByName: who.name });

  it('marks the challan Rejected and creates no GRN, stock or payment', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 5 }]);
    const grnsBefore = dbStore.getGRNs().length;

    const rejected = reject(challan.id);

    expect(rejected.status).toBe('Rejected');
    expect(rejected.rejection_reason).toBe('Wrong material delivered');
    expect(dbStore.getGRNs()).toHaveLength(grnsBefore);
    expect(dbStore.getPayments().filter((p) => p.po_id === po.id)).toHaveLength(0);
  });

  it('gives the quantity back so it can be dispatched again', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 8 }]);
    expect(() => dispatch(po, [{ lineId: 'steel', qty: 5 }])).toThrow(/outstanding/i);

    reject(challan.id);

    const steel = dbStore.getPODeliveryMatrix(po.id).find((row) => row.lineId === 'steel')!;
    expect(steel).toMatchObject({ sent: 0, inTransit: 0, outstandingToSend: 10 });
    expect(dispatch(po, [{ lineId: 'steel', qty: 10 }]).status).toBe('Dispatched');
  });

  it('needs a reason, only works on a dispatched challan, and blocks receiving afterwards', () => {
    const po = createTwoLinePO();
    const challan = dispatch(po, [{ lineId: 'steel', qty: 5 }]);

    expect(() => reject(challan.id, '   ')).toThrow(/reason/i);
    reject(challan.id);
    expect(() => reject(challan.id)).toThrow(/already/i);
    expect(() => receiveAll(challan)).toThrow(/already/i);
  });

  it('can only be done by the Site Engineer of the destination site (or the Director)', () => {
    const po = createTwoLinePO();
    const sites = dbStore.getSites();
    const elsewhere = addApprovedUser({ name: 'Other Engineer', phone: '9000000012', role: 'site_engineer', pin: '1111', assigned_site_ids: [sites[1].id] });
    const challan = dispatch(po, [{ lineId: 'steel', qty: 5 }]);
    expect(() => reject(challan.id, 'Wrong material', elsewhere)).toThrow(/site/i);
    expect(dbStore.getChallans().find((c) => c.id === challan.id)?.status).toBe('Dispatched');
  });
});

describe('raising a query on a requirement', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  function submittedRequirement() {
    const site = dbStore.getSites()[0];
    return dbStore.createRequirement({
      site_id: site.id,
      site_name: site.name,
      item_category: 'Steel',
      input_mode: 'photo',
      item_details: { item_name: 'TMT Steel', quantity: 10, unit: 'MT' },
      priority: 'normal',
      required_by_date: dateKeyDaysFromToday(14),
      requested_by_id: 'user-se-1',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9876543210',
      status: 'Submitted',
    });
  }

  it('needs a comment so the Site Engineer knows what to clarify', () => {
    const req = submittedRequirement();
    expect(() => dbStore.updateRequirementStatus(req.id, 'Query', '  ', 'Director', 'director')).toThrow(
      /comment/i
    );
    expect(dbStore.getRequirements().find((r) => r.id === req.id)?.status).toBe('Submitted');
  });

  it('notifies only the requesting Site Engineer with the question', () => {
    const req = submittedRequirement();
    const { received, stop } = collectNotifications();
    dbStore.updateRequirementStatus(req.id, 'Query', 'Which diameter is needed?', 'Director', 'director');
    stop();

    const notice = received.find((n) => n.type === 'REQUIREMENT_QUERY');
    expect(notice).toBeDefined();
    expect(notice?.message).toContain('Which diameter is needed?');
    expect(notice?.targetUserIds).toEqual(['user-se-1']);
    expect(notice?.targetRoles).toEqual(['site_engineer']);
  });
});
