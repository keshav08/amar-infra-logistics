import { readFileSync } from 'node:fs';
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
import { vehicleNumberProblem } from '@/lib/utils';
import { ENGINEER, REQUIRED_PHOTOS, dispatchLines, line, raisePOWith } from './helpers/lifecycle-fixtures';

/**
 * Client 11 Dec, item 5: boxes came pre-filled (a vehicle number, every quantity, the invoice amount) and were saved
 * unread, and grey hints read as values. Boxes now start empty, a hint looks like a hint, and the vehicle that brought
 * goods without a challan is required, as it is on a challan.
 */
beforeEach(() => {
  memoryStorage.clear();
  dbStore.resetToDefaults();
});

const receiveDirect = (poId: string, vehicleNumber?: string) =>
  dbStore.receivePODirect(poId, {
    ...(vehicleNumber === undefined ? {} : { vehicleNumber }),
    lines: [{ line_id: 'cem', qty_received: 124.78, short_choice: 'more_to_come' }],
    remarks: 'Two bags torn',
    attachments: REQUIRED_PHOTOS,
    receivedById: ENGINEER.id,
    receivedByName: ENGINEER.name,
  });

describe('a receipt without a challan names its vehicle', () => {
  it('is refused with no vehicle, or text with no number', () => {
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 125, 300)], false);
    expect(() => receiveDirect(po.id)).toThrow('Enter the vehicle number.');
    expect(() => receiveDirect(po.id, '  ')).toThrow('Enter the vehicle number.');
    expect(() => receiveDirect(po.id, 'NOT A NUMBER')).toThrow(/Add the vehicle number, e\.g\. CG07LY4441 or Auto - 1234/);
    expect(dbStore.getGRNs().filter((g) => g.po_id === po.id)).toHaveLength(0);
  });

  it('keeps CG07LY4441 as CG-07-LY-4441, the way challans already store it', () => {
    const po = raisePOWith([line('cem', 'Cement OPC 53', 'Bags', 125, 300)], false);
    const [grn] = receiveDirect(po.id, 'cg07ly4441');
    expect(grn.vehicle_number).toBe('CG-07-LY-4441');
    expect(vehicleNumberProblem('CG07LY4441')).toBeNull();
  });
});

describe('a challan carries something', () => {
  it('is refused when every line is left empty', () => {
    const po = raisePOWith([line('cum', 'Crushed Aggregate 20mm', 'CUM', 111.72, 1250)]);
    expect(() => dispatchLines(po, [{ lineId: 'cum', qty: 0 }])).toThrow(/Enter the quantity sent to site/);
    expect(dbStore.getChallans().filter((c) => c.po_id === po.id)).toHaveLength(0);
    expect(dispatchLines(po, [{ lineId: 'cum', qty: 111.72 }]).lines[0].qty_sent_site).toBe(111.72);
  });
});

describe('the screens start with empty boxes and show hints as hints', () => {
  const src = (p: string) => readFileSync(p, 'utf8');

  it('challan: no vehicle, no quantities until typed or "Fill Remaining Qty"', () => {
    const challan = src('src/components/challan/ChallanDeliveryView.tsx');
    expect(challan).toContain("useState<string>('')");
    expect(challan).not.toContain("useState<string>('CG-04-JB-8821')");
    expect(challan).toContain('emptyQuantities(defaultChallanLines(activePO, deliveryMatrix))');
    expect(challan).toContain('setCurrentLines(defaultChallanLines(activePO, deliveryMatrix));');
    expect(challan).toContain('placeholder="e.g. CG07LY4441 or Auto - 1234"');
  });

  it('receipts: every quantity box starts empty; a challan line left empty is named; the vehicle is required', () => {
    const receive = src('src/components/grn/ChallanReceiveView.tsx');
    expect(receive).not.toMatch(/String\(line\.(qty_sent_site|toReceive)\)/);
    expect(receive).toContain('enter what arrived (0 if none of it came)');
    expect(receive).toContain('Vehicle number *');
    expect(receive).not.toContain('Vehicle number (optional)');
  });

  it('invoice: the amount starts empty and no difference is worked out until it is typed', () => {
    const invoice = src('src/components/invoice/InvoiceUploadPanel.tsx');
    expect(invoice).toContain('useState<number | undefined>(undefined)');
    expect(invoice).toContain("Enter the invoice amount, as on the vendor's bill.");
    expect(invoice).toContain('const difference = amountEntered ?');
  });

  it('vehicle hints read e.g. CG07LY4441 or Auto - 1234, and every hint is italic in light and dark mode', () => {
    for (const p of ['src/components/requirement/StockIssueDialog.tsx', 'src/components/po/VehicleNumberField.tsx']) {
      expect(src(p)).toContain('placeholder="e.g. CG07LY4441 or Auto - 1234"');
    }
    const css = src('src/app/globals.css');
    expect(css).toMatch(/input::placeholder,\s*textarea::placeholder \{\s*font-style: italic;/);
    expect(css).toMatch(/\.dark input::placeholder/);
  });
});
