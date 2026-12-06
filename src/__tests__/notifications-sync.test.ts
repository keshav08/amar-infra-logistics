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
import type { PurchaseOrder, UserProfile } from '@/types';
import { DIRECTOR, addApprovedUser, createTwoLinePO, dispatch } from './helpers/lifecycle-fixtures';
import { dateKeyDaysFromToday } from '@/lib/utils';

/** A second PO for the same site and vendor as `base`, raised for approval instead of issued directly. */
function createPendingPO(base: PurchaseOrder, creator: UserProfile): PurchaseOrder {
  const req = dbStore.createRequirement({
    site_id: base.site_id,
    site_name: base.site_name,
    item_category: 'Steel',
    input_mode: 'photo',
    item_details: { item_name: 'TMT Steel Fe550D', quantity: 10, unit: 'MT' },
    priority: 'normal',
    required_by_date: dateKeyDaysFromToday(14),
    requested_by_id: 'user-se-1',
    requested_by_name: 'Raju Goyal',
    requested_by_phone: '7974261631',
    status: 'Submitted',
  });
  dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', DIRECTOR);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, po_number, created_at, updated_at, ...rest } = base;
  return dbStore.createPO(
    { ...rest, requirement_id: req.id, status: 'Pending Approval', created_by_id: creator.id, created_by_name: creator.name },
    creator.name,
    'purchaser'
  );
}

const forUser = (user: Pick<UserProfile, 'id' | 'name' | 'role'>) =>
  dbStore.getNotifications().filter((n) => shouldDeliverNotification(n, user));

describe('stored notifications (synced through Neon to every device)', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('are saved in the synced collection with a reference to the record, not the record itself', () => {
    const po = createTwoLinePO();
    dispatch(po, [{ lineId: 'steel', qty: 4 }]);

    const saved = JSON.parse(memoryStorage.get('siteprocure_app_notifications') ?? '[]');
    const challanNote = saved.find((n: { title: string }) => n.title.startsWith('Challan dispatched'));
    expect(challanNote).toBeDefined();
    expect(challanNote.entity_id).toMatch(/^CHAL-/);
    expect(challanNote).not.toHaveProperty('data');
    expect(challanNote).not.toHaveProperty('site_id');
  });

  it('tell the Site Engineer of the destination site that a challan is waiting to be received', () => {
    const po = createTwoLinePO();
    const engineer = addApprovedUser({ name: 'Ramesh Mohanty', phone: '9000000010', role: 'site_engineer', pin: '1111', assigned_site_ids: [po.site_id] });
    const elsewhere = dbStore.getSites().find((s) => s.id !== po.site_id)!;
    const otherEngineer = addApprovedUser({ name: 'Other Engineer', phone: '9000000011', role: 'site_engineer', pin: '1111', assigned_site_ids: [elsewhere.id] });

    dispatch(po, [{ lineId: 'steel', qty: 4 }]);

    expect(forUser(engineer).some((n) => n.title.startsWith('Challan dispatched'))).toBe(true);
    expect(forUser(otherEngineer).some((n) => n.title.startsWith('Challan dispatched'))).toBe(false);
  });
});

describe('PO approval notifications', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('ask the Director to approve a PO raised for approval', () => {
    const creator = addApprovedUser({ name: 'Alok Khandelwal', phone: '9000000003', role: 'purchaser', pin: '1111' });
    const pending = createPendingPO(createTwoLinePO(), creator);

    const director = { id: 'user-karan', name: 'Karan', role: 'director' as const };
    const note = forUser(director).find((n) => n.type === 'PO_SUBMITTED');
    expect(note?.entity_id).toBe(pending.id);
    expect(forUser(creator).some((n) => n.type === 'PO_SUBMITTED')).toBe(false);
  });

  it('tell the purchaser who raised the PO, and nobody else in purchasing, once it is approved', () => {
    const creator = addApprovedUser({ name: 'Alok Khandelwal', phone: '9000000003', role: 'purchaser', pin: '1111' });
    const colleague = addApprovedUser({ name: 'Other Associate', phone: '9000000004', role: 'purchaser', pin: '1111' });
    const pending = createPendingPO(createTwoLinePO(), creator);

    dbStore.approvePO(pending.id, 'Karan', 'director');

    const approved = forUser(creator).find((n) => n.type === 'PO_APPROVED' && n.entity_id === pending.id);
    expect(approved?.title).toBe(`PO approved: ${pending.po_number}`);
    expect(forUser(colleague).some((n) => n.title === `PO approved: ${pending.po_number}`)).toBe(false);
  });

  it('tell the Site Engineer of that site that the material has been ordered', () => {
    const creator = addApprovedUser({ name: 'Alok Khandelwal', phone: '9000000003', role: 'purchaser', pin: '1111' });
    const base = createTwoLinePO();
    const engineer = addApprovedUser({ name: 'Ramesh Mohanty', phone: '9000000010', role: 'site_engineer', pin: '1111', assigned_site_ids: [base.site_id] });
    const pending = createPendingPO(base, creator);

    dbStore.approvePO(pending.id, 'Karan', 'director');

    expect(forUser(engineer).some((n) => n.title === `PO issued for ${pending.site_name}: ${pending.po_number}`)).toBe(true);
  });

  it('are not sent again when an already issued PO is approved a second time', () => {
    const po = createTwoLinePO();
    const before = dbStore.getNotifications().length;
    dbStore.approvePO(po.id, 'Karan', 'director');
    expect(dbStore.getNotifications().length).toBe(before);
  });
});
