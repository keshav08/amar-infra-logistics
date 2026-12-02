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

import {
  formatINR,
  validateIndianVehicleNumber,
  validateIndianGSTIN,
  validateIndianEWayBill,
  calculateRateVariance,
} from '@/lib/utils';
import { translations } from '@/lib/i18n';
import { dbStore } from '@/lib/db-store';
import { DEMO_USERS } from '@/lib/seed-data';
import { ROLE_VISIBLE_TABS } from '@/components/layout/BottomNav';
import {
  resolveTabForRole,
  getDefaultTabForRole,
  buildTabUrl,
} from '@/lib/tab-navigation';
import { shouldDeliverNotification } from '@/lib/notification-routing';
import { offlineSyncManager } from '@/lib/offline-sync';
import {
  generatePOPDF,
  generateSanctionCertificatePDF,
  generateChallanGRNPDF,
  generatePaymentAdvicePDF,
  generateDebitNotePDF,
} from '@/lib/pdf-generator';
import {
  signSessionToken,
  verifySessionToken,
  signOtpChallenge,
  verifyOtpChallenge,
  authorizeSyncMutation,
} from '@/lib/server-auth';

describe('Amar Infra SiteProcure — Core Logic & Workflows', () => {
  beforeEach(() => {
    memoryStorage.clear();
    dbStore.resetToDefaults();
    offlineSyncManager.clearQueue();
  });

  it('validates Indian vehicle numbers, GSTINs, INR formatting, and rate variance', () => {
    expect(validateIndianVehicleNumber('CG-04-JB-8821')).toBe(true);
    expect(validateIndianVehicleNumber('OD15B9988')).toBe(true);
    expect(validateIndianVehicleNumber('INVALID')).toBe(false);

    expect(validateIndianGSTIN('22AAACI9988D1ZP')).toBe(true);
    expect(validateIndianGSTIN('22AAACI9988')).toBe(false);

    expect(formatINR(1250000)).toBe('₹12,50,000');
    expect(formatINR(15000000, true)).toBe('₹1.50 Cr');

    const safeRate = calculateRateVariance(52000, 50000, 10);
    expect(safeRate).toEqual({ variancePct: 4, isHighVariance: false });

    const spikeRate = calculateRateVariance(60000, 50000, 10);
    expect(spikeRate).toEqual({ variancePct: 20, isHighVariance: true });
  });

  it('executes complete Req -> Approval -> PO -> Multi-Challan -> Invoice -> Checklist lifecycle', () => {
    const sites = dbStore.getSites();
    const vendors = dbStore.getVendors();
    expect(sites.length).toBeGreaterThan(0);
    expect(vendors.length).toBeGreaterThan(0);

    // 1. Raise Site Requirement
    const req = dbStore.createRequirement({
      site_id: sites[0].id,
      site_name: sites[0].name,
      item_category: 'Steel',
      input_mode: 'typed',
      item_details: { item_name: 'TMT Steel Bar 12mm', quantity: 50, unit: 'MT' },
      priority: 'urgent',
      required_by_date: '2026-12-01',
      requested_by_id: 'user-se-1',
      requested_by_name: 'Raju Goyal',
      requested_by_phone: '7974261631',
      status: 'Submitted',
    });
    expect(req.status).toBe('Submitted');

    // 2. Purchase Head approves the requirement before PO can be issued
    dbStore.updateRequirementStatus(req.id, 'Approved', 'Approved by Purchase Head', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });
    expect(dbStore.getRequirementById(req.id)?.status).toBe('Approved');

    // 3. Issue PO for 50 MT
    const po = dbStore.createPO({
      requirement_id: req.id,
      site_id: sites[0].id,
      site_name: sites[0].name,
      site_address: sites[0].address,
      site_incharge_name: sites[0].incharge_name,
      site_incharge_mobile: sites[0].incharge_phone,
      vendor_id: vendors[0].id,
      vendor_name: vendors[0].name,
      vendor_gstin: vendors[0].gstin,
      vendor_phone: vendors[0].phone,
      vendor_address: vendors[0].address,
      items: [
        {
          id: 'line-1',
          item_name: 'TMT Steel Bar 12mm',
          specifications: 'Fe550D IS:1786',
          quantity: 50,
          unit: 'MT',
          rate: 58000,
          gst_percent: 18,
          amount: 50 * 58000 * 1.18,
          freight_amount: 0,
        },
      ],
      total_base_amount: 2900000,
      total_tax_amount: 522000,
      total_freight: 0,
      grand_total: 3422000,
      advance_amount_paid: 0,
      balance_payable: 3422000,
      delivery_date: '2026-12-05',
      terms_and_conditions: '30 days net',
      status: 'Issued',
      created_by_id: 'user-pur-1',
      created_by_name: 'Yogesh Sir',
    });
    expect(po.status).toBe('Issued');

    // 4. Lot #1 Partial Challan (20 MT out of 50 MT -> 30 MT pending)
    const lot1 = dbStore.addChallan(
      {
        challan_number: 'CHAL/TEST/1',
        po_id: po.id,
        po_number: po.po_number,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        site_from_id: 'vendor-yard',
        site_from_name: 'Vendor Mill',
        site_to_id: po.site_id,
        site_to_name: po.site_name,
        date: '2026-11-26',
        vehicle_number: 'CG-04-JB-8821',
        eway_bill_number: '421009881234',
        actual_qty: 20,
        lines: [
          {
            id: 'cl-1',
            challan_id: '',
            po_line_id: 'line-1',
            item_name: 'TMT Steel Bar 12mm',
            qty_received_shop: 20,
            qty_required_po: 50,
            qty_sent_site: 20,
            outstanding_qty: 30,
            stock_qty: 0,
          },
        ],
        attachments: {},
        created_by_id: 'user-se-1',
        created_by_name: 'Raju Goyal',
      },
      'Raju Goyal',
      'site_engineer'
    );
    expect(lot1.eway_bill_number).toBe('421009881234');
    expect(lot1.status).toBe('Dispatched');
    // Dispatch alone does not make the PO received: the Site Engineer has to receive the lot at site
    expect(dbStore.getPOById(po.id)?.status).toBe('Issued');
    dbStore.receiveChallan(lot1.id, {
      lines: [{ line_id: 'cl-1', qty_received: 20 }],
      attachments: { site_slip: 'data:image/jpeg;base64,AAA', bill: 'data:image/jpeg;base64,AAA', vehicle_photo_front: 'data:image/jpeg;base64,AAA' },
      receivedById: 'user-se-1',
      receivedByName: 'Raju Goyal',
    });
    expect(dbStore.getPOById(po.id)?.status).toBe('Partially Received');

    // 5. Lot #2 Final Challan (30 MT -> 0 MT pending, PO Received)
    const lot2 = dbStore.addChallan(
      {
        challan_number: 'CHAL/TEST/2',
        po_id: po.id,
        po_number: po.po_number,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        site_from_id: 'vendor-yard',
        site_from_name: 'Vendor Mill',
        site_to_id: po.site_id,
        site_to_name: po.site_name,
        date: '2026-11-27',
        vehicle_number: 'CG-04-JB-8822',
        actual_qty: 30,
        lines: [
          {
            id: 'cl-2',
            challan_id: '',
            po_line_id: 'line-1',
            item_name: 'TMT Steel Bar 12mm',
            qty_received_shop: 30,
            qty_required_po: 50,
            qty_sent_site: 30,
            outstanding_qty: 0,
            stock_qty: 0,
          },
        ],
        attachments: {},
        created_by_id: 'user-se-1',
        created_by_name: 'Raju Goyal',
      },
      'Raju Goyal',
      'site_engineer'
    );
    dbStore.receiveChallan(lot2.id, {
      lines: [{ line_id: 'cl-2', qty_received: 30 }],
      attachments: { site_slip: 'data:image/jpeg;base64,AAA', bill: 'data:image/jpeg;base64,AAA', vehicle_photo_front: 'data:image/jpeg;base64,AAA' },
      receivedById: 'user-se-1',
      receivedByName: 'Raju Goyal',
    });
    expect(dbStore.getPOById(po.id)?.status).toBe('Received');

    // 6. Invoice Upload & 5-Point Checklist Verification
    dbStore.addInvoice(
      {
        invoice_number: 'INV/TEST/2026/01',
        po_id: po.id,
        po_number: po.po_number,
        challan_id: lot1.id,
        site_id: po.site_id,
        site_name: po.site_name,
        vendor_id: po.vendor_id,
        vendor_name: po.vendor_name,
        date: '2026-11-28',
        amount: po.grand_total,
        status: 'Payment Ready',
        files: [],
        uploaded_by_id: 'user-acc-1',
        uploaded_by_name: 'Accounts Desk',
      },
      'Accounts Desk',
      'purchaser'
    );

    const checklist = dbStore.getFinalChecklistStatus(po.id);
    expect(checklist.is_all_passed).toBe(true);
    expect(checklist.has_challan).toBe(true);
    expect(checklist.has_invoice).toBe(true);

    // 7. PDF Generators produce valid non-empty PDF documents
    expect(generatePOPDF(po).getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(generateSanctionCertificatePDF(req).getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(generateChallanGRNPDF(lot1, po).getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(
      generatePaymentAdvicePDF({ id: 'PAY-1', po_number: po.po_number, amount_paid: 100000, vendor_name: po.vendor_name }, po).getNumberOfPages()
    ).toBeGreaterThanOrEqual(1);
    expect(
      generateDebitNotePDF({ debit_note_number: 'DN-1', vendor_name: po.vendor_name, po_number: po.po_number, site_name: po.site_name, reason: 'damaged', debit_note_amount: 5000 }).getNumberOfPages()
    ).toBeGreaterThanOrEqual(1);
  });

  it('queues and replays offline submissions cleanly', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    offlineSyncManager.enqueue('CREATE_REQUIREMENT', { id: 'REQ-OFF-1' });
    offlineSyncManager.enqueue('CREATE_CHALLAN', { challan_number: 'CHAL-OFF-1' });
    expect(offlineSyncManager.getQueue()).toHaveLength(2);

    vi.stubGlobal('navigator', { onLine: true });
    const seen: string[] = [];
    const result = await offlineSyncManager.replayQueue(async (action) => {
      seen.push(action.action_type);
      return true;
    });

    expect(result).toEqual({ processed: 2, remaining: 0 });
    expect(seen).toEqual(['CREATE_REQUIREMENT', 'CREATE_CHALLAN']);
    expect(offlineSyncManager.getQueue()).toHaveLength(0);
    vi.stubGlobal('navigator', { onLine: false });
  });

  it('signs and verifies HMAC session tokens and rejects tampered cookies', () => {
    const token = signSessionToken({
      userId: 'user-dir-1',
      role: 'director',
      name: 'Amar Agarwal',
      issuedAt: Date.now(),
    });
    const verified = verifySessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.userId).toBe('user-dir-1');
    expect(verified?.role).toBe('director');

    const [payload, sig] = token.split('.');
    const tamperedSig = `${payload}.${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
    expect(verifySessionToken(tamperedSig)).toBeNull();
    expect(verifySessionToken('invalid-token')).toBeNull();
    expect(verifySessionToken(undefined)).toBeNull();
  });

  it('blocks payment release after >10% PO revision until Director re-approves', () => {
    const sites = dbStore.getSites();
    const vendors = dbStore.getVendors();

    const req = dbStore.createRequirement({
      site_id: sites[0].id,
      site_name: sites[0].name,
      item_category: 'Cement',
      input_mode: 'typed',
      item_details: { item_name: 'OPC 53 Grade Cement', quantity: 200, unit: 'Bags' },
      priority: 'normal',
      required_by_date: '2026-12-05',
      requested_by_id: 'user-se-1',
      requested_by_name: 'Raju Goyal',
      requested_by_phone: '7974261631',
      status: 'Submitted',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'Approved by Purchase Head', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });

    const po = dbStore.createPO({
      requirement_id: req.id,
      site_id: sites[0].id,
      site_name: sites[0].name,
      site_address: sites[0].address,
      site_incharge_name: sites[0].incharge_name,
      site_incharge_mobile: sites[0].incharge_phone,
      vendor_id: vendors[0].id,
      vendor_name: vendors[0].name,
      vendor_gstin: vendors[0].gstin,
      vendor_phone: vendors[0].phone,
      vendor_address: vendors[0].address,
      items: [
        {
          id: 'item-1',
          item_name: 'OPC 53 Grade Cement',
          specifications: 'IS:12269 Grade 53',
          unit: 'Bags',
          quantity: 200,
          rate: 400,
          gst_percent: 18,
          amount: 94400,
          freight_amount: 0,
        },
      ],
      total_base_amount: 80000,
      total_tax_amount: 14400,
      total_freight: 0,
      grand_total: 94400,
      advance_amount_paid: 0,
      balance_payable: 94400,
      delivery_date: '2026-12-01',
      terms_and_conditions: '30 days net',
      status: 'Issued',
      created_by_id: 'user-pur-1',
      created_by_name: 'Purchaser',
    });

    dbStore.createGRN({
      po_id: po.id,
      po_number: po.po_number,
      site_id: po.site_id,
      site_name: po.site_name,
      item_name: 'OPC 53 Grade Cement',
      unit: 'Bags',
      lot_number: 1,
      qty_ordered: 200,
      qty_received: 200,
      cumulative_received_so_far: 200,
      balance_remaining: 0,
      discrepancy_flag: 'exact',
      vehicle_number: 'CG-04-AB-1234',
      received_by_id: 'user-se-1',
      received_by_name: 'Raju Goyal',
      attachments: {},
      attachment_timestamps: {},
      remarks: 'Full bags received',
    });

    const pay = dbStore.getPayments().find((p) => p.po_id === po.id);
    expect(pay).toBeDefined();

    // Revise PO > 10% upward -> blocks payment until Director re-approves
    dbStore.editPO(
      po.id,
      { grand_total: Math.round(po.grand_total * 1.25) },
      'Supplier freight & cement surge',
      'user-pur-1',
      'Purchaser',
      'purchaser'
    );
    expect(dbStore.getPOById(po.id)?.requires_director_reapproval).toBe(true);

    expect(() =>
      dbStore.markPaymentPaid(
        pay!.id,
        pay!.net_payable,
        'NEFT/RTGS',
        'UTR-REV-BLOCK',
        'https://mock/utr.jpg',
        false,
        'Accounts'
      )
    ).toThrow(/re-approval/i);

    // Director 1-click re-approval clears the block
    const reapproved = dbStore.reapproveRevisedPO(po.id, 'Amar Agarwal', 'Approved revision');
    expect(reapproved?.requires_director_reapproval).toBe(false);

    const paid = dbStore.markPaymentPaid(
      pay!.id,
      pay!.net_payable,
      'NEFT/RTGS',
      'UTR-REV-PASS',
      'https://mock/utr.jpg',
      false,
      'Accounts'
    );
    expect(paid?.status).toBe('Paid');
  });

  it('enforces RBAC role/site matrix, OTP challenge signing, TDS/retention & diesel offline sync', async () => {
    // 1. Live OTP challenge verification
    const otpCookie = signOtpChallenge('+91 98261 00001', '492817');
    expect(verifyOtpChallenge(otpCookie, '9826100001', '492817')).toBe(true);
    expect(verifyOtpChallenge(otpCookie, '9826100001', '000000')).toBe(false);
    expect(verifyOtpChallenge(otpCookie, '9999999999', '492817')).toBe(false);

    // 2. Role & site-scope RBAC matrix
    const seAuth = authorizeSyncMutation(
      { userId: 'u-se', role: 'site_engineer', name: 'Raju', siteId: 'site-1', issuedAt: Date.now() },
      [{ collection: 'siteprocure_payments', record: { id: 'pay-1', site_id: 'site-1' } }]
    );
    expect(seAuth.allowed).toBe(false);
    if (!seAuth.allowed) expect(seAuth.status).toBe(403);

    const seCrossSite = authorizeSyncMutation(
      { userId: 'u-se', role: 'site_engineer', name: 'Raju', siteId: 'site-1', issuedAt: Date.now() },
      [{ collection: 'siteprocure_requirements', record: { id: 'req-x', site_id: 'site-2' } }]
    );
    expect(seCrossSite.allowed).toBe(false);

    const purSettle = authorizeSyncMutation(
      { userId: 'u-pur', role: 'purchaser', name: 'Yogesh', issuedAt: Date.now() },
      [{ collection: 'siteprocure_payments', record: { id: 'pay-1', status: 'Paid' } }]
    );
    expect(purSettle.allowed).toBe(false);

    const dirAllowed = authorizeSyncMutation(
      { userId: 'u-dir', role: 'director', name: 'Amar', issuedAt: Date.now() },
      [{ collection: 'siteprocure_payments', record: { id: 'pay-1', status: 'Paid' } }]
    );
    expect(dirAllowed.allowed).toBe(true);

    // 3. TDS 194C & DLP Retention deduction accounting
    const existingPay = dbStore.getPayments().find((p) => p.status !== 'Paid');
    expect(existingPay).toBeDefined();
    const netTransfer = 50000;
    const settled = dbStore.markPaymentPaid(
      existingPay!.id,
      netTransfer,
      'NEFT/RTGS',
      'UTR-TDS-99',
      'https://mock/utr.jpg',
      true,
      'Accounts',
      'TDS 2% + Retention 5000',
      { tdsRate: 2, retentionAmount: 5000 }
    );
    expect(settled?.tds_rate).toBe(2);
    expect(settled?.tds_amount).toBe(1000);
    expect(settled?.retention_amount).toBe(5000);
    expect(settled?.status).toBe('Partially Paid');

    // 4. Offline Diesel log queueing & replay
    vi.stubGlobal('navigator', { onLine: false });
    const dsl = dbStore.addDieselLog({
      site_id: dbStore.getSites()[0].id,
      site_name: dbStore.getSites()[0].name,
      vehicle_or_machine_id: 'EXC-99',
      vehicle_name: 'Volvo EC210',
      vehicle_type: 'Excavator',
      hours_run_or_km: 10,
      litres_filled: 150,
      date: '2026-11-25',
      driver_operator: 'Ramesh',
      slip_no: 'DSL-TEST-99',
      kmpl_or_lph: 15,
      fuel_type: 'Diesel',
    });
    offlineSyncManager.enqueue('CREATE_DIESEL_LOG', dsl);
    vi.stubGlobal('navigator', { onLine: true });
    const replay = await offlineSyncManager.replayQueue(async () => true);
    expect(replay).toEqual({ processed: 1, remaining: 0 });
    vi.stubGlobal('navigator', { onLine: false });
  });

  it('validates 12-digit GST e-Way bills and guarantees 1:1 EN/HI translation key parity', () => {
    expect(validateIndianEWayBill('421009881234')).toBe(true);
    expect(validateIndianEWayBill('4210 0988 1234')).toBe(true);
    expect(validateIndianEWayBill('12345')).toBe(false);
    expect(validateIndianEWayBill('42100988ABCD')).toBe(false);

    const enKeys = Object.keys(translations.en).sort();
    const hiKeys = Object.keys(translations.hi).sort();
    expect(hiKeys).toEqual(enKeys);
  });

  it('requires Purchase Head approval on Site Engineer requirements before Purchaser can create a PO', () => {
    const sites = dbStore.getSites();
    const vendors = dbStore.getVendors();

    const req = dbStore.createRequirement(
      {
        site_id: sites[0].id,
        site_name: sites[0].name,
        item_category: 'Cement',
        input_mode: 'typed',
        item_details: { item_name: 'OPC 53 Cement Lot 1', quantity: 100, unit: 'Bags' },
        priority: 'normal',
        required_by_date: '2026-12-10',
        requested_by_id: 'user-ramesh',
        requested_by_name: 'Ramesh Mohanty',
        requested_by_phone: '9826100001',
        status: 'Submitted',
      },
      'site_engineer'
    );
    expect(req.status).toBe('Submitted');

    // Site Engineer and Purchaser cannot approve requirements
    expect(() =>
      dbStore.updateRequirementStatus(req.id, 'Approved', 'Self approve', 'Ramesh Mohanty', 'site_engineer')
    ).toThrow(/Purchase Head or Director/);
    expect(() =>
      dbStore.updateRequirementStatus(req.id, 'Approved', 'Purchaser approve', 'Alok Khandelwal', 'purchaser')
    ).toThrow(/Purchase Head or Director/);

    // Purchaser cannot create a PO while requirement is still Submitted
    const basePoInput = {
      requirement_id: req.id,
      site_id: sites[0].id,
      site_name: sites[0].name,
      site_address: sites[0].address,
      site_incharge_name: sites[0].incharge_name,
      site_incharge_mobile: sites[0].incharge_phone,
      vendor_id: vendors[0].id,
      vendor_name: vendors[0].name,
      vendor_gstin: vendors[0].gstin,
      vendor_phone: vendors[0].phone,
      vendor_address: vendors[0].address,
      items: [
        {
          id: 'line-1',
          item_name: 'OPC 53 Cement Lot 1',
          specifications: 'IS:12269',
          quantity: 100,
          unit: 'Bags',
          rate: 380,
          gst_percent: 28,
          amount: 38000,
          freight_amount: 0,
        },
      ],
      total_base_amount: 38000,
      total_tax_amount: 10640,
      total_freight: 0,
      grand_total: 48640,
      advance_amount_paid: 0,
      balance_payable: 48640,
      delivery_date: '2026-12-15',
      terms_and_conditions: 'Net 30',
      status: 'Issued' as const,
      created_by_id: 'user-purchaser',
      created_by_name: 'Alok Khandelwal',
    };
    expect(() => dbStore.createPO(basePoInput, 'Alok Khandelwal', 'purchaser')).toThrow(
      /must be approved by the Purchase Head first/
    );

    // Purchase Head approves the requirement
    const approved = dbStore.updateRequirementStatus(
      req.id,
      'Approved',
      'Cleared for procurement',
      'Yogesh Sir',
      'purchase_head',
      { id: 'user-karan', name: 'Karan' }
    );
    expect(approved?.status).toBe('Approved');

    // Now Purchase Associate can create the PO directly as Issued
    const po = dbStore.createPO(basePoInput, 'Alok Khandelwal', 'purchaser');
    expect(po.requirement_id).toBe(req.id);
    expect(po.status).toBe('Issued');
  });

  it('enforces the live Admin profile, ROLE_VISIBLE_TABS, and sync authorization', () => {
    expect(DEMO_USERS).toHaveLength(4);
    expect(DEMO_USERS[0]).toMatchObject({
      name: 'Karan',
      phone: '9876543210',
      role: 'director',
      pin: '1234',
      account_status: 'Approved',
    });
    expect(DEMO_USERS.map((u) => u.role)).toEqual([
      'director',
      'site_engineer',
      'purchase_head',
      'purchaser',
    ]);

    expect(ROLE_VISIBLE_TABS.director).toEqual([
      'dashboard',
      'requirements',
      'pos',
      'challan',
      'grn',
      'invoice',
      'payments',
      'users',
    ]);
    expect(ROLE_VISIBLE_TABS.site_engineer).toEqual([
      'requirements',
      'pos',
      'grn',
    ]);
    expect(ROLE_VISIBLE_TABS.purchase_head).toEqual([
      'requirements',
      'pos',
      'challan',
      'grn',
      'invoice',
      'payments',
      'users',
    ]);
    expect(ROLE_VISIBLE_TABS.site_engineer).not.toContain('users');
    expect(ROLE_VISIBLE_TABS.purchaser).not.toContain('users');
    expect(ROLE_VISIBLE_TABS.site_engineer).not.toContain('dashboard');
    expect(ROLE_VISIBLE_TABS.purchase_head).not.toContain('dashboard');
    expect(ROLE_VISIBLE_TABS.purchaser).not.toContain('dashboard');
    expect(ROLE_VISIBLE_TABS.purchaser).toEqual([
      'requirements',
      'pos',
      'challan',
      'grn',
      'invoice',
      'payments',
    ]);

    const phSiteBlocked = authorizeSyncMutation(
      { userId: 'user-yogesh', role: 'purchase_head', name: 'Yogesh Sir', issuedAt: Date.now() },
      [{ collection: 'siteprocure_sites', record: { id: 'site-1' } }]
    );
    expect(phSiteBlocked.allowed).toBe(false);

    const phPoAllowed = authorizeSyncMutation(
      { userId: 'user-yogesh', role: 'purchase_head', name: 'Yogesh Sir', issuedAt: Date.now() },
      [{ collection: 'siteprocure_pos', record: { id: 'PO-1', status: 'Issued' } }]
    );
    expect(phPoAllowed.allowed).toBe(true);
  });

  it('handles PO challan_required=true vs challan_required=false in 5-gate checklist', () => {
    const sites = dbStore.getSites();
    const vendors = dbStore.getVendors();
    const req = dbStore.createRequirement({
      site_id: sites[0].id,
      site_name: sites[0].name,
      item_category: 'Rental Vehicle',
      input_mode: 'typed',
      item_details: { item_name: 'Tipper Hire', quantity: 10, unit: 'Hours' },
      priority: 'normal',
      required_by_date: '2026-12-10',
      requested_by_id: 'user-se-1',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9876543210',
      status: 'Submitted',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'Approved by Purchase Head', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });

    const basePoFields = {
      requirement_id: req.id,
      site_id: sites[0].id,
      site_name: sites[0].name,
      site_address: sites[0].address,
      site_incharge_name: sites[0].incharge_name,
      site_incharge_mobile: sites[0].incharge_phone,
      vendor_id: vendors[0].id,
      vendor_name: vendors[0].name,
      vendor_gstin: vendors[0].gstin,
      vendor_phone: vendors[0].phone,
      vendor_address: vendors[0].address,
      items: [
        {
          id: 'line-1',
          item_name: 'Tipper Hire',
          specifications: '10 Hours',
          quantity: 10,
          unit: 'Hours',
          rate: 2500,
          gst_percent: 18,
          amount: 25000,
          freight_amount: 0,
        },
      ],
      total_base_amount: 25000,
      total_tax_amount: 4500,
      total_freight: 0,
      grand_total: 29500,
      advance_amount_paid: 0,
      balance_payable: 29500,
      delivery_date: '2026-12-12',
      terms_and_conditions: 'Net 15',
      status: 'Issued' as const,
      created_by_id: 'user-purchaser',
      created_by_name: 'Alok Khandelwal',
    };

    // Case A: challan_required = true -> checklist requires a challan
    const poWithChallan = dbStore.createPO({ ...basePoFields, challan_required: true });
    dbStore.addInvoice(
      {
        invoice_number: 'INV-CHAL-REQ-1',
        po_id: poWithChallan.id,
        po_number: poWithChallan.po_number,
        site_id: poWithChallan.site_id,
        site_name: poWithChallan.site_name,
        vendor_id: poWithChallan.vendor_id,
        vendor_name: poWithChallan.vendor_name,
        date: '2026-12-12',
        amount: poWithChallan.grand_total,
        status: 'Payment Ready',
        files: [],
        uploaded_by_id: 'user-purchaser',
        uploaded_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );
    const statusWithChallan = dbStore.getFinalChecklistStatus(poWithChallan.id);
    expect(statusWithChallan.has_invoice).toBe(true);
    expect(statusWithChallan.has_challan).toBe(false);
    expect(statusWithChallan.is_all_passed).toBe(false);

    // Case B: challan_required = false -> checklist skips challan gate and passes with invoice
    const poWithoutChallan = dbStore.createPO({ ...basePoFields, challan_required: false });
    dbStore.addInvoice(
      {
        invoice_number: 'INV-NO-CHAL-1',
        po_id: poWithoutChallan.id,
        po_number: poWithoutChallan.po_number,
        site_id: poWithoutChallan.site_id,
        site_name: poWithoutChallan.site_name,
        vendor_id: poWithoutChallan.vendor_id,
        vendor_name: poWithoutChallan.vendor_name,
        date: '2026-12-12',
        amount: poWithoutChallan.grand_total,
        status: 'Payment Ready',
        files: [],
        uploaded_by_id: 'user-purchaser',
        uploaded_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );
    const statusWithoutChallan = dbStore.getFinalChecklistStatus(poWithoutChallan.id);
    expect(statusWithoutChallan.has_challan).toBe(true);
    expect(statusWithoutChallan.has_invoice).toBe(true);
    expect(statusWithoutChallan.is_all_passed).toBe(true);
  });

  it('records a challan with only from, to, vehicle number, and particular (no PO or photos required)', () => {
    const sites = dbStore.getSites();
    const challan = dbStore.addChallan(
      {
        challan_number: 'CHAL/DIRECT/1',
        po_id: '',
        po_number: 'STANDALONE',
        vendor_id: 'direct',
        vendor_name: 'Central Yard',
        site_from_id: 'shop-vendor',
        site_from_name: 'Central Yard',
        site_to_id: sites[0].id,
        site_to_name: sites[0].name,
        date: '2026-11-28',
        vehicle_number: 'CG-04-JB-8821',
        actual_qty: 1,
        lines: [
          {
            id: 'cl-direct-1',
            challan_id: '',
            po_line_id: 'direct-1',
            item_name: 'TMT Steel 12mm',
            qty_received_shop: 1,
            qty_required_po: 1,
            qty_sent_site: 1,
            outstanding_qty: 0,
            stock_qty: 0,
          },
        ],
        attachments: {},
        created_by_id: 'user-purchaser',
        created_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );

    expect(challan.site_from_name).toBe('Central Yard');
    expect(challan.site_to_id).toBe(sites[0].id);
    expect(challan.vehicle_number).toBe('CG-04-JB-8821');
    expect(challan.lines[0].item_name).toBe('TMT Steel 12mm');
    expect(Object.keys(challan.attachments)).toHaveLength(0);
  });

  it('creates PO as Pending Approval and moves it to Issued once approved by Purchase Head', () => {
    const sites = dbStore.getSites();
    const vendors = dbStore.getVendors();
    const req = dbStore.createRequirement({
      site_id: sites[0].id,
      site_name: sites[0].name,
      item_category: 'Cement',
      input_mode: 'typed',
      item_details: { item_name: 'PPC Cement', quantity: 200, unit: 'Bags' },
      priority: 'normal',
      required_by_date: '2026-12-15',
      requested_by_id: 'user-se-1',
      requested_by_name: 'Ramesh Mohanty',
      requested_by_phone: '9876543210',
      status: 'Submitted',
    });
    dbStore.updateRequirementStatus(req.id, 'Approved', 'Approved by Purchase Head', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });

    const pendingPO = dbStore.createPO(
      {
        requirement_id: req.id,
        site_id: sites[0].id,
        site_name: sites[0].name,
        site_address: sites[0].address,
        site_incharge_name: sites[0].incharge_name,
        site_incharge_mobile: sites[0].incharge_phone,
        vendor_id: vendors[0].id,
        vendor_name: vendors[0].name,
        vendor_gstin: vendors[0].gstin,
        vendor_phone: vendors[0].phone,
        vendor_address: vendors[0].address,
        items: [
          {
            id: 'line-1',
            item_name: 'PPC Cement',
            specifications: 'Standard',
            quantity: 200,
            unit: 'Bags',
            rate: 380,
            gst_percent: 28,
            amount: 76000,
            freight_amount: 0,
          },
        ],
        total_base_amount: 76000,
        total_tax_amount: 21280,
        total_freight: 0,
        grand_total: 97280,
        advance_amount_paid: 0,
        balance_payable: 97280,
        delivery_date: '2026-12-18',
        terms_and_conditions: 'Net 30',
        status: 'Pending Approval',
        challan_required: true,
        created_by_id: 'user-purchaser',
        created_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );

    expect(pendingPO.status).toBe('Pending Approval');
    expect(dbStore.getFinalChecklistStatus(pendingPO.id).has_po).toBe(false);

    const approvedPO = dbStore.approvePO(pendingPO.id, 'Yogesh Sir', 'purchase_head');
    expect(approvedPO?.status).toBe('Issued');
    expect(approvedPO?.approved_by_name).toBe('Yogesh Sir');
    expect(approvedPO?.approved_at).toBeTruthy();
    expect(dbStore.getFinalChecklistStatus(pendingPO.id).has_po).toBe(true);
  });

  it('loads Amar Infra master creditors & categories and filters vendors by item category', () => {
    const vendors = dbStore.getVendors();
    const items = dbStore.getItems();
    expect(vendors.length).toBeGreaterThanOrEqual(330);
    expect(items.length).toBeGreaterThanOrEqual(44);

    const bitumenVendors = dbStore.getVendorsForCategory('Bitumen');
    expect(bitumenVendors.length).toBeGreaterThanOrEqual(5);
    expect(bitumenVendors.some((v) => v.name.includes('BHARAT PETROLEUM'))).toBe(true);
    expect(bitumenVendors.some((v) => v.assigned_owner && v.assigned_owner !== 'General')).toBe(true);

    const cementVendors = dbStore.getVendorsForCategory('Cement');
    expect(cementVendors.some((v) => v.name.includes('ULTRATECH'))).toBe(true);
  });

  it('resolves URL-synced tabs per role and preserves existing query parameters', () => {
    expect(getDefaultTabForRole('director')).toBe('dashboard');
    expect(getDefaultTabForRole('site_engineer')).toBe('requirements');
    expect(getDefaultTabForRole('purchase_head')).toBe('pos');
    expect(getDefaultTabForRole('purchaser')).toBe('pos');

    // Authorized deep link stays on requested tab
    expect(resolveTabForRole('payments', 'purchaser')).toBe('payments');
    expect(resolveTabForRole('grn', 'site_engineer')).toBe('grn');

    // Unauthorized or invalid tab falls back to role default
    expect(resolveTabForRole('dashboard', 'site_engineer')).toBe('requirements');
    expect(resolveTabForRole('dashboard', 'purchase_head')).toBe('pos');
    expect(resolveTabForRole('payments', 'site_engineer')).toBe('requirements');
    expect(resolveTabForRole('nonexistent', 'director')).toBe('dashboard');

    // URL builder preserves existing period params (?from=...&to=...)
    const nextUrl = buildTabUrl(
      'https://amar-infra-ltd.web.app/?from=2026-11-01&to=2026-11-30',
      'pos'
    );
    expect(nextUrl).toBe('/?from=2026-11-01&to=2026-11-30&tab=pos');
  });

  it('validates GRN items received by Site Engineer and records audit trail', () => {
    const grns = dbStore.getGRNs();
    expect(grns.length).toBeGreaterThan(0);
    const target = grns[0];

    const validated = dbStore.validateGRNReceipt(
      target.id,
      'Validated',
      'Ramesh Mohanty',
      'site_engineer',
      'All quantities physically verified at site bay'
    );
    expect(validated?.site_validation_status).toBe('Validated');
    expect(validated?.validated_by_name).toBe('Ramesh Mohanty');
    expect(validated?.validated_at).toBeTruthy();
  });

  it('supports In-House Store PO->GRN->Invoice->Payment and Site REQ->Challan->GRN lifecycles', () => {
    const sites = dbStore.getSites();
    const vendors = dbStore.getVendors();

    // 1. In-House Store Purchase: Spare Parts / Crusher Machinery / Site Maintenance / Shuttering Plates
    // Can create PO directly without a site requirement, with challan_required forced to false
    const inhousePO = dbStore.createPO(
      {
        requirement_id: '',
        site_id: sites[0].id,
        site_name: sites[0].name,
        site_address: sites[0].address,
        site_incharge_name: sites[0].incharge_name,
        site_incharge_mobile: sites[0].incharge_phone,
        vendor_id: vendors[0].id,
        vendor_name: vendors[0].name,
        vendor_gstin: vendors[0].gstin,
        vendor_phone: vendors[0].phone,
        vendor_address: vendors[0].address,
        items: [
          {
            id: 'item-spare-1',
            item_name: 'Crusher Machinery/Plant & Machinery Parts',
            category: 'Crusher Machinery/Plant & Machinery Parts',
            specifications: 'Jaw Plate Set',
            quantity: 4,
            unit: 'Nos',
            rate: 15000,
            gst_percent: 18,
            amount: 60000,
            freight_amount: 0,
          },
        ],
        total_base_amount: 60000,
        total_tax_amount: 10800,
        total_freight: 0,
        grand_total: 70800,
        advance_amount_paid: 0,
        balance_payable: 70800,
        delivery_date: '2026-12-20',
        terms_and_conditions: 'In-House Store Delivery',
        status: 'Issued',
        is_inhouse_store: true,
        created_by_id: 'user-purchaser',
        created_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );
    expect(inhousePO.is_inhouse_store).toBe(true);
    expect(inhousePO.challan_required).toBe(false);

    // 2. Site Requirement for Shuttering Plates / Site Maintenance Items: REQ -> CHALLAN -> GRN (no PO)
    const siteReq = dbStore.createRequirement(
      {
        site_id: sites[0].id,
        site_name: sites[0].name,
        item_category: 'Shuttering Plates',
        input_mode: 'typed',
        item_details: { item_name: 'MS Shuttering Plates 900x600mm', quantity: 50, unit: 'Nos' },
        priority: 'normal',
        required_by_date: '2026-12-22',
        requested_by_id: 'user-se-1',
        requested_by_name: 'Ramesh Mohanty',
        requested_by_phone: '9876543210',
        status: 'Submitted',
      },
      'site_engineer'
    );
    dbStore.updateRequirementStatus(siteReq.id, 'Approved', 'Approved from In-House Store', 'Yogesh Sir', 'purchase_head', { id: 'user-karan', name: 'Karan' });

    const grnsBefore = dbStore.getGRNs().length;
    const challan = dbStore.addChallan(
      {
        challan_number: 'CHAL-INHOUSE-001',
        po_id: '',
        po_number: 'IN-HOUSE-STORE',
        requirement_id: siteReq.id,
        vendor_id: 'inhouse-central-store',
        vendor_name: 'In-House Central Store',
        site_from_id: 'inhouse-central-store',
        site_from_name: 'In-House Central Store',
        site_to_id: sites[0].id,
        site_to_name: sites[0].name,
        date: '2026-12-01',
        vehicle_number: 'CG-04-JB-8821',
        actual_qty: 50,
        lines: [
          {
            id: 'line-inhouse-1',
            challan_id: 'CHAL-INHOUSE-001',
            po_line_id: `req-${siteReq.id}`,
            item_name: 'MS Shuttering Plates 900x600mm',
            qty_required_po: 50,
            qty_received_shop: 50,
            qty_sent_site: 50,
            outstanding_qty: 0,
            stock_qty: 50,
          },
        ],
        attachments: {},
        created_by_id: 'user-purchaser',
        created_by_name: 'Alok Khandelwal',
      },
      'Alok Khandelwal',
      'purchaser'
    );
    expect(challan.requirement_id).toBe(siteReq.id);
    // Dispatch creates no GRN: the Site Engineer receives the in-house delivery at site
    expect(dbStore.getGRNs().length).toBe(grnsBefore);

    dbStore.receiveChallan(challan.id, {
      lines: [{ line_id: 'line-inhouse-1', qty_received: 50 }],
      attachments: { site_slip: 'data:image/jpeg;base64,AAA', bill: 'data:image/jpeg;base64,AAA', vehicle_photo_front: 'data:image/jpeg;base64,AAA' },
      receivedById: 'user-se-1',
      receivedByName: 'Ramesh Mohanty',
    });
    const grnsAfter = dbStore.getGRNs();
    expect(grnsAfter.length).toBe(grnsBefore + 1);
    expect(grnsAfter[0].requirement_id).toBe(siteReq.id);
    expect(grnsAfter[0].qty_received).toBe(50);
    expect(grnsAfter[0].challan_id).toBe(challan.id);
  });

  it('routes requirement notifications exclusively to the respective Purchase Head (not other Purchase Heads or Admin)', () => {
    const respectiveHead = dbStore.getResponsiblePurchaseHead('Services');
    expect(respectiveHead).toBe('YOGESH SIR');

    const target = {
      targetRoles: ['purchase_head' as const],
      targetNames: [respectiveHead!],
    };

    // Respective Purchase Head receives it
    expect(
      shouldDeliverNotification(target, { id: 'user-yogesh', name: 'Yogesh Sir', role: 'purchase_head' })
    ).toBe(true);

    // Other Purchase Head does NOT receive it
    expect(
      shouldDeliverNotification(target, { id: 'user-raghav', name: 'Raghav Sir', role: 'purchase_head' })
    ).toBe(false);

    // Admin (Director) does NOT receive it
    expect(
      shouldDeliverNotification(target, { id: 'user-amar', name: 'Amar Singhania', role: 'director' })
    ).toBe(false);
  });
});
