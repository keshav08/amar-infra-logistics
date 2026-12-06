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
import type { UserProfile } from '@/types';
import { dateKeyDaysFromToday } from '@/lib/utils';

const DIRECTOR = { id: 'user-karan', name: 'Karan' };

function createSubmittedRequirement(category = 'Steel') {
  const site = dbStore.getSites()[0];
  return dbStore.createRequirement({
    site_id: site.id,
    site_name: site.name,
    item_category: category,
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

function addApprovedUser(input: Parameters<typeof dbStore.registerUser>[0]): UserProfile {
  const user = dbStore.registerUser(input);
  dbStore.approveUser(user.id, 'Karan', 'director');
  return user;
}

describe('requirement approval by the Purchase Head', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('cannot approve without naming the director who was consulted', () => {
    const req = createSubmittedRequirement();
    expect(() =>
      dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head')
    ).toThrow(/director/i);
    expect(dbStore.getRequirementById(req.id)?.status).toBe('Submitted');
  });

  it('records which director confirmed the approval', () => {
    const req = createSubmittedRequirement();
    const approved = dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', DIRECTOR);
    expect(approved?.status).toBe('Approved');
    expect(approved?.confirmed_with_director_id).toBe('user-karan');
    expect(approved?.confirmed_with_director_name).toBe('Karan');
  });

  it('does not ask a director to name a director when approving as the director', () => {
    const req = createSubmittedRequirement();
    expect(dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Karan', 'director')?.status).toBe('Approved');
  });

  it('still lets the Purchase Head reject or query without naming a director', () => {
    const req = createSubmittedRequirement();
    expect(dbStore.updateRequirementStatus(req.id, 'Query', 'Need spec', 'Yogesh Sir', 'purchase_head')?.status).toBe('Query');
  });

  it('rejects a director who is not an approved director account', () => {
    const req = createSubmittedRequirement();
    expect(() =>
      dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', 'Yogesh Sir', 'purchase_head', {
        id: 'user-nobody',
        name: 'Nobody',
      })
    ).toThrow(/director/i);
  });
});

describe('notification to the Purchase Associate after approval', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('goes to the associates working under the approving Purchase Head, and to nobody else', () => {
    const head = addApprovedUser({ name: 'Yogesh Sir', phone: '9000000001', role: 'purchase_head', pin: '1111', assigned_materials: ['Steel'] });
    const otherHead = addApprovedUser({ name: 'Other Head', phone: '9000000002', role: 'purchase_head', pin: '1111', assigned_materials: ['Cement'] });
    const mine = addApprovedUser({ name: 'Alok Khandelwal', phone: '9000000003', role: 'purchaser', pin: '1111', reports_to_head_id: head.id, reports_to_head_name: head.name });
    const theirs = addApprovedUser({ name: 'Other Associate', phone: '9000000004', role: 'purchaser', pin: '1111', reports_to_head_id: otherHead.id, reports_to_head_name: otherHead.name });

    const received: Parameters<Parameters<typeof dbStore.subscribeNotifications>[0]>[0][] = [];
    const unsubscribe = dbStore.subscribeNotifications((n) => received.push(n));

    const req = createSubmittedRequirement('Steel');
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', head.name, 'purchase_head', DIRECTOR);
    unsubscribe();

    const approval = received.find((n) => n.type === 'REQUIREMENT_APPROVED')!;
    expect(approval).toBeDefined();
    expect(shouldDeliverNotification(approval, mine)).toBe(true);
    expect(shouldDeliverNotification(approval, theirs)).toBe(false);
    expect(shouldDeliverNotification(approval, head)).toBe(false);
  });

  it('falls back to every Purchase Associate when none is assigned to that head', () => {
    const head = addApprovedUser({ name: 'Yogesh Sir', phone: '9000000001', role: 'purchase_head', pin: '1111' });
    const associate = addApprovedUser({ name: 'Alok Khandelwal', phone: '9000000003', role: 'purchaser', pin: '1111' });

    const received: Parameters<Parameters<typeof dbStore.subscribeNotifications>[0]>[0][] = [];
    const unsubscribe = dbStore.subscribeNotifications((n) => received.push(n));
    const req = createSubmittedRequirement('Steel');
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', head.name, 'purchase_head', DIRECTOR);
    unsubscribe();

    const approval = received.find((n) => n.type === 'REQUIREMENT_APPROVED')!;
    expect(shouldDeliverNotification(approval, associate)).toBe(true);
  });
});
