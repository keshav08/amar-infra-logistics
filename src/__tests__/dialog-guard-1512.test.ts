import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { clearDraft, discardQuestion, loadDraft, saveDraft } from '@/lib/form-drafts';
import { closeWithGuard, confirmDiscard, setModalGuard, subscribeDiscard, type DiscardRequest } from '@/lib/modal-stack';

const src = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

class MemoryStorage {
  private map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}

describe('client 15 Dec, item 5: the Issue from stock window never loses what was entered', () => {
  it('keeps a draft per form and record, and forgets it when cleared', () => {
    const store = new MemoryStorage() as unknown as Storage;
    expect(loadDraft('stock-issue:REQ-1', store)).toBeNull();
    saveDraft('stock-issue:REQ-1', { lines: [{ key: 'tyre', qty: 5 }], vehicle: 'CG07LY4441' }, store, new Date('2026-12-15T13:20:00Z'));
    expect(loadDraft('stock-issue:REQ-1', store)).toEqual({ value: { lines: [{ key: 'tyre', qty: 5 }], vehicle: 'CG07LY4441' }, at: '2026-12-15T13:20:00.000Z' });
    expect(loadDraft('stock-issue:REQ-2', store)).toBeNull();
    clearDraft('stock-issue:REQ-1', store);
    expect(loadDraft('stock-issue:REQ-1', store)).toBeNull();
  });

  it('asks "Discard N lines?"', () => {
    expect(discardQuestion(3)).toBe('Discard 3 lines?');
    expect(discardQuestion(1)).toBe('Discard 1 line?');
    expect(discardQuestion(0)).toBe('Discard what you entered?');
  });

  it('closes at once when nothing was entered, and only on "Discard" when something was', () => {
    const asked: (DiscardRequest | null)[] = [];
    const stop = subscribeDiscard((r) => asked.push(r));
    const close = vi.fn();

    setModalGuard('form-a', () => null);
    closeWithGuard('form-a', close);
    expect(close).toHaveBeenCalledTimes(1);

    setModalGuard('form-a', () => 'Discard 2 lines?');
    closeWithGuard('form-a', close);
    expect(close).toHaveBeenCalledTimes(1);
    const request = asked.at(-1)!;
    expect(request.message).toBe('Discard 2 lines?');
    request.keep();
    expect(close).toHaveBeenCalledTimes(1);
    expect(asked.at(-1)).toBeNull();

    closeWithGuard('form-a', close);
    asked.at(-1)!.discard();
    expect(close).toHaveBeenCalledTimes(2);
    setModalGuard('form-a', null);
    stop();
  });

  it('a Cancel button can ask the same question', () => {
    const asked: (DiscardRequest | null)[] = [];
    const stop = subscribeDiscard((r) => asked.push(r));
    const close = vi.fn();
    confirmDiscard('Discard this PO?', close);
    expect(asked.at(-1)?.message).toBe('Discard this PO?');
    asked.at(-1)!.discard();
    expect(close).toHaveBeenCalledTimes(1);
    stop();
  });

  it('the dialog fills the screen, a click outside does nothing, and X, Cancel, Escape and Back ask first', () => {
    const dialog = src('src/components/requirement/StockIssueDialog.tsx');
    expect(dialog).toContain('<div className="fixed inset-0 z-[80] flex items-stretch justify-center bg-slate-950/60">');
    expect(dialog).not.toMatch(/sm:max-w-4xl|sm:h-auto/);
    expect(dialog).toMatch(/useModalDismiss\(\{ isOpen: true, onDismiss: discardAndClose/);
    expect(dialog).toMatch(/useDiscardGuard\(modalId, changed \? discardQuestion\(lines\.length\) : null\)/);
    expect(dialog).toMatch(/onClick=\{saved \? onClose : requestClose\}/);
    expect(dialog).toMatch(/loadDraft<IssueDraft>\(draftKey\)/);
  });

  it('no form dialog that takes typing closes on a click outside', () => {
    for (const p of [
      'src/components/requirement/StockIssueDialog.tsx',
      'src/components/po/ReceiveIntoStockButton.tsx',
      'src/components/users/TransportSettingsDialog.tsx',
      'src/components/auth/PinDialog.tsx',
      'src/components/users/ItemHeadsDialog.tsx',
      'src/components/common/DeleteEntry.tsx',
      'src/components/payment/RecordAdvanceModal.tsx',
      'src/components/payment/PaymentTaskQueue.tsx',
      'src/components/dashboard/OpeningStockImport.tsx',
      'src/components/payment/CreditNoteModal.tsx',
      'src/components/invoice/InvoiceUploadPanel.tsx',
      'src/components/returns/PurchaseReturnModal.tsx',
      'src/components/po/POEditModal.tsx',
    ]) {
      const backdrops = src(p).split('\n').filter((l) => l.includes('fixed inset-0') && /bg-(slate-950|black)/.test(l));
      for (const line of backdrops) expect(line, p).not.toMatch(/onClick=/);
    }
  });

  it('invoice, return, edit PO, challan and Issue PO ask before throwing typing away', () => {
    expect(src('src/components/invoice/InvoiceUploadPanel.tsx')).toMatch(/useDiscardGuard\(\['invoice-upload-modal', 'invoice-modal'\]/);
    expect(src('src/components/returns/PurchaseReturnModal.tsx')).toMatch(/useDiscardGuard\(\['purchase-return-modal', 'return-modal'\]/);
    expect(src('src/components/po/POEditModal.tsx')).toMatch(/useDiscardGuard\(`po-edit-modal-\$\{po\.id\}`/);
    expect(src('src/components/challan/ChallanDeliveryView.tsx')).toMatch(/useDiscardGuard\('create-grn-subview'/);
    expect(src('src/components/po/POCreateForm.tsx')).toMatch(/confirmDiscard\(typed > 0/);
    expect(src('src/app/page.tsx')).toContain('<DiscardConfirmHost />');
  });
});

describe('client 15 Dec, item 7: Issue from stock adds items in rows at the bottom, like the PO', () => {
  it('"+ Add item" adds a row with its own box; the list of items in hand opens under it', () => {
    const dialog = src('src/components/requirement/StockIssueDialog.tsx');
    expect(dialog).toContain('data-testid="stock-add-item"');
    expect(dialog).toContain('data-testid="stock-add-row"');
    expect(dialog).toMatch(/listTestId="stock-item-suggestions"/);
    // The old search at the top is gone: picking happens in the row
    expect(dialog).not.toContain('aria-label="Search Head Office stock"');
    // An empty challan (each vehicle tab) starts with one row ready
    expect(dialog).toMatch(/t\.lines\.length === 0 \? \[\{ id: 'add-1', query: '' \}\] : \[\]/);
  });
});
