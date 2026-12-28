import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
import { freePONumber, plainRecordNumber } from '@/lib/record-numbers';
import { stepDateWrite, storable } from '@/lib/server/access-policy';
import type { PublicUser } from '@/lib/server/login';
import { isPartyOf, partiesOf, withOwnerPersons } from '@/lib/item-heads';
import { poDateProblem, poDateWindow, stepBeforePODate } from '@/lib/step-dates';
import { purchaseHeadReceivesOn, receivesAtSite } from '@/lib/transport-dept';
import { addDaysToDateKey } from '@/lib/requirement-date';
import { formatVehicleNumber, todayDateKey, vehicleNumberProblem } from '@/lib/utils';
import { openPicker } from '@/lib/keyboard-entry';
import { DIRECTOR, REQUIRED_PHOTOS, line, raisePOWith } from './helpers/lifecycle-fixtures';

/**
 * Karan's 21 Dec notes (Karan/21st Dec: two voice notes, two videos) and Sunny's three points of the same day:
 * plain PO numbers, the Director's switch for Purchase Head receiving, vehicle numbers as the site knows them, Arvind
 * Sir's diesel parties, GSTIN optional, the PO's own date, and Unit / GST picked from the keyboard.
 */

const KARAN = { id: DIRECTOR.id, name: DIRECTOR.name, role: 'director' as const };
const YOGESH = { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' as const };
const today = todayDateKey();
const src = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8');

beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

describe('1. PO numbers are plain numbers (Sunny: "PO ko numeric krna")', () => {
  it('drops the device tag from the number people read, and keeps it on the id', () => {
    expect(plainRecordNumber('PO-2026-0043-K7')).toBe('PO-2026-0043');
    expect(plainRecordNumber('PO-2026-0043')).toBe('PO-2026-0043');
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 10, 300)], false);
    expect(po.po_number).toMatch(/^PO-2026-\d{4}$/);
    expect(po.id).toMatch(/^PO-2026-\d{4}-[A-Z0-9]{2}$/);
    expect(po.id.startsWith(po.po_number)).toBe(true);
    const next = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 10, 300)], false);
    expect(Number(next.po_number.slice(-4))).toBe(Number(po.po_number.slice(-4)) + 1);
  });

  it('gives a PO the next free number on the server when another phone already used it', () => {
    const taken = new Set(['PO-2026-0043', 'PO-2026-0044']);
    expect(freePONumber('PO-2026-0045', taken, { 'PO-2026-': 44 })).toBeNull();
    expect(freePONumber('PO-2026-0043', taken, { 'PO-2026-': 44 })).toBe('PO-2026-0045');
    expect(freePONumber('PO-2026-0043', new Set([...taken, 'PO-2026-0045']), { 'PO-2026-': 44 })).toBe('PO-2026-0046');
  });

  it('keeps the number a PO was first saved with when the phone sends it again', () => {
    const stored = { id: 'PO-2026-0043-K7', po_number: 'PO-2026-0045' };
    expect(storable('siteprocure_pos', { id: 'PO-2026-0043-K7', po_number: 'PO-2026-0043', status: 'Issued' }, stored).po_number).toBe('PO-2026-0045');
    expect(storable('siteprocure_pos', { id: 'PO-2026-0050-AB', po_number: 'PO-2026-0050' }).po_number).toBe('PO-2026-0050');
  });
});

describe('2. Purchase Head verify & receive, under a Director switch (Sunny)', () => {
  const sites = [
    { id: 'site-odi', code: 'ODI', name: 'Odisha' },
    { id: 'site-td', code: 'TRANSPORT', name: 'Transport Dept' },
  ];

  it('is on until the Director turns it off, and never covers Transport Dept', () => {
    expect(purchaseHeadReceivesOn(dbStore.getAppSettings())).toBe(true);
    expect(receivesAtSite(YOGESH, 'site-odi', sites, true)).toBe(true);
    expect(receivesAtSite(YOGESH, 'site-odi', sites, false)).toBe(false);
    expect(receivesAtSite(YOGESH, 'site-td', sites, true)).toBe(false);
    // The same switch covers a Purchase Associate (28 Dec)
    expect(receivesAtSite({ id: 'a', name: 'A', role: 'purchaser' }, 'site-odi', sites, false)).toBe(false);
    expect(receivesAtSite({ id: 'e', name: 'E', role: 'site_engineer' }, 'site-odi', sites, false)).toBe(true);
  });

  it('only the Director changes it, and with it off the store refuses a Purchase Head receipt', () => {
    expect(() => dbStore.setAllowPurchaseHeadGRN(false, YOGESH)).toThrow(/Only the Director/);
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 10, 300)], false);
    dbStore.setAllowPurchaseHeadGRN(false, KARAN);
    expect(dbStore.getAppSettings().allow_purchase_head_grn).toBe(false);
    const receive = () =>
      dbStore.receivePODirect(po.id, {
        vehicleNumber: 'Auto - 1234',
        lines: [{ line_id: 'cem', qty_received: 10 }],
        attachments: REQUIRED_PHOTOS,
        receivedById: YOGESH.id,
        receivedByName: YOGESH.name,
      });
    expect(receive).toThrow(/turned off receiving by the purchase team/);
    dbStore.setAllowPurchaseHeadGRN(true, KARAN);
    expect(receive()[0].vehicle_number).toBe('AUTO - 1234');
  });

  it('has its switch in the Director settings', () => {
    const settings = src('src/components/admin/AdminSettingsModal.tsx');
    expect(settings).toContain('data-testid="allow-purchase-head-grn-switch"');
    expect(settings).toContain("currentUser.role === 'director'");
  });
});

describe('3. Vehicle numbers as the site knows them (Sunny: "E riksha - 7808")', () => {
  it('takes any vehicle with its number, and tidies a full registration', () => {
    for (const v of ['E riksha - 7808', 'Auto - 1234', 'Hywa :- 5521', '7808', 'CG07LY4441']) expect(vehicleNumberProblem(v)).toBeNull();
    expect(vehicleNumberProblem('')).toBe('Enter the vehicle number.');
    expect(vehicleNumberProblem('Auto')).toMatch(/Add the vehicle number/);
    expect(vehicleNumberProblem('x'.repeat(41) + '1')).toMatch(/40 characters/);
    expect(formatVehicleNumber('  e riksha  -  7808 ')).toBe('E RIKSHA - 7808');
    expect(formatVehicleNumber('cg07ly4441')).toBe('CG-07-LY-4441');
  });
});

describe("4. Arvind Sir's diesel parties (Karan, voice notes 11:21 and 11:26)", () => {
  const people = ['Karan', 'Yogesh Sir', 'Arvind Sir', 'Vijay Sir'];
  const pump = { name: 'BAGGA PETROL PUMP', assigned_owner: 'Diesel And Petrol', category: 'Diesel & Petrol', categories: ['Diesel & Petrol'] };
  const yogeshDiesel = { name: 'YOGESH FUELS', assigned_owner: 'Yogesh', category: 'Diesel & Petrol' };
  const cement = { name: 'CEMENT HOUSE', assigned_owner: 'Mix', category: 'Cement' };

  it('a party filed under a department goes to the person who heads its material', () => {
    const arvind = { heads: ['Diesel'], people };
    expect(isPartyOf(pump, 'Arvind Sir')).toBe(false);
    expect(isPartyOf(pump, 'Arvind Sir', arvind)).toBe(true);
    expect(isPartyOf(yogeshDiesel, 'Arvind Sir', arvind)).toBe(false);
    expect(isPartyOf(cement, 'Arvind Sir', arvind)).toBe(false);
    expect(partiesOf([cement, yogeshDiesel, pump], 'Arvind Sir', arvind).map((v) => v.name)).toEqual(['BAGGA PETROL PUMP']);
  });

  it("finds the creditors list's diesel parties for Arvind Sir", () => {
    const vendors = dbStore.getVendors();
    const diesel = partiesOf(vendors, 'Arvind Sir', { heads: ['Diesel'], people: dbStore.getUsers().map((u) => u.name) });
    expect(diesel.length).toBeGreaterThan(0);
    expect(diesel.some((v) => v.name === 'BAGGA PETROL PUMP')).toBe(true);
  });
});

describe('5. GSTIN optional when adding a party (Karan, voice note 11:26)', () => {
  it('the party form no longer requires it', () => {
    const form = src('src/components/po/AddPartyModal.tsx');
    expect(form).toContain('GSTIN Number (optional)');
    expect(form).not.toContain('if (!name || !newVendorGstin.trim()) return;');
  });
});

describe("6. The PO's own date (Karan, video 11:03)", () => {
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonth = addDaysToDateKey(monthStart, -1);

  it('any day of this month for whoever makes the PO; earlier for the Director with past dates on', () => {
    expect(poDateWindow(false, undefined, '2026-12-21')).toEqual({ min: '2026-12-01', max: '2026-12-21' });
    expect(poDateWindow(false, { date: '2026-12-05', label: 'requirement date' }, '2026-12-21').min).toBe('2026-12-05');
    expect(poDateWindow(true, undefined, '2026-12-21').min).toBeUndefined();
    expect(poDateProblem('2026-12-02', { backDating: false, today: '2026-12-21' })).toBeNull();
    expect(poDateProblem('2026-11-30', { backDating: false, today: '2026-12-21' })).toMatch(/only in the current month/);
    expect(poDateProblem('2026-11-30', { backDating: true, today: '2026-12-21' })).toBeNull();
    expect(poDateProblem('2026-12-22', { backDating: true, today: '2026-12-21' })).toMatch(/after today/);
    expect(poDateProblem('2026-12-03', { backDating: false, before: { date: '2026-12-05', label: 'requirement date' }, today: '2026-12-21' })).toMatch(
      /before the requirement date/
    );
  });

  it('is bounded by the requirement date, not the later recorded approval', () => {
    expect(stepBeforePODate({ requirement_date: '2026-12-05', created_at: '2026-12-18T05:00:00Z' })).toEqual({ date: '2026-12-05', label: 'requirement date' });
  });

  it('a Purchase Head dates a PO earlier this month, after its requirement, though approved today', () => {
    const site = dbStore.getSites()[0];
    const vendor = dbStore.getVendors()[0];
    const req = dbStore.createRequirement({
      site_id: site.id,
      site_name: site.name,
      item_category: 'Cement',
      input_mode: 'photo',
      item_details: { item_name: 'OPC 53 Cement', quantity: 10, unit: 'Bags' },
      priority: 'normal',
      requirement_date: monthStart,
      required_by_date: addDaysToDateKey(monthStart, 7),
      requested_by_id: KARAN.id,
      requested_by_name: KARAN.name,
      requested_by_phone: '9999999999',
      status: 'Submitted',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'OK', KARAN.name, 'director', undefined, KARAN.id);
    const raise = (po_date: string) =>
      dbStore.createPO(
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
          terms_and_conditions: '',
          status: 'Issued',
          challan_required: false,
          created_by_id: YOGESH.id,
          created_by_name: YOGESH.name,
          po_date,
        },
        YOGESH.name,
        YOGESH.role
      );
    expect(() => raise(lastMonth)).toThrow(/only in the current month/);
    expect(raise(monthStart).po_date).toBe(monthStart);
  });

  it('the server takes a PO dated in this month from the purchase team, not from a site engineer', () => {
    const NOW = new Date('2026-12-21T12:00:00+05:30');
    const purchaser = { id: 'u-alok', name: 'Alok', role: 'purchaser' } as PublicUser;
    const engineer = { id: 'e', name: 'E', role: 'site_engineer', site_ids: [] } as unknown as PublicUser;
    const po = (po_date: string) => ({ collection: 'siteprocure_pos', record: { id: 'PO-1', po_date } });
    expect(stepDateWrite(purchaser, po('2026-12-02'), undefined, NOW)).toBeNull();
    expect(stepDateWrite(purchaser, po('2026-11-30'), undefined, NOW)).toEqual({ ok: false, reason: 'Only the Director dates a step before today.' });
    expect(stepDateWrite(engineer, po('2026-12-02'), undefined, NOW)).toEqual({ ok: false, reason: 'Only the Director dates a step before today.' });
    // Other steps keep the old rule
    expect(stepDateWrite(purchaser, { collection: 'siteprocure_grns', record: { id: 'G', received_date: '2026-12-02' } }, undefined, NOW)).toEqual({
      ok: false,
      reason: 'Only the Director dates a step before today.',
    });
  });

  it('the PO form shows the date box to everyone who makes a PO', () => {
    const form = src('src/components/po/POCreateForm.tsx');
    expect(form).toContain('id="po-date"');
    expect(form).not.toContain('poDate.show');
  });
});

describe('7. Unit and GST picked from the keyboard (Karan, video 11:10)', () => {
  it('opens a list box reached with Enter, where the browser can', () => {
    const shown: string[] = [];
    const select = { tagName: 'SELECT', showPicker() { shown.push('open'); } } as unknown as HTMLElement;
    expect(openPicker(select)).toBe(true);
    expect(shown).toEqual(['open']);
    expect(openPicker({ tagName: 'INPUT' } as unknown as HTMLElement)).toBe(false);
    const refusing = { tagName: 'SELECT', showPicker() { throw new Error('NotAllowedError'); } } as unknown as HTMLElement;
    expect(openPicker(refusing)).toBe(false);
  });

  it('lists "+ Add unit" last, so Down from an empty Unit lands on a unit', () => {
    const editor = src('src/components/po/POLinesEditor.tsx');
    expect(editor.lastIndexOf('+ Add unit')).toBeGreaterThan(editor.indexOf('{unitChoices.map((unit) => ('));
  });
});

describe("Arvind Sir is named as the owner of the diesel parties (Karan, 24 Dec)", () => {
  it('in every list read from the store, while the saved record keeps the register wording', () => {
    const vendors = dbStore.getVendors();
    expect(vendors.filter((v) => v.assigned_owner === 'Arvind Sir').length).toBeGreaterThan(30);
    expect(vendors.some((v) => /diesel/i.test(v.assigned_owner ?? ''))).toBe(false);
    expect(dbStore.getVendorsForCategory('Diesel & Petrol').some((v) => v.assigned_owner === 'Arvind Sir')).toBe(true);
    expect(dbStore.getVendors()).toBe(vendors);
    expect(withOwnerPersons([{ assigned_owner: 'DIESEL & PETROL' }, { assigned_owner: 'Yogesh' }])).toEqual([{ assigned_owner: 'Arvind Sir' }, { assigned_owner: 'Yogesh' }]);
  });

  it('and still offers them to another person whose heads include diesel', () => {
    const pump = { name: 'BAGGA PETROL PUMP', assigned_owner: 'Arvind Sir', category: 'Diesel & Petrol' };
    const people = ['Yogesh Sir', 'Arvind Sir'];
    expect(isPartyOf(pump, 'Arvind Sir', { heads: ['Diesel'], people })).toBe(true);
    expect(isPartyOf(pump, 'Yogesh Sir', { heads: ['Steel', 'Diesel'], people })).toBe(true);
    expect(isPartyOf(pump, 'Yogesh Sir', { heads: ['Steel'], people })).toBe(false);
  });
});
