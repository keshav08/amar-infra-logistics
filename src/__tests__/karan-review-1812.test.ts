import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { missingDocsOf } from '@/lib/purchase-trail';
import { pendingWorkCsv, type PendingWork } from '@/lib/pending-work';
import { ROLE_VISIBLE_TABS } from '@/components/layout/BottomNav';
import type { Challan, GoodsReceiptNote, Invoice, PaymentRecord, PurchaseOrder } from '@/types';

const src = (p: string) => readFileSync(p, 'utf8');

describe("Karan's folder review, 18 Dec: the fixes that needed no answer from him", () => {
  it('a site login sees only Requirement and GRN', () => {
    expect(ROLE_VISIBLE_TABS.site_engineer).toEqual(['requirements', 'grn']);
  });

  it('the purchase trail names the documents still missing', () => {
    const po = (id: string, extra: Partial<PurchaseOrder> = {}) => ({ id, po_number: id.toUpperCase(), status: 'Received', ...extra }) as PurchaseOrder;
    const grns = [{ po_id: 'po-1' }, { po_id: 'po-2' }, { po_id: 'po-3' }] as GoodsReceiptNote[];
    const invoices = [
      { po_id: 'po-2', files: [] },
      { po_id: 'po-3', files: [{ file_url: 'x' }] },
    ] as unknown as Invoice[];
    const challans = [] as Challan[];
    const payments = [
      { po_id: 'po-3', amount_to_pay: 100, paid_amount: 100, status: 'Paid' },
    ] as unknown as PaymentRecord[];
    const missing = missingDocsOf([po('po-1', { challan_required: true }), po('po-2'), po('po-3'), po('po-4', { status: 'Cancelled' })], { grns, invoices, challans, payments });
    expect(missing).toEqual(['PO-1: invoice', 'PO-1: challan', 'PO-2: invoice file', 'PO-3: payment proof']);
  });

  it('the pending-work list exports as a CSV, invoices first, then payments', () => {
    const work = {
      invoices: { rows: [{ poId: 'a', poNumber: 'PO-1', vendorName: 'Shree', siteName: 'OD-01', value: 500, days: 4 }], count: 1, buckets: {} },
      payments: { rows: [{ paymentId: 'p', poNumber: 'PO-2', vendorName: 'API', siteName: 'BHP', amount: 900, days: 9 }], count: 1, buckets: {}, amount: 900 },
    } as unknown as PendingWork;
    expect(pendingWorkCsv(work)).toEqual({
      headers: ['Pending', 'PO', 'Party', 'Site', 'Amount (Rs)', 'Days waiting'],
      rows: [
        ['Invoice not uploaded', 'PO-1', 'Shree', 'OD-01', 500, 4],
        ['Payment pending', 'PO-2', 'API', 'BHP', 900, 9],
      ],
    });
    expect(src('src/components/dashboard/PendingWorkChecklist.tsx')).toContain('data-testid="pending-work-export"');
  });

  it('screens: one bill of several POs is one row in the invoice log; the transaction view shows the bill file and stock challans; no Payment Advice button', () => {
    const panel = src('src/components/invoice/InvoiceUploadPanel.tsx');
    expect(panel).toContain('data-testid={`invoice-group-${id}`}');
    expect(panel).toContain('invoiceLogRows.map(');
    const trail = src('src/components/requirement/RequirementLifecycleModal.tsx');
    expect(trail).toContain('data-testid="lifecycle-stock-challans"');
    expect(trail).toContain('lifecycle-invoice-file-');
    expect(trail).not.toContain('Payment Advice');
    expect(src('src/components/dashboard/OwnerCreditorsTab.tsx')).not.toContain('generatePaymentAdvicePDF');
  });

  it('the requirement form turns the box that stopped the save red, as Create PO does', () => {
    const form = src('src/components/requirement/RequirementForm.tsx');
    expect(form).toMatch(/<form onSubmit=\{handleSubmit\} noValidate/);
    expect(form).toContain("fail(`Please specify a material name / grade for item #${i + 1}.`, `name-${it.id}`)");
    expect(src('src/app/globals.css')).toContain("input[aria-invalid='true']");
  });

  it('the payment checklist never lets the override stand in for the invoice', () => {
    expect(src('src/components/payment/FinalChecklistModal.tsx')).toContain('data-testid="checklist-needs-invoice"');
  });
});

describe('an older bill entered on its payment row', () => {
  it('still counts as the invoice for the payment checklist', () => {
    const store = src('src/lib/db-store.ts');
    expect(store).toContain("this.payments.some((p) => p.po_id === poId && (p.bill_amount || 0) > 0 && Boolean(p.invoice_number || p.bill_number))");
  });
});
