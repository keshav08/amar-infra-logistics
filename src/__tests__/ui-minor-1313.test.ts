import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

/* The 1312/1313 minor screen items, checked in the source the screens are built from. */
const source = (path: string) => fs.readFileSync(`${process.cwd()}/${path}`, 'utf8');

describe('screen fixes from QA 1312/1313', () => {
  it('Issue from stock refuses typing more than is in hand', () => {
    const dialog = source('src/components/requirement/StockIssueDialog.tsx');
    expect(dialog).toMatch(/max=\{held\}\s+refuseAboveMax/);
    const field = source('src/components/common/NumberField.tsx');
    expect(field).toMatch(/refuseAboveMax && max !== undefined && nextValue !== undefined && nextValue > max/);
  });

  it('Edit PO shows no "New total ₹0" while a line has no rate', () => {
    expect(source('src/components/po/POEditModal.tsx')).toMatch(/grandTotalLabel="New total" incomplete=\{Boolean\(linesIncomplete\)\}/);
    expect(source('src/components/po/POChargesEditor.tsx')).toMatch(/incomplete \? 'Not worked out yet' : formatINR\(totals\.grandTotal\)/);
  });

  it('the return reason starts empty and must be picked', () => {
    const modal = source('src/components/returns/PurchaseReturnModal.tsx');
    expect(modal).toMatch(/useState<'damaged' \| 'wrong_spec' \| 'excess' \| ''>\(''\)/);
    expect(modal).toMatch(/Pick the reason for the return\./);
  });

  it('the Expected Delivery Date is optional (Karan, 16-17 Dec): no browser "required", no message', () => {
    expect(source('src/components/po/POPartyTerms.tsx')).not.toMatch(/id="po-delivery-date"[^\n]* required[ />]/);
    expect(source('src/components/po/POPartyTerms.tsx')).not.toMatch(/aria-required="true"/);
    const edit = source('src/components/po/POEditModal.tsx');
    expect(edit).not.toMatch(/Enter the expected delivery date\./);
    expect(edit).toMatch(/\(optional\)/);
  });

  it('the requirement form starts Normal, on no "+ Add a new site", and its help names the purchase person', () => {
    const form = source('src/components/requirement/RequirementForm.tsx');
    expect(form).toMatch(/useState<PriorityLevel>\('normal'\)/);
    expect(form).toMatch(/value=\{siteIsPicked \? siteId : ''\}/);
    expect(form).toMatch(/currentUser\.role === 'director' \? ''/);
    expect(form).not.toMatch(/material type above decides which Purchase Head/);
  });

  it('tapping Stock from an item trail goes back to the list', () => {
    const page = source('src/app/page.tsx');
    expect(page).toMatch(/if \(tab === 'stock'\) setStockVisit\(\(n\) => n \+ 1\)/);
    expect(page).toMatch(/<StockPage key=\{stockVisit\} \/>/);
  });
});

describe('the Director\'s pop-up keeps the page behind it (QA 1312)', () => {
  it('uses a see-through scrim the light theme does not paint solid', () => {
    const popup = source('src/components/layout/DirectorApprovalPopup.tsx');
    expect(popup).toMatch(/z-\[95\][^"]*bg-black\/40/);
    expect(source('src/app/globals.css')).not.toMatch(/bg-black\\\/40/);
  });

  it('offers only what works on a payment: approve it, or leave it waiting (demo test, 23 Dec)', () => {
    const popup = source('src/components/layout/DirectorApprovalPopup.tsx');
    expect(popup).toContain('Not now');
    expect(popup).not.toMatch(/reject_request|>Query<|Swipe Left \(Reject\)/);
  });
});

describe('the requirements list on a tablet (QA 1313)', () => {
  it('shows the cards below 1024px, so the date, ID and Approve/Reject stay in view', () => {
    const list = source('src/components/requirement/RequirementList.tsx');
    expect(list).toMatch(/hidden lg:block bg-surface/);
    expect(list).toMatch(/<ul className="lg:hidden space-y-2\.5" aria-label="Material requirements">/);
  });
});

describe('the message after raising POs (QA 1313)', () => {
  it('says issued for an issued PO, and waits for approval only for one that does', async () => {
    const { poRaisedToast } = await import('@/lib/po-drafts');
    expect(poRaisedToast([{ po_number: 'PO-1', status: 'Issued' }])).toBe('PO PO-1 issued.');
    expect(poRaisedToast([{ po_number: 'PO-1', status: 'Issued' }, { po_number: 'PO-2', status: 'Pending Approval' }])).toBe('PO PO-1 issued. PO-2 waits for approval.');
    expect(source('src/app/page.tsx')).not.toMatch(/PO submitted to Approve PO queue/);
  });
});
