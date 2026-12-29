'use client';

import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, ChevronDown, Clock, FileSpreadsheet, Receipt, Store, Truck, User, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { sayStore } from '@/lib/store-purchase-hindi';
import { confirmDiscard } from '@/lib/modal-stack';
import { asksBillingCompany, billingCompanies } from '@/lib/billing-company';
import { getPOMaterialScope } from '@/lib/access-scope';
import { isCategoryInMaterials } from '@/lib/material-types';
import { advanceDetailsInput } from '@/lib/advance-record';
import { canAddParty, creditorOwnerFor, creditorOwners } from '@/lib/party-add';
import { itemHeadsOf, partiesOf } from '@/lib/item-heads';
import { STORE_SHORT, type StoreId } from '@/lib/head-office-stock';
import { chosenNotLowest, cleanQuotes, quotesNeeded, quotesThreshold } from '@/lib/po-quotes';
import { chargesToSave, poTotalsFields } from '@/lib/po-charges';
import { emptyPOLine, withGstInRate, withLineChange } from '@/lib/po-lines';
import { unitsFrom } from '@/lib/po-units';
import { mayBackDate, poDateWindow } from '@/lib/step-dates';
import { formatQty } from '@/lib/amounts';
import { formatDate, formatINR, playChime, todayDateKey } from '@/lib/utils';
import { draftAdvanceAsk, draftIssues, draftTerms, draftTotals, issuesSummary, newDraft, STORE_TERMS, type DraftIssue, type PODraft } from '@/lib/po-drafts';
import {
  PURCHASE_STORES,
  siteOfStore,
  storeBuyer,
  storeDelivery,
  storeItemUnit,
  storeMaterialProblem,
  storeNameOf,
  withStoreMaterials,
  type StoreDelivery,
} from '@/lib/store-purchase';
import { headsOf } from '@/lib/purchase-team';
import { isTransportAccount, keepsStore, storeOfAccount } from '@/lib/transport-dept';
import type { POLineItem, PurchaseOrder } from '@/types';
import { DateField } from '@/components/common/DateField';
import { AddPartyModal } from './AddPartyModal';
import { MissingRing } from './POCreateForm';
import { POChargesEditor, POTotalsRows } from './POChargesEditor';
import { POLinesEditor } from './POLinesEditor';
import { POPartyPick } from './POPartyPick';
import { POPartyTerms } from './POPartyTerms';
import { POQuotesEditor } from './POQuotesEditor';

/** What is typed, kept for this session when Escape or the phone's Back closes the form, as on the other PO form. */
interface KeptStorePurchase {
  store: StoreId;
  delivery: StoreDelivery;
  draft: PODraft;
  headId: string;
}
let kept: KeptStorePurchase | null = null;
const keep = (form: KeptStorePurchase | null) => {
  kept = form;
};
export const keptStorePurchase = (): boolean => kept !== null;

const typedIn = (d: PODraft) =>
  Boolean(d.vendorId || d.deliveryDate || d.remarks.trim() || d.quotes.length || d.lineItems.some((l) => l.item_name.trim() || l.quantity > 0 || l.rate > 0));

/** The parts of the form folded under "More details": opened by themselves when something in them must be put right. */
const DETAIL_FIELDS: DraftIssue['field'][] = ['charges', 'deliveryDate', 'advance', 'quotes', 'other'];

const CARD = 'p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3';
const HEADING = 'font-bold text-slate-100 text-sm';
const BOX = 'w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold';

/**
 * "Purchase for Store" (Karan, 27 Dec): goods to keep in our own store, which no site has asked for. The store comes in
 * place of the site, its incharge in place of the site's, and the items and quantities are typed straight in. It goes to
 * the Director, and is issued once approved (Sunny, 27 Dec).
 */
export function StorePurchaseForm({ onCancel: cancel, onBack: back, onOpenPO }: { onCancel: () => void; onBack: () => void; onOpenPO: (poId: string) => void }) {
  const { currentUser } = useAuth();
  const { t, language } = useLanguage();
  const say = sayStore(language);
  const users = dbStore.getUsers();
  const account = users.find((u) => u.id === currentUser.id) ?? currentUser;
  const isDirector = currentUser.role === 'director';
  const vendors = dbStore.getVendors();
  const items = dbStore.getItems();
  const sites = dbStore.getSites();
  const allPOs = dbStore.getPOs();
  const settings = dbStore.getAppSettings();
  const deliveryFor = (id: StoreId) => storeDelivery(id, { pos: allPOs, users, sites });

  const [store, setStore] = useState<StoreId>(() => {
    if (kept) return kept.store;
    const own = storeOfAccount(account);
    return own && keepsStore(account, own) ? own : 'Main';
  });
  const [delivery, setDelivery] = useState<StoreDelivery>(() => kept?.delivery ?? deliveryFor(store));
  const [draft, setDraft] = useState<PODraft>(() => kept?.draft ?? newDraft('store', { challanRequired: false, terms: STORE_TERMS }));
  // An associate of several Purchase Heads says whose purchase this is (Sunny, 29 Dec)
  const [headId, setHeadId] = useState(kept?.headId ?? '');
  // The incharge shows as filled in, to be changed only when it is not right; with nobody known, the boxes are open
  const [changingDelivery, setChangingDelivery] = useState(false);
  const deliveryOpen = changingDelivery || !delivery.incharge.trim();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [billingCompanyId, setBillingCompanyId] = useState('');
  const [poDate, setPoDate] = useState(() => todayDateKey());
  const [addingParty, setAddingParty] = useState(false);
  const [tried, setTried] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [done, setDone] = useState<PurchaseOrder | null>(null);

  useEffect(() => {
    if (!done) keep(typedIn(draft) ? { store, delivery, draft, headId } : null);
  }, [store, delivery, draft, headId, done]);

  const leave = (go: () => void) => () =>
    confirmDiscard(!done && typedIn(draft) ? say('Discard this store purchase?') : null, () => {
      keep(null);
      go();
    });

  const update = (patch: Partial<PODraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setErrorMsg('');
  };
  const pickStore = (id: StoreId) => {
    setStore(id);
    setDelivery(deliveryFor(id));
    setChangingDelivery(false);
    setErrorMsg('');
  };

  // The items to offer: what the store already holds, then the item list, within what this account buys
  const scope = keepsStore(account, store) ? null : getPOMaterialScope(account);
  const stock = dbStore.getHeadOfficeStock().filter((s) => s.store === store);
  const suggestions = unitsFrom([
    ...stock.map((s) => s.item),
    ...items.filter((it) => it.is_active !== false && (!scope || isCategoryInMaterials(it.category, scope))).map((it) => it.name),
  ]);
  const units = unitsFrom([...dbStore.getUnits(), ...stock.map((s) => s.unit)]);

  const lines = draft.lineItems;
  const gstPicked = new Set(draft.gstPicked);
  const changeLine = (index: number, field: keyof POLineItem, value: unknown) =>
    update({
      lineItems: lines.map((line, i) => {
        if (i !== index) return line;
        const next = withLineChange(line, field, value);
        // An item we know comes with the unit it is kept in, so its stock is counted in one unit
        const unit = field === 'item_name' && !next.unit ? storeItemUnit(next.item_name, stock, items) : undefined;
        return unit ? { ...next, unit } : next;
      }),
      ...(field === 'gst_percent' && !gstPicked.has(lines[index].id) ? { gstPicked: [...draft.gstPicked, lines[index].id] } : {}),
    });
  const { totals } = draftTotals(draft);
  const teamHeads = currentUser.role === 'purchaser' && !isTransportAccount(account) ? headsOf(account, users) : [];
  const buyer = storeBuyer(account, users, withStoreMaterials(lines.filter((l) => l.item_name.trim()), store, items).map((l) => l.category), headId);

  // A Purchase Head's own parties first, as on their other POs; every party is one tap away
  const own = currentUser.role === 'purchase_head' ? partiesOf(vendors, account.name, { heads: itemHeadsOf(account), people: users.map((u) => u.name) }) : [];
  const ownList = own.length > 0 && !draft.showAllVendors;
  const query = draft.vendorSearch.trim().toLowerCase();
  const shown = (ownList ? own : vendors).filter((v) => !query || [v.name, v.assigned_owner, v.category].some((text) => (text ?? '').toLowerCase().includes(query)));
  const vendor = vendors.find((v) => v.id === draft.vendorId);

  const issues = tried
    ? draftIssues(draft, {
        vendorExists: (id) => vendors.some((v) => v.id === id),
        needsMaterial: false,
        poDate,
        quoteSettings: settings,
        vendorName: (id) => vendors.find((v) => v.id === id)?.name ?? '',
      })
    : [];
  const issueOf = (field: DraftIssue['field']) => issues.find((i) => i.field === field);
  const inchargeMissing = tried && !delivery.incharge.trim();
  const companyMissing = tried && asksBillingCompany(settings) && !billingCompanyId;
  const summary = [
    ...(inchargeMissing ? [say('Store incharge name missing')] : []),
    ...(companyMissing ? [say('Company billed missing')] : []),
    ...issuesSummary([issues]).map((s) => s.text),
  ];
  const showDetails = detailsOpen || issues.some((i) => DETAIL_FIELDS.includes(i.field)) || quotesNeeded(totals.grandTotal, settings);

  const goToFirstIssue = () =>
    setTimeout(() => {
      const first = document.querySelector<HTMLElement>('[data-testid="store-purchase-form"] [data-po-invalid]');
      first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const box = first?.matches('input, select, textarea') ? first : first?.querySelector<HTMLElement>('[aria-invalid="true"], input, select, textarea');
      box?.focus({ preventScroll: true });
    }, 60);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setTried(true);
    const wrong = draftIssues(draft, {
      vendorExists: (id) => vendors.some((v) => v.id === id),
      needsMaterial: false,
      poDate,
      quoteSettings: settings,
      vendorName: (id) => vendors.find((v) => v.id === id)?.name ?? '',
    });
    if (wrong.length > 0 || !delivery.incharge.trim() || !vendor || (asksBillingCompany(settings) && !billingCompanyId)) {
      goToFirstIssue();
      return;
    }
    const orderLines = withStoreMaterials(draft.lineItems, store, items);
    const notTheirs = storeMaterialProblem(orderLines, store, account);
    if (notTheirs) {
      setErrorMsg(notTheirs);
      return;
    }
    const site = siteOfStore(store, sites);
    if (!site) {
      setErrorMsg('Head Office is not in the list of sites, so the store has nowhere to be kept under. Ask the Director to add it.');
      return;
    }
    const charges = chargesToSave(draft.charges);
    const { fields } = poTotalsFields(orderLines, charges);
    const quotes = cleanQuotes(draft.quotes);
    try {
      const [po] = dbStore.createPOSet(
        [
          {
            requirement_id: '',
            stock_store: store,
            is_inhouse_store: true,
            challan_required: false,
            ...(buyer ? { purchase_person_id: buyer.id, purchase_person_name: buyer.name } : {}),
            site_id: site.id,
            site_name: site.name,
            site_address: delivery.address.trim(),
            site_incharge_name: delivery.incharge.trim(),
            site_incharge_mobile: delivery.mobile.trim(),
            ...(billingCompanyId ? { billing_company_id: billingCompanyId } : {}),
            vendor_id: vendor.id,
            vendor_name: vendor.name,
            vendor_gstin: vendor.gstin,
            vendor_phone: vendor.phone,
            vendor_address: vendor.address,
            items: orderLines,
            charges,
            ...fields,
            advance_amount_paid: 0,
            balance_payable: fields.grand_total,
            delivery_date: draft.deliveryDate,
            ...(quotes.length ? { quotes } : {}),
            ...(draft.quoteReason.trim() && chosenNotLowest(vendor.name, fields.grand_total, quotes) ? { quote_choice_reason: draft.quoteReason.trim() } : {}),
            terms_and_conditions: draftTerms({ terms: draft.terms, lineItems: orderLines }),
            remarks: draft.remarks,
            // The store decides: waiting for a Director, or issued when a Director raises it
            status: 'Pending Approval',
            created_by_id: currentUser.id,
            created_by_name: currentUser.name,
            ...(poDate !== todayDateKey() ? { po_date: poDate } : {}),
          },
        ],
        currentUser.name,
        currentUser.role
      );
      const advance = draftAdvanceAsk(draft);
      if (advance) dbStore.recordPOAdvance(po.id, { ...advance, ...advanceDetailsInput(draft.advanceDetails) }, { id: currentUser.id, name: currentUser.name, role: currentUser.role });
      playChime('success');
      keep(null);
      setDone(po);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'The purchase could not be saved.');
    }
  };

  const startAgain = () => {
    keep(null);
    setDraft(newDraft('store', { challanRequired: false, terms: STORE_TERMS }));
    setHeadId('');
    setTried(false);
    setDetailsOpen(false);
    setPoDate(todayDateKey());
    setDone(null);
  };

  if (done) return <StorePurchaseSent po={done} onOpenPO={() => onOpenPO(done.id)} onAgain={startAgain} />;

  const dates = poDateWindow(mayBackDate(currentUser, settings), undefined);
  const directors = dbStore.getDirectorChoices();

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xl space-y-5 text-slate-100">
      {addingParty && (
        <AddPartyModal
          owner={creditorOwnerFor(teamHeads.length > 1 && buyer ? { ...buyer, role: 'purchase_head' } : currentUser, users, creditorOwners(vendors))}
          onAdded={(added) => {
            update({ vendorId: added.id, vendorSearch: '', showAllVendors: true });
            setAddingParty(false);
          }}
          onClose={() => setAddingParty(false)}
        />
      )}

      <div className="flex items-center gap-3 pb-4 border-b border-slate-800">
        <button type="button" onClick={leave(back)} aria-label={say('Back')} className="w-10 h-10 shrink-0 rounded-xl border border-slate-700 flex items-center justify-center text-slate-300 hover:text-white">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-bold text-slate-100">{say('Purchase for Store')}</h2>
          <p className="text-xs text-slate-400">{say('No requirement, no site')}</p>
        </div>
        <button type="button" onClick={leave(cancel)} aria-label={say('Close')} className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-slate-800 text-slate-400 hover:text-white">
          <X className="w-5 h-5" />
        </button>
      </div>

      <form onSubmit={submit} noValidate className="space-y-4 text-xs min-w-0" data-testid="store-purchase-form">
        {summary.length > 0 && (
          <div role="alert" className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 space-y-1.5" data-testid="store-missing-summary">
            <p className="font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {summary.length === 1 ? say('One thing is missing: fix the box in red.') : say('{n} things are missing: fix the boxes in red.', { n: summary.length })}
            </p>
            <ul className="space-y-0.5 pl-6 list-disc">
              {summary.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        )}

        <section className={CARD}>
          <h3 className={HEADING} id="store-pick">
            {say('1. Which store? *')}
          </h3>
          <div role="radiogroup" aria-labelledby="store-pick" className="grid gap-2 sm:grid-cols-3">
            {PURCHASE_STORES.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={store === id}
                onClick={() => pickStore(id)}
                data-testid={`store-pick-${id}`}
                className={`min-h-[48px] px-3 rounded-xl border-2 flex items-center gap-2.5 text-left text-sm font-bold ${
                  store === id ? 'border-teal-500 bg-teal-500/10 text-slate-100' : 'border-slate-800 bg-slate-900 text-slate-300'
                }`}
              >
                <span className={`w-5 h-5 rounded-full shrink-0 ${store === id ? 'border-[6px] border-teal-500' : 'border-2 border-slate-500'}`} aria-hidden="true" />
                {say(STORE_SHORT[id])}
              </button>
            ))}
          </div>
          {deliveryOpen ? (
            <div className="grid sm:grid-cols-2 gap-3" data-testid="store-delivery-boxes">
              <div>
                <label htmlFor="store-incharge" className="block text-slate-400 mb-1">
                  {say('Store incharge')} *
                </label>
                <input
                  id="store-incharge"
                  value={delivery.incharge}
                  onChange={(e) => {
                    setChangingDelivery(true);
                    setDelivery({ ...delivery, incharge: e.target.value });
                  }}
                  data-po-invalid={inchargeMissing || undefined}
                  aria-invalid={inchargeMissing || undefined}
                  className={`${BOX} ${inchargeMissing ? '!border-rose-500 ring-2 ring-rose-500/60' : ''}`}
                />
              </div>
              <div>
                <label htmlFor="store-mobile" className="block text-slate-400 mb-1">
                  {say('Mobile (optional)')}
                </label>
                <input id="store-mobile" type="tel" inputMode="tel" value={delivery.mobile} onChange={(e) => setDelivery({ ...delivery, mobile: e.target.value })} className={BOX} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="store-address" className="block text-slate-400 mb-1">
                  {say('Deliver to (address)')}
                </label>
                <input id="store-address" value={delivery.address} onChange={(e) => setDelivery({ ...delivery, address: e.target.value })} className={BOX} />
              </div>
              <p className="sm:col-span-2 text-slate-400">{say('The next purchase for this store starts with what you enter here.')}</p>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center gap-3" data-testid="store-delivery">
              <span className="w-10 h-10 rounded-full bg-teal-500/15 text-teal-400 flex items-center justify-center shrink-0">
                <User className="w-5 h-5" aria-hidden="true" />
              </span>
              <div className="flex-1 min-w-0">
                <span className="block text-slate-400">{say('Store incharge')}</span>
                <strong className="block text-sm text-slate-100">
                  {delivery.incharge}
                  {delivery.mobile ? `, ${delivery.mobile}` : ''}
                </strong>
                <span className="block text-slate-400">{say('Deliver to: {address}', { address: delivery.address || say('no address yet') })}</span>
              </div>
              <button type="button" onClick={() => setChangingDelivery(true)} className="min-h-[40px] px-2 text-sm font-bold text-teal-700 dark:text-teal-300 hover:underline">
                {say('Change')}
              </button>
            </div>
          )}
          {teamHeads.length > 1 && (
            <div>
              <label htmlFor="store-head" className="block text-slate-400 mb-1">
                {say('For which Purchase Head?')}
              </label>
              <select id="store-head" value={buyer?.id ?? ''} onChange={(e) => setHeadId(e.target.value)} className={BOX} data-testid="store-head">
                {teamHeads.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </section>

        <section className={CARD}>
          <h3 className={HEADING}>{say('2. What to buy *')}</h3>
          <POLinesEditor
            lines={lines}
            onChange={changeLine}
            onGstInRate={(index, included) => update({ lineItems: lines.map((line, i) => (i === index ? withGstInRate(line, included) : line)) })}
            onRemove={(index) => lines.length > 1 && update({ lineItems: lines.filter((_, i) => i !== index) })}
            units={units}
            suggestions={suggestions}
            vendorId={draft.vendorId}
            allPOs={allPOs}
            itemsMaster={items}
            gstPicked={gstPicked}
            addLineLabel={say('Add item')}
            onAdd={() => update({ lineItems: [...lines, emptyPOLine(`item-${Date.now()}`)] })}
            rateLabel={t('base_rate')}
            gstLabel={t('gst_percent')}
            lineProblems={new Map(issues.filter((i) => i.field === 'line' && i.line !== undefined).map((i) => [i.line!, i.lineFields ?? []]))}
          />
          {issues
            .filter((i) => i.field === 'line' && i.line === undefined)
            .map((i) => (
              <p key={i.message} role="alert" data-po-invalid className="font-bold text-rose-400">
                {i.message}
              </p>
            ))}
          <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5">
            <POTotalsRows totals={totals} variant="cart" grandTotalLabel={t('grand_total')} />
          </div>
        </section>

        <MissingRing issue={issueOf('vendor')}>
          <POPartyPick
            heading={say('3. From whom *')}
            vendorId={draft.vendorId}
            onPick={(id) => update({ vendorId: id })}
            onAdd={() => setAddingParty(true)}
            mayAdd={canAddParty(currentUser)}
            addLabel={t('add_new_vendor')}
            partyLabel={t('vendor_party')}
            shown={shown}
            ownList={ownList}
            search={draft.vendorSearch}
            onSearch={(q) => update({ vendorSearch: q })}
            toggleLabel={own.length > 0 ? (ownList ? say('Your {n} parties • Show all {all}', { n: own.length, all: vendors.length }) : say('All {all} parties • Only yours ({n})', { n: own.length, all: vendors.length })) : undefined}
            onToggle={() => update({ showAllVendors: !draft.showAllVendors })}
            selected={vendor}
          />
        </MissingRing>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="store-po-date" className="block text-slate-400 mb-1">
              {say('PO date')}
            </label>
            <DateField id="store-po-date" value={poDate} min={dates.min} max={dates.max} onChange={(v) => setPoDate(v || todayDateKey())} className={BOX} />
            <p className="mt-1 text-slate-400">{dates.min ? say('{date} to today', { date: formatDate(dates.min) }) : say('Any day up to today')}</p>
          </div>
          {asksBillingCompany(settings) && (
            <div>
              <label htmlFor="store-company" className="block text-slate-400 mb-1">
                {say('Bill to (company) *')}
              </label>
              <select
                id="store-company"
                value={billingCompanyId}
                onChange={(e) => setBillingCompanyId(e.target.value)}
                data-po-invalid={companyMissing || undefined}
                aria-invalid={companyMissing || undefined}
                className={`${BOX} ${companyMissing ? '!border-rose-500 ring-2 ring-rose-500/60' : ''}`}
              >
                <option value="">{say('Choose the company the vendor bills')}</option>
                {billingCompanies(settings).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <section className="rounded-2xl border border-slate-800">
          <button
            type="button"
            aria-expanded={showDetails}
            onClick={() => setDetailsOpen(!showDetails)}
            data-testid="store-more-details"
            className="w-full min-h-[48px] px-3.5 flex items-center justify-between gap-2 text-left"
          >
            <span>
              <span className="block text-sm font-bold text-slate-100">{say('More details (optional)')}</span>
              <span className="block text-slate-400">{say('Delivery date, freight, quotes, advance, terms')}</span>
            </span>
            <ChevronDown className={`w-5 h-5 text-teal-400 shrink-0 transition-transform ${showDetails ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {showDetails && (
            <div className="p-3.5 pt-0 space-y-4">
              <POChargesEditor
                rows={draft.charges}
                onChange={(charges) => update({ charges })}
                gstPicked={gstPicked}
                onGstPicked={(id) => update({ gstPicked: [...new Set([...draft.gstPicked, id])] })}
                variant="cart"
              />
              <POQuotesEditor
                quotes={draft.quotes}
                reason={draft.quoteReason}
                onChange={update}
                chosenName={vendor?.name ?? ''}
                grandTotal={totals.grandTotal}
                needed={quotesNeeded(totals.grandTotal, settings)}
                threshold={quotesThreshold(settings)}
              />
              <POPartyTerms
                draft={draft}
                update={update}
                grandTotal={totals.grandTotal}
                inhouse
                labels={{ deliveryDate: t('delivery_date'), terms: t('terms_conditions') }}
                poDate={poDate}
                directors={directors}
                ownDirectorKey={isDirector ? (directors.find((d) => d.userId === currentUser.id)?.key ?? '') : ''}
                siteName={STORE_SHORT[store]}
                deliveryIssue={issueOf('deliveryDate')?.message}
              />
              {(['charges', 'advance', 'quotes', 'other'] as const).map((field) => {
                const issue = issueOf(field);
                return issue ? (
                  <p key={field} role="alert" data-po-invalid className="font-bold text-rose-400">
                    {issue.message}
                  </p>
                ) : null;
              })}
            </div>
          )}
        </section>

        {errorMsg && (
          <p role="alert" className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            {errorMsg}
          </p>
        )}

        <button
          type="submit"
          className="w-full min-h-[52px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-base shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 active:scale-95 transition-all"
        >
          <FileSpreadsheet className="w-5 h-5" aria-hidden="true" />
          {isDirector ? say('Issue purchase order') : say('Send for approval')}
        </button>
      </form>
    </div>
  );
}

/** What was sent, and what happens to it next. */
function StorePurchaseSent({ po, onOpenPO, onAgain }: { po: PurchaseOrder; onOpenPO: () => void; onAgain: () => void }) {
  const say = sayStore(useLanguage().language);
  const waiting = po.status === 'Pending Approval';
  const store = say(storeNameOf(po));
  const steps = [
    ...(waiting ? [{ icon: CheckCircle2, title: say('Director approves'), text: say('The PO is then issued.') }] : []),
    { icon: Truck, title: say('{name} receives the goods', { name: po.site_incharge_name }), text: say('With "Receive into stock" on the PO. No challan.') },
    { icon: Store, title: say('Stock goes up in {store}', { store }), text: say('By the quantity received.') },
    { icon: Receipt, title: say('Bill, then payment'), text: say('Same as every other PO.') },
  ];
  const Head = waiting ? Clock : CheckCircle2;
  return (
    <div className="bg-surface border border-line rounded-3xl p-4 sm:p-6 shadow-sm space-y-5 text-sm text-slate-900 dark:text-slate-100" data-testid="store-purchase-sent">
      <div role="status" className="space-y-2">
        <span className={`w-12 h-12 rounded-full flex items-center justify-center ${waiting ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'}`}>
          <Head className="w-6 h-6" aria-hidden="true" />
        </span>
        <h2 className="text-xl font-black">{waiting ? say('Sent to the Director') : say('PO issued')}</h2>
        <p className="text-slate-600 dark:text-slate-300">
          {say(po.items.length === 1 ? '{po} for {store}: 1 item from {party}, {total}.' : '{po} for {store}: {n} items from {party}, {total}.', {
            po: po.po_number,
            store,
            n: po.items.length,
            party: po.vendor_name,
            total: formatINR(po.grand_total),
          })}
          {waiting ? ` ${say('Send it to the party only after approval.')}` : ''}
        </p>
      </div>
      <section className="space-y-2">
        <h3 className="font-bold">{say('Items in this PO')}</h3>
        <ul className="rounded-xl border border-line divide-y divide-line">
          {po.items.map((l) => (
            <li key={l.id} className="px-3 py-2.5 flex justify-between gap-3">
              <span>{l.item_name}</span>
              <strong className="whitespace-nowrap">
                {formatQty(l.quantity)} {l.unit}
              </strong>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-3">
        <h3 className="font-bold">{say('What happens next')}</h3>
        <ol className="space-y-3">
          {steps.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex gap-3">
              <span className="w-9 h-9 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                <Icon className="w-5 h-5" aria-hidden="true" />
              </span>
              <span>
                <strong className="block">{title}</strong>
                <span className="text-slate-600 dark:text-slate-300">{text}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
      <div className="grid sm:grid-cols-2 gap-2.5">
        <button type="button" onClick={onOpenPO} className="min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black">
          {say('See this PO')}
        </button>
        <button type="button" onClick={onAgain} className="min-h-[48px] rounded-xl border border-line font-bold">
          {say('New store purchase')}
        </button>
      </div>
    </div>
  );
}
