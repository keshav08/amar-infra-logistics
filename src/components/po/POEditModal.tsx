'use client';

import React, { useState } from 'react';
import { POAdvanceSection } from './POAdvanceSection';
import { billingCompanies } from '@/lib/billing-company';
import { PurchaseOrder, POLineItem, POCharge } from '@/types';
import { dbStore, DEFAULT_REAPPROVAL_THRESHOLD_PCT } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { useCompany } from '@/context/CompanyContext';
import { useDiscardGuard, useModalDismiss } from '@/lib/modal-stack';
import { formatDate, formatINR } from '@/lib/utils';
import { poDateOf } from '@/lib/step-dates';
import { poTakesVehicleNumber, poVehicleNumberProblem } from '@/lib/diesel-po';
import { VehicleNumberField } from './VehicleNumberField';
import { RATE_DECIMALS, formatQty, subtractMoney } from '@/lib/amounts';
import { chargeRowsOf, chargesGstProblem, chargesProblem, editedLinesAndCharges, poTotalsFields } from '@/lib/po-charges';
import { POChargesEditor, POTotalsRows } from './POChargesEditor';
import { emptyPOLine, linesGstProblem, poLinesProblem, typedRate, typedSpecification, withGstInRate, withLineChange } from '@/lib/po-lines';
import { standardTerms, withMaterial } from '@/lib/po-drafts';
import { isStorePurchase } from '@/lib/store-purchase';
import { lineRemovalProblem } from '@/lib/po-revision';
import { GST_OPTIONS, GstInRateChoice, POLinesEditor } from './POLinesEditor';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { ChallanEditButton, PendingChallanEdit } from '@/components/challan/ChallanEditDialog';
import { DeleteEntryButton } from '@/components/common/DeleteEntry';
import {
  X,
  ArrowLeft,
  FileEdit,
  AlertTriangle,
  Trash2,
  Plus,
} from 'lucide-react';

interface POEditModalProps {
  po: PurchaseOrder;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  /** Opens a new challan for this PO (Sunny, 20 Dec: add and remove challans from Edit PO). */
  onAddChallan?: (po: PurchaseOrder) => void;
}

export function POEditModal({ po, isOpen, onClose, onSuccess, onAddChallan }: POEditModalProps) {
  const { currentUser } = useAuth();
  const noChallan = buysOnlyDiesel(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser);
  const { settings: companySettings } = useCompany();

  // Dismiss on Escape and Browser Back
  useModalDismiss({
    isOpen,
    onDismiss: onClose,
    modalId: `po-edit-modal-${po.id}`,
    priority: 15,
  });

  const [deliveryDate, setDeliveryDate] = useState(po.delivery_date);
  const [billingCompanyId, setBillingCompanyId] = useState(po.billing_company_id ?? '');
  const companies = billingCompanies(dbStore.getAppSettings());
  const [remarks, setRemarks] = useState(po.remarks || '');
  const [vehicleNumber, setVehicleNumber] = useState(po.vehicle_number || '');
  const [terms, setTerms] = useState(po.terms_and_conditions || '');
  // Challan Required / Not Required (Karan, 19 Dec), until goods are on their way or received the other way
  const [challanRequired, setChallanRequired] = useState(po.challan_required !== false);
  const [triedSave, setTriedSave] = useState(false);
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Editable line items
  const [items, setItems] = useState<POLineItem[]>(JSON.parse(JSON.stringify(po.items)));
  // Freight and other charges under the lines; an old PO shows its line freights as freight at 0% GST (Changes.pdf 2.6)
  const [chargeRows, setChargeRows] = useState<POCharge[]>(() => chargeRowsOf(po));
  // The PO's own charges keep their GST; a new row, or the empty Freight row once given an amount, has it picked
  // (client 11 Dec, item 6)
  const [chargeGstPicked, setChargeGstPicked] = useState<ReadonlySet<string>>(() => new Set(chargeRowsOf(po).filter((r) => r.amount > 0).map((r) => r.id)));
  // Items added at this revision ("bring this too", client 11 Dec, item 12b): the Issue PO boxes, empty, GST picked
  const [addedLines, setAddedLines] = useState<POLineItem[]>([]);
  const [addedGstPicked, setAddedGstPicked] = useState<ReadonlySet<string>>(() => new Set());
  // A line the revision may not take off, with why, shown under that line
  const [removeRefused, setRemoveRefused] = useState<{ lineId: string; message: string } | null>(null);
  // Escape, Back, the X and Cancel ask before throwing away changes (client 15 Dec, item 5)
  const [startedAs] = useState(() => JSON.stringify([po.delivery_date, po.remarks || '', po.vehicle_number || '', '', po.items, chargeRowsOf(po), [], po.terms_and_conditions || '', po.challan_required !== false, po.billing_company_id ?? '']));
  const changed = JSON.stringify([deliveryDate, remarks, vehicleNumber, reason, items, chargeRows, addedLines, terms, challanRequired, billingCompanyId]) !== startedAs;
  const askThenClose = useDiscardGuard(`po-edit-modal-${po.id}`, isOpen && changed ? `Discard your changes to ${po.po_number}?` : null);
  const requestClose = () => askThenClose(onClose);

  if (!isOpen) return null;

  // As saved now: an advance recorded while this is open counts
  const current = dbStore.getPOById(po.id) ?? po;

  // The PO's material, given to the added lines so the item names suggested are this material's
  const material = po.items.find((line) => line.category)?.category ?? '';
  const allItems = [...items, ...withMaterial(addedLines, material)];
  const matrix = dbStore.getPODeliveryMatrix(po.id);
  const challanLocked = dbStore.challanRequiredChangeProblem(po);
  const poChallans = dbStore.getChallans().filter((c) => c.po_id === po.id);

  const removeLine = (index: number) => {
    const line = items[index];
    const problem = lineRemovalProblem(line, matrix.find((row) => row.lineId === line.id));
    if (problem) {
      setRemoveRefused({ lineId: line.id, message: problem });
      return;
    }
    setRemoveRefused(null);
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const updateAddedLine = (index: number, field: keyof POLineItem, value: unknown) => {
    const lineId = addedLines[index]?.id;
    setAddedLines((prev) => prev.map((line, i) => (i === index ? withLineChange(line, field, value) : line)));
    if (field === 'gst_percent' && lineId) setAddedGstPicked((prev) => new Set([...prev, lineId]));
  };
  const addLine = () => setAddedLines((prev) => [...prev, emptyPOLine(`item-${Date.now()}`)]);
  const removeAddedLine = (index: number) => setAddedLines((prev) => prev.filter((_, i) => i !== index));

  const handleItemChange = (index: number, field: keyof POLineItem, value: number) => {
    // A line's amount is quantity × rate, as when the PO was raised; GST and the charges are totalled below
    setItems((prev) => prev.map((line, i) => (i === index ? withLineChange(line, field, value) : line)));
  };

  // Recalculate totals
  const edited = editedLinesAndCharges(allItems, chargeRows);
  const { totals, fields: totalsFields } = poTotalsFields(edited.items, edited.charges);
  const newGrandTotal = totals.grandTotal;
  const newBalancePayable = Math.max(0, subtractMoney(newGrandTotal, current.advance_amount_paid || 0));

  const threshold = companySettings.reapproval_threshold_percentage ?? DEFAULT_REAPPROVAL_THRESHOLD_PCT;
  const approvedBaseline = po.approved_grand_total ?? po.grand_total;
  const percentageIncrease =
    approvedBaseline > 0 ? ((newGrandTotal - approvedBaseline) / approvedBaseline) * 100 : 0;
  const willTriggerReapproval = Boolean(po.requires_director_reapproval) || percentageIncrease > threshold;
  // A cleared box is a line not yet priced, not a ₹0 line: the new total waits for it (client 11 Dec, item 12a)
  const linesIncomplete = poLinesProblem(allItems);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!reason.trim()) {
      setErrorMsg('Please specify a mandatory reason for this revision.');
      return;
    }
    // The expected delivery date is optional (Karan, 16-17 Dec)

    // A revised line still needs its quantity and rate; the message says which line
    const gstPicked = new Set([...items.map((line) => line.id), ...addedGstPicked]);
    const lineProblem =
      (allItems.length === 0 ? 'Keep at least one line on the PO.' : null) ??
      poLinesProblem(allItems) ??
      linesGstProblem(allItems, gstPicked) ??
      chargesProblem(chargeRows) ??
      chargesGstProblem(chargeRows, chargeGstPicked);
    if (lineProblem) {
      setErrorMsg(lineProblem);
      return;
    }

    const takesVehicle = poTakesVehicleNumber({ items: allItems });
    const vehicleProblem = poVehicleNumberProblem({ items: allItems, vehicle_number: vehicleNumber });
    if (vehicleProblem) {
      setTriedSave(true);
      setErrorMsg(vehicleProblem);
      return;
    }

    setIsSubmitting(true);
    try {
      dbStore.editPO(
        po.id,
        {
          items: edited.items,
          charges: edited.charges,
          ...totalsFields,
          balance_payable: newBalancePayable,
          delivery_date: deliveryDate,
          remarks,
          ...(terms.trim() !== (po.terms_and_conditions || '') ? { terms_and_conditions: terms.trim() } : {}),
          ...(challanRequired !== (po.challan_required !== false) ? { challan_required: challanRequired } : {}),
          ...(takesVehicle ? { vehicle_number: vehicleNumber } : {}),
          ...(billingCompanyId && billingCompanyId !== po.billing_company_id ? { billing_company_id: billingCompanyId } : {}),
        },
        reason.trim(),
        currentUser.id,
        currentUser.name,
        currentUser.role,
        threshold
      );

      setIsSubmitting(false);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update Purchase Order.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center-safe justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-2xl bg-surface border border-line rounded-2xl shadow-2xl p-4 sm:p-6 text-slate-800 dark:text-slate-100 my-8">
        <div className="flex items-center justify-between pb-3 border-b border-line">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <FileEdit className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base flex items-center gap-2">
                <span>Edit PO {po.po_number}</span>
                {/* The revision this save makes, not the PO's current one (client 11 Dec, item 12b) */}
                <span className="text-xs px-2 py-0.5 rounded bg-teal-500/20 text-teal-700 dark:text-teal-300 font-mono" data-testid="po-edit-next-rev">
                  Saves as Rev. {(po.revision_number || 0) + 1}
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Vendor: {po.vendor_name} • Site: {po.site_name}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={requestClose}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 transition-all"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <button
              onClick={requestClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="mt-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Money given to the vendor is recorded here too, before or after the bill (Karan, 25 Dec); not a revision */}
        <div className="mt-4">
          <POAdvanceSection po={current} />
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Editable Line Items */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              PO Line Items & Rates
            </label>
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {items.map((item, idx) => (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-surface-muted border border-line grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs"
                >
                  <div className="col-span-full flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <span className="font-bold block truncate">{item.item_name}</span>
                      <span className="text-xs text-slate-400">{typedSpecification(item)}</span>
                    </div>
                    {allItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        aria-label={`Remove ${item.item_name}`}
                        className="p-2 -m-1 shrink-0 text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400">Rate (₹/{item.unit})</label>
                    <NumberField
                      decimals={RATE_DECIMALS}
                      value={typedRate(item)}
                      onValueChange={(v) => handleItemChange(idx, 'rate', v ?? 0)}
                      placeholder="Enter rate"
                      aria-label={`${item.item_name} rate`}
                      className="w-full h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400">Quantity ({item.unit})</label>
                    <NumberField
                      decimals={3}
                      value={item.quantity}
                      onValueChange={(v) => handleItemChange(idx, 'quantity', v ?? 0)}
                      placeholder="Enter quantity"
                      aria-label={`${item.item_name} quantity`}
                      className="w-full h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    />
                  </div>
                  <div>
                    <label htmlFor={`po-edit-gst-${item.id}`} className="block text-xs text-slate-400">GST %</label>
                    <select
                      id={`po-edit-gst-${item.id}`}
                      value={String(item.gst_percent)}
                      onChange={(e) => handleItemChange(idx, 'gst_percent', parseFloat(e.target.value) || 0)}
                      aria-label={`${item.item_name} GST`}
                      className="w-full h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                    >
                      {/* A GST an old PO carries that is no longer offered stays pickable, so opening the form never changes it */}
                      {[...new Set([...GST_OPTIONS, po.items.find((l) => l.id === item.id)?.gst_percent ?? 0])].sort((a, b) => a - b).map((gst) => (
                        <option key={gst} value={gst}>
                          {gst}%
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-full">
                    <GstInRateChoice
                      line={item}
                      label={item.item_name}
                      variant="form"
                      onChange={(included) => setItems((prev) => prev.map((line, i) => (i === idx ? withGstInRate(line, included) : line)))}
                    />
                  </div>
                  {removeRefused?.lineId === item.id && (
                    <p role="alert" className="col-span-full text-xs font-semibold text-rose-600 dark:text-rose-400">
                      {removeRefused.message}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* An item added at the shop, as on Issue PO; saving makes the next revision of this PO (client 11 Dec, item 12b) */}
          <div className="space-y-2" data-testid="po-edit-added-lines">
            {addedLines.length > 0 && <span className="block text-xs font-bold text-slate-700 dark:text-slate-300">Added on this revision</span>}
            <POLinesEditor
              variant="form"
              lines={addedLines}
              onChange={updateAddedLine}
              onGstInRate={(index, included) => setAddedLines((prev) => prev.map((line, i) => (i === index ? withGstInRate(line, included) : line)))}
              onRemove={removeAddedLine}
              units={dbStore.getUnits()}
              suggestions={dbStore.getItemNameSuggestions(material)}
              vendorId={po.vendor_id}
              allPOs={dbStore.getPOs()}
              itemsMaster={dbStore.getItems()}
              gstPicked={addedGstPicked}
              addLineLabel="Add material item"
              onAdd={addLine}
              rateLabel="Rate (₹)"
              gstLabel="GST %"
              firstLineNumber={items.length + 1}
              minLines={0}
            />
          </div>

          {/* Freight and other charges under the lines, the grand total last (Changes.pdf 2.6) */}
          <div className="space-y-2">
            <span className="block text-xs font-bold text-slate-700 dark:text-slate-300">Freight &amp; other charges</span>
            <POChargesEditor
              rows={chargeRows}
              onChange={setChargeRows}
              gstPicked={chargeGstPicked}
              onGstPicked={(id) => setChargeGstPicked((prev) => new Set([...prev, id]))}
            />
            <div className="p-3 rounded-xl bg-surface-muted border border-line">
              <POTotalsRows totals={totals} grandTotalLabel="New total" incomplete={Boolean(linesIncomplete)} />
            </div>
          </div>

          {/* Delivery Date & Remarks */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {(companies.length > 1 || po.billing_company_id) && (
              <div>
                <label htmlFor="po-edit-billing-company" className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Bill to (company)
                </label>
                <select
                  id="po-edit-billing-company"
                  value={billingCompanyId}
                  onChange={(e) => setBillingCompanyId(e.target.value)}
                  data-testid="po-edit-billing-company"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  {!po.billing_company_id && <option value="">Not chosen</option>}
                  {po.billing_company_id && !companies.some((c) => c.id === po.billing_company_id) && <option value={po.billing_company_id}>{po.billing_company_name}</option>}
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="po-edit-delivery-date" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Expected Delivery Date <span className="font-normal text-slate-500">(optional)</span>
              </label>
              <DateField
                id="po-edit-delivery-date"
                value={deliveryDate}
                onChange={setDeliveryDate}
                min={poDateOf(po)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Remarks / Dispatch Notes
              </label>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                placeholder="Optional"
              />
            </div>
          </div>

          {!po.is_inhouse_store && !noChallan && (
            <div className="p-3 rounded-xl bg-surface-muted border border-line text-xs space-y-1.5" data-testid="po-edit-challan">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span id="po-edit-challan-label" className="font-bold text-slate-700 dark:text-slate-300">Delivery challan for this PO</span>
                <div role="radiogroup" aria-labelledby="po-edit-challan-label" className="flex gap-2 shrink-0">
                  {([[true, 'Required'], [false, 'Not Required']] as const).map(([value, label]) => (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={challanRequired === value}
                      disabled={Boolean(challanLocked)}
                      onClick={() => setChallanRequired(value)}
                      className={`px-3 py-1.5 rounded-xl border font-bold disabled:cursor-not-allowed ${
                        challanRequired === value
                          ? 'bg-teal-600 text-white border-teal-500'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 disabled:opacity-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-slate-500 dark:text-slate-400">
                {challanLocked ??
                  (challanRequired
                    ? 'The purchase team enters the challan, then the material is received against it.'
                    : 'No challan: the material is received straight against the PO on the GRN tab.')}
              </p>
              {/* The PO's challans: add one, change or cancel one (a change waits for the Director), Sunny 20 Dec */}
              {po.challan_required !== false && !dbStore.isDirectBill(po) && (
                <div className="pt-2 space-y-1.5 border-t border-line" data-testid="po-edit-challans">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-700 dark:text-slate-300">Challans on this PO ({poChallans.length})</span>
                    {onAddChallan && (po.status === 'Issued' || po.status === 'Partially Received') && (
                      <button
                        type="button"
                        data-testid="po-edit-add-challan"
                        onClick={() => askThenClose(() => onAddChallan(po))}
                        className="px-2.5 py-1 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add challan
                      </button>
                    )}
                  </div>
                  {poChallans.length === 0 ? (
                    <p className="text-slate-500 dark:text-slate-400">No challan yet.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {poChallans.map((c) => (
                        <li key={c.id} className="rounded-lg border border-line bg-white dark:bg-slate-900 p-2 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{c.challan_number}</span> · {formatDate(c.challan_date || c.date)} ·{' '}
                            {c.vehicle_number} · {c.lines.map((l) => `${l.item_name} ${formatQty(l.qty_sent_site)}`).join(', ')} ·{' '}
                            {c.status === 'Dispatched' ? 'On its way' : c.status ?? 'Received'}
                          </span>
                          <span className="flex items-center gap-1.5">
                            <ChallanEditButton challan={c} />
                            <DeleteEntryButton kind="challan" record={c as unknown as { id: string } & Record<string, unknown>} />
                          </span>
                          <PendingChallanEdit challan={c} />
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-slate-500 dark:text-slate-400">
                    To take a challan off, use Change and tick Cancel: it goes to the Director for approval.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="text-xs">
            <label htmlFor="po-edit-terms" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Terms, conditions &amp; notes <span className="font-normal text-slate-500">(printed on the PO)</span>
            </label>
            <textarea
              id="po-edit-terms"
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
              rows={4}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
            />
            {terms.trim() !== standardTerms(allItems, isStorePurchase(po)) && (
              <button type="button" onClick={() => setTerms(standardTerms(allItems, isStorePurchase(po)))} className="mt-1 font-semibold text-teal-700 dark:text-teal-400 hover:underline">
                Use the standard terms
              </button>
            )}
          </div>

          {poTakesVehicleNumber({ items: allItems }) && (
            <div className="text-xs">
              <VehicleNumberField value={vehicleNumber} onChange={setVehicleNumber} showProblem={triedSave} />
            </div>
          )}

          {/* Mandatory Reason */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Revision Reason * <span className="font-normal text-slate-400">(Audited &amp; stamped on PDF)</span>
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Mill price escalation per JSPL price circular dated Nov 24"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              required
            />
          </div>

          {/* Diff View Preview */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
            <span className="text-xs font-bold text-slate-500 block">
              Financial Diff &amp; Threshold Check
            </span>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">Previous Total:</span>
              <span className="font-semibold">{formatINR(po.grand_total)}</span>
            </div>
            <div className="flex items-center justify-between text-xs border-t border-slate-200 dark:border-slate-800 pt-1">
              <span className="text-slate-700 dark:text-slate-200 font-bold">New Revised Total:</span>
              <span className="text-sm font-bold text-teal-600 dark:text-teal-400">
                {linesIncomplete ? 'Not worked out yet' : formatINR(newGrandTotal)}
              </span>
            </div>
            {linesIncomplete && (
              <p role="status" data-testid="po-edit-lines-incomplete" className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                {linesIncomplete}
              </p>
            )}
            {!linesIncomplete && percentageIncrease !== 0 && (
              <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                <span>Value Delta (vs approved total):</span>
                <span className={`font-bold ${percentageIncrease > 0 ? 'text-amber-500' : 'text-emerald-500'}`}>
                  {percentageIncrease > 0 ? `+${percentageIncrease.toFixed(1)}%` : `${percentageIncrease.toFixed(1)}%`}
                </span>
              </div>
            )}

            {!linesIncomplete && willTriggerReapproval && (
              <div className="mt-2 p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
                <span>
                  <strong>Threshold Exceeded:</strong> Total value increase exceeds {threshold}%. This edit will re-trigger Director Approval before dispatch.
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              onClick={requestClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 shadow-md transition-all active:scale-95"
            >
              {isSubmitting ? 'Saving Revision...' : `Save Revision ${(po.revision_number || 0) + 1}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

