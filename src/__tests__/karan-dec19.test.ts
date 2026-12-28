import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', mockStorage);
});

import { dbStore } from '@/lib/db-store';
import { DEFAULT_TERMS } from '@/lib/po-drafts';
import { generatePOPDF } from '@/lib/pdf-generator';
import { receivesAtSite, TRANSPORT_SITE_ID } from '@/lib/transport-dept';
import { UploadError, uploadDocumentToCloud } from '@/lib/upload-helper';
import { MAX_UPLOAD_BYTES } from '@/lib/upload-limit';
import { MAX_UPLOAD_REQUEST_BYTES, checkUpload } from '@/lib/server/upload-policy';
import type { PurchaseOrder } from '@/types';
import * as fx from './helpers/lifecycle-fixtures';

/** Karan's message, video and voice note of 19 Dec 2026. */

const edit = (po: PurchaseOrder, change: Partial<PurchaseOrder>) =>
  dbStore.editPO(po.id, change, 'Karan 19 Dec', 'user-head', 'Yogesh', 'purchase_head');

describe('the PO terms', () => {
  it('are the client\'s own words, on the form and on a PO saved without any', () => {
    expect(DEFAULT_TERMS).toContain('Please send your bill along with our Purchase Order, receipted Delivery Challan, Weighbridge Slip and Mill Test Certificate (MTC).');
    expect(DEFAULT_TERMS).toContain('Payment will be released 30 days after site GRN verification.');
  });
});

describe('receiving at site', () => {
  it('is for the Site Engineer and, for now, a Purchase Head and a Purchase Associate too (Sunny, 28 Dec)', () => {
    expect(receivesAtSite({ id: 'h', role: 'purchase_head' }, 'site-odi')).toBe(true);
    expect(receivesAtSite({ id: 'e', role: 'site_engineer' }, 'site-odi')).toBe(true);
    expect(receivesAtSite({ id: 'a', role: 'purchaser' }, 'site-odi')).toBe(true);
    // Transport Dept stays with T.D
    expect(receivesAtSite({ id: 'h', role: 'purchase_head' }, TRANSPORT_SITE_ID)).toBe(false);
    expect(receivesAtSite({ id: 'a', role: 'purchaser' }, TRANSPORT_SITE_ID)).toBe(false);
  });
});

describe('files up to 20 MB', () => {
  const pdfOf = (bytes: number) => `data:application/pdf;base64,${Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(bytes - 8)]).toString('base64')}`;
  const realFetch = globalThis.fetch;
  afterEach(() => vi.stubGlobal('fetch', realFetch));

  it('are accepted by the server, and reach it whole', () => {
    const body = pdfOf(MAX_UPLOAD_BYTES);
    expect(checkUpload(body).ok).toBe(true);
    expect(body.length).toBeLessThan(MAX_UPLOAD_REQUEST_BYTES);
    const proxyLimit = Number(/proxyClientMaxBodySize: "(\d+)mb"/.exec(readFileSync('next.config.ts', 'utf8'))?.[1]) * 1024 * 1024;
    expect(proxyLimit).toBeGreaterThan(MAX_UPLOAD_REQUEST_BYTES);
    // Cloud Run refuses a request above 32 MB
    expect(proxyLimit).toBeLessThan(32 * 1024 * 1024);
  });

  it('are not left inside a record when a large one cannot be sent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(uploadDocumentToCloud(pdfOf(12 * 1024 * 1024))).rejects.toBeInstanceOf(UploadError);
    await expect(uploadDocumentToCloud(pdfOf(MAX_UPLOAD_BYTES + 3000))).rejects.toThrow(/larger than 20 MB/);
    const small = pdfOf(1024);
    await expect(uploadDocumentToCloud(small)).resolves.toBe(small);
  });
});

describe('editing Challan Required / Not Required on a PO', () => {
  it('changes it both ways, keeps it in the revision, and moves the PO to the other way of receiving', () => {
    const po = fx.createTwoLinePO();
    const without = edit(po, { challan_required: false });
    expect(without.challan_required).toBe(false);
    expect(dbStore.getPORevisions(po.id)[0].changes_json).toContainEqual({ field: 'Delivery challan', old_value: 'Required', new_value: 'Not required' });
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).toContain(po.id);
    expect(edit(without, { challan_required: true }).challan_required).toBe(true);
    expect(dbStore.getPOsAwaitingDirectReceipt().map((p) => p.id)).not.toContain(po.id);
  });

  it('is refused while a challan is on its way', () => {
    const po = fx.createTwoLinePO();
    fx.dispatch(po, [{ lineId: 'steel', qty: 5 }]);
    expect(() => edit(po, { challan_required: false })).toThrow(/on its way/);
    // Anything else on the PO can still be edited
    expect(edit(po, { challan_required: true, remarks: 'Call first' }).remarks).toBe('Call first');
  });

  it('is refused back to required once material came in without a challan, received here by a Purchase Head', () => {
    const head = dbStore.getUsers().find((u) => u.role === 'purchase_head')!;
    const po = edit(fx.createTwoLinePO(), { challan_required: false });
    const [grn] = dbStore.receivePODirect(po.id, {
      vehicleNumber: 'CG07LY4441',
      lines: [{ line_id: 'steel', qty_received: 10 }],
      attachments: fx.REQUIRED_PHOTOS,
      receivedById: head.id,
      receivedByName: head.name,
      actorRole: 'purchase_head',
    });
    expect(grn.received_by_id).toBe(head.id);
    expect(() => edit(po, { challan_required: true })).toThrow(/already been received/);
  });
});

describe('the printed PO', () => {
  const po = (lines: number) => ({
    id: 'PO-1', po_number: 'PO-2026-0087-AD', created_at: '2026-12-19T06:00:00Z', vendor_name: 'CEMENT LIMITED', vendor_gstin: '', vendor_phone: '', vendor_address: '',
    site_name: 'RAJNANDGAON SITE (NHAI)', site_incharge_name: 'Site', site_incharge_mobile: '', delivery_date: '', site_address: 'RAJNANDGAON (CG)',
    items: Array.from({ length: lines }, (_, i) => ({ id: `l${i}`, item_name: `Cement ${i + 1}`, specifications: '', quantity: 70, unit: 'MT', rate: 5084.74, gst_percent: 18, amount: 355931.8, freight_amount: 0 })),
    total_base_amount: 355931.8, total_tax_amount: 64067.72, total_freight: 0, grand_total: 419999.52, advance_amount_paid: 0, terms_and_conditions: DEFAULT_TERMS, created_by_name: 'Authoriser',
  }) as never;

  it('has no filled blocks, and prints the terms', () => {
    const doc = generatePOPDF(po(1));
    expect(doc.getNumberOfPages()).toBe(1);
    const pdf = doc.output();
    expect(pdf).toContain('TERMS, CONDITIONS & NOTES');
    expect(pdf).toContain('receipted Delivery Challan');
    // A filled shape ends in the PDF operator f, or B when outlined too
    expect(pdf).not.toMatch(/\n(f|f\*|B|B\*)\n/);
  });

  it('carries a long PO on to the next page, terms and signatures included', () => {
    const doc = generatePOPDF(po(30));
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(doc.output()).toContain('Authorised Signatory / Director');
  });
});
