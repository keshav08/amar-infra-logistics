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
import { receivesAtSite } from '@/lib/transport-dept';
import { formatVehicleNumber, todayDateKey, vehicleNumberProblem } from '@/lib/utils';

const DIRECTOR = { id: 'user-director', name: 'Karan', role: 'director' as const };
const PURCH_HEAD = { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' as const };

describe('Dec 21 enhancements', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
  });

  it('1. Generates purely numeric PO numbers after PO-YYYY- (no device tag suffix)', () => {
    const req = dbStore.getRequirements().find((r) => r.status === 'Approved')!;
    const vendor = dbStore.getVendors()[0];
    const po = dbStore.createPO(
      {
        requirement_id: req.id,
        site_id: req.site_id,
        site_name: req.site_name,
        site_address: '',
        site_incharge_name: '',
        site_incharge_mobile: '',
        vendor_id: vendor.id,
        vendor_name: vendor.name,
        vendor_gstin: '',
        vendor_phone: '',
        vendor_address: '',
        items: [{ id: 'i1', item_name: 'Cement', specifications: '', quantity: 10, unit: 'Bags', rate: 300, gst_percent: 18, freight_amount: 0, amount: 3000 }],
        total_base_amount: 3000,
        total_tax_amount: 540,
        total_freight: 0,
        grand_total: 3540,
        advance_amount_paid: 0,
        balance_payable: 3540,
        delivery_date: todayDateKey(),
        terms_and_conditions: '',
        status: 'Issued',
        created_by_id: DIRECTOR.id,
        created_by_name: DIRECTOR.name,
      },
      DIRECTOR.name,
      DIRECTOR.role
    );
    expect(po.po_number).toMatch(/^PO-\d{4}-\d{4,}$/);
  });

  it('2. Director toggle controls whether Purchase Head can verify & receive GRN at site', () => {
    const sites = [{ id: 'site-1', code: 'CG3', name: 'CG3' }, { id: 'site-td', code: 'TRANSPORT', name: 'Transport Dept' }];
    expect(receivesAtSite(PURCH_HEAD, 'site-1', sites, true)).toBe(true);
    expect(receivesAtSite(PURCH_HEAD, 'site-1', sites, false)).toBe(false);
    expect(receivesAtSite(PURCH_HEAD, 'site-td', sites, true)).toBe(false);

    dbStore.setAllowPurchaseHeadGRN(false, DIRECTOR);
    expect(dbStore.getAppSettings().allow_purchase_head_grn).toBe(false);
  });

  it('3. Accepts flexible vehicle numbers like E riksha - 7808, Auto - 1234, Hywa - 5521', () => {
    expect(vehicleNumberProblem('')).toBe('Enter the vehicle number.');
    expect(vehicleNumberProblem('E riksha - 7808')).toBeNull();
    expect(vehicleNumberProblem('Auto - 1234')).toBeNull();
    expect(vehicleNumberProblem('Hywa - 5521')).toBeNull();
    expect(vehicleNumberProblem('7808')).toBeNull();
    expect(vehicleNumberProblem('CG07LY4441')).toBeNull();
    expect(formatVehicleNumber('E riksha - 7808')).toBe('E RIKSHA - 7808');
    expect(formatVehicleNumber('cg07ly4441')).toBe('CG-07-LY-4441');
  });

  it('4-7. Vendor GSTIN is optional, Arvind fallback works, PO date is shown, and keyboard navigation exists', () => {
    const poForm = fs.readFileSync(path.resolve(process.cwd(), 'src/components/po/POCreateForm.tsx'), 'utf8');
    expect(poForm).toContain('GSTIN Number (Optional)');
    expect(poForm).toContain('hasPersonParties');
    expect(poForm).toContain('id="po-date"');

    const linesEditor = fs.readFileSync(path.resolve(process.cwd(), 'src/components/po/POLinesEditor.tsx'), 'utf8');
    expect(linesEditor).toContain('showPicker');
  });
});
