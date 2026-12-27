'use client';

import { asksBillingCompany, billingCompanies } from '@/lib/billing-company';
import type { VehicleRestLine } from '@/lib/stock-issue';
import { POQuotesEditor } from './POQuotesEditor';
import { chosenNotLowest, cleanQuotes, quotesNeeded, quotesThreshold } from '@/lib/po-quotes';
import React, { useEffect, useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { confirmDiscard } from '@/lib/modal-stack';
import { DateField } from '@/components/common/DateField';
import { mayBackDate, poDateWindow, stepBeforePODate } from '@/lib/step-dates';
import { sortAZ } from '@/lib/sort-az';
import { canAddParty, creditorOwnerFor, creditorOwners, findSameParty, tidyPartyName } from '@/lib/party-add';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import type { SiteRequirement, POLineItem, PurchaseOrder, UserProfile } from '@/types';
import { formatINR, formatDate, playChime, todayDateKey } from '@/lib/utils';
import { storeIncharge, storeKeepers, storeMaterialChoices, storePlaceName, storePurchaseSite, storeStartMaterial } from '@/lib/store-purchase';
import { keepsStore } from '@/lib/stock-rights';
import { canCreatePOForCategory, canCreatePOForRequirement } from '@/lib/access-scope';
import { requirementReference } from '@/lib/requirement-reference';
import { poTakesVehicleNumber } from '@/lib/diesel-po';
import { VehicleNumberField } from './VehicleNumberField';
import { useLightbox } from '@/context/LightboxContext';
import { FileSpreadsheet, Minus, Plus, X, AlertCircle, Loader2, ClipboardList, Banknote, ImageOff, Maximize2, Mic, Columns2 } from 'lucide-react';
import { ZoomPanImage } from '@/components/ui/ZoomPanImage';
import confetti from 'canvas-confetti';
import { requirementDateOf } from '@/lib/requirement-date';
import { subtractMoney } from '@/lib/amounts';
import { emptyPOLine, withGstInRate, withLineChange } from '@/lib/po-lines';
import { chargesToSave, poTotalsFields } from '@/lib/po-charges';
import { POChargesEditor, POTotalsRows } from './POChargesEditor';
import { isForPurchasePerson, requirementSubject } from '@/lib/purchase-person';
import { SHEET_HEADS, isPartyOf, itemHeadsOf, materialChoicesFor, miscellaneousOf, partiesOf } from '@/lib/item-heads';
import { isCategoryInMaterials } from '@/lib/material-types';
import { isTDOwnRequirement, mayOrderWithoutRequirement } from '@/lib/transport-dept';
import { STORES, STORE_NAME, STORE_SHORT, stockItemKey, type StoreId } from '@/lib/head-office-stock';
import {
  MAX_PARTIES,
  MIN_PARTIES,
  type PODraft,
  draftAdvanceAsk,
  draftHasWork,
  draftIssues,
  draftProblem,
  draftTerms,
  draftTotals,
  firstDraftProblem,
  issuesSummary,
  type DraftIssue,
  newDraft,
  repeatedParties,
  resizeDrafts,
  withMaterial,
} from '@/lib/po-drafts';
import { POLinesEditor } from './POLinesEditor';
import { POMaterialPick, POPartyPick } from './POPartyPick';
import { POPartyTerms } from './POPartyTerms';
import { buysOnlyDiesel } from '@/lib/diesel-buyer';
import { advanceDetailsInput } from '@/lib/advance-record';
import { referenceWord } from '@/lib/payment-reference';

/** With no purchase person account for a requirement: the client's material types and one Miscellaneous. */
const FALLBACK_CHOICES = [...SHEET_HEADS, { value: 'Miscellaneous', label: 'Miscellaneous' }];

/** Against a requirement, for our own store, or (old entries) for a site with no requirement behind it. */
type POFlowMode = 'requirement' | 'inhouse' | 'direct';

interface POCreateFormProps {
  sourceRequirement?: SiteRequirement | null;
  /** "Raise PO for the rest" of one vehicle (Karan, 17 Dec): the PO starts with that vehicle's lines only. */
  vehicleRest?: { requirementId: string; lines: VehicleRestLine[] } | null;
  /** The POs just raised: issued, or waiting for approval, as the store decided. */
  onSuccess?: (created: PurchaseOrder[]) => void;
  onCancel?: () => void;
}

/**
 * The PO being typed, kept when the form is closed by Escape or the phone's Back (enhancement 10): reopening the form
 * for the same requirement brings it back as it was. An issued PO, Cancel or "Start again" forgets it. Kept in memory
 * only, for this session.
 */
interface KeptPOForm {
  key: string;
  poFlowMode: POFlowMode;
  storeId: StoreId | '';
  selectedReqId: string;
  drafts: PODraft[];
  active: number;
  partyMode: 'single' | 'multiple';
}
let keptPOForm: KeptPOForm | null = null;
const keepPOForm = (form: KeptPOForm | null) => {
  keptPOForm = form;
};
const keptPOFormFor = (key: string) => (keptPOForm && keptPOForm.key === key ? keptPOForm : null);

/** Whether a draft has anything typed beyond what the form starts with. */
const draftTyped = (d: PODraft) =>
  Boolean(d.vendorId || d.deliveryDate || d.remarks.trim() || (d.quotes ?? []).length || d.lineItems.some((l) => (l.rate || 0) > 0));

/** A part of the PO that is missing after a refused submit: red, with what is wrong beside it (client 15 Dec, item 8). */
function MissingRing({ issue, children }: { issue?: DraftIssue; children: React.ReactNode }) {
  if (!issue) return <>{children}</>;
  return (
    <div data-po-invalid className="rounded-2xl ring-2 ring-rose-500 space-y-1">
      {children}
      <p role="alert" className="px-3.5 pb-2 text-xs font-bold text-rose-500">
        {issue.message.charAt(0).toUpperCase() + issue.message.slice(1)}
      </p>
    </div>
  );
}

export function POCreateForm({ sourceRequirement: requestedRequirement, vehicleRest, onSuccess, onCancel: cancel }: POCreateFormProps) {
  // A vehicle's rest is its own form: a PO kept for the whole requirement does not come back over it
  const formKey = `${requestedRequirement?.id ?? 'any'}${vehicleRest?.lines[0] ? `:${vehicleRest.lines[0].for_vehicle_id ?? 'general'}` : ''}`;
  const [kept] = useState(() => keptPOFormFor(formKey));
  const [restored, setRestored] = useState(Boolean(kept));
  // Cancel forgets what was typed, so it asks first (client 15 Dec, item 5); Escape and Back keep it (see keptPOForm)
  const onCancel = cancel
    ? () => {
        const typed = keptPOFormFor(formKey)?.drafts.filter(draftTyped).length ?? 0;
        confirmDiscard(typed > 0 ? (typed === 1 ? 'Discard this PO?' : `Discard ${typed} POs?`) : null, () => {
          keepPOForm(null);
          cancel();
        });
      }
    : undefined;
  const { currentUser } = useAuth();
  // The person who buys only diesel is never asked about a challan (Karan, 25 Dec)
  const noChallan = buysOnlyDiesel(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser);
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();

  const sites = dbStore.getSites();
  const vendors = dbStore.getVendors();
  const allPOs = dbStore.getPOs();
  const itemsMaster = dbStore.getItems();
  const units = dbStore.getUnits();
  const allRequirements = dbStore.getRequirements();
  // A Purchase Head orders only the requirements sent to them (or, for older ones, their materials)
  const approvedRequirements = allRequirements.filter(
    (r) => r.status === 'Approved' && canCreatePOForRequirement(r, currentUser)
  );
  const sourceRequirement =
    requestedRequirement && canCreatePOForRequirement(requestedRequirement, currentUser) ? requestedRequirement : null;
  // "Purchase for Store" (Karan, 27 Dec): any material, a Purchase Head's own ones where they are set
  const storeMaterials = storeMaterialChoices(currentUser);
  // Old entries have no requirement: the Director, or an account with full rights, orders any material without one
  const mayOrderDirect = mayOrderWithoutRequirement(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser);
  const nothingToOrder = approvedRequirements.length === 0 && !sourceRequirement && storeMaterials.length === 0 && !mayOrderDirect;
  const advancePayments = dbStore.getAdvancePayments();
  const isDirector = currentUser.role === 'director';
  // Who approved an advance on the PO: a Director recording one is named for themselves; anyone else picks (item 1)
  const directorList = dbStore.getDirectorChoices();
  const ownDirectorKey = isDirector ? (directorList.find((d) => d.userId === currentUser.id)?.key ?? '') : '';

  // PO Mode: against a site's requirement, or for our own store with none
  const [poFlowMode, setPoFlowMode] = useState<POFlowMode>(
    kept?.poFlowMode ?? (sourceRequirement ? 'requirement' : approvedRequirements.length > 0 ? 'requirement' : storeMaterials.length > 0 ? 'inhouse' : 'direct')
  );
  // The store being bought for: whoever keeps one starts with theirs, anyone else picks
  const account = dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser;
  const [storeId, setStoreId] = useState<StoreId | ''>(kept?.storeId ?? STORES.find((s) => keepsStore(s, account)) ?? '');
  const forStore = poFlowMode === 'inhouse';
  const inchargeOfStore = (store: StoreId | '') => (store ? storeIncharge(store, dbStore.getUsers(), allPOs) : { name: '', mobile: '' });
  // The requirement photo beside the form (on a phone, pinned above it), to type the PO while reading the slip
  const [photoBeside, setPhotoBeside] = useState(false);

  // Active requirement selection state (only Purchase Head–approved requirements are eligible for PO)
  const [selectedReqId, setSelectedReqId] = useState<string>(
    kept?.selectedReqId ??
    (sourceRequirement && sourceRequirement.status === 'Approved'
      ? sourceRequirement.id
      : approvedRequirements[0]?.id || '')
  );

  const activeRequirement =
    poFlowMode === 'requirement'
      ? (sourceRequirement && sourceRequirement.id === selectedReqId && sourceRequirement.status === 'Approved'
          ? sourceRequirement
          : approvedRequirements.find((r) => r.id === selectedReqId)) || approvedRequirements[0]
      : undefined;

  // Find linked advance payment for the active requirement if any
  const linkedAdvance = activeRequirement
    ? advancePayments.find((a) => a.requirement_id === activeRequirement.id && a.status === 'Paid')
    : undefined;
  const advanceAmount = linkedAdvance ? linkedAdvance.amount : 0;

  /**
   * The purchase person the PO is for (Changes.pdf 1.1, 2.2, 2.3): the requirement's, else the head of its material.
   * Without an account for either, a Purchase Head orders as themselves and an associate as their head.
   */
  const personFor = (req: SiteRequirement | undefined): UserProfile | undefined => {
    if (!req) return undefined;
    const found = dbStore.getPurchasePersonForRequirement(req);
    if (found) return found;
    if (currentUser.role === 'purchase_head') return currentUser;
    if (currentUser.role === 'purchaser' && currentUser.reports_to_head_id) {
      return dbStore.getUsers().find((u) => u.id === currentUser.reports_to_head_id);
    }
    return undefined;
  };
  const reqPerson = poFlowMode === 'requirement' ? personFor(activeRequirement) : undefined;
  const materialChoices = reqPerson ? materialChoicesFor(reqPerson) : FALLBACK_CHOICES;
  // An older requirement keeps the material it was raised for, when it is one of the choices
  const materialOf = (req: SiteRequirement | undefined, choices = materialChoices): string => {
    const raised = req?.item_category?.split(',')[0]?.trim();
    return raised ? choices.find((c) => isCategoryInMaterials(raised, [c.value]))?.value ?? '' : '';
  };

  // Selected Site (defaults to the requirement's site)
  const initialSite = activeRequirement ? sites.find((s) => s.id === activeRequirement.site_id) || sites[0] : sites[0];
  const [siteId, setSiteId] = useState<string>(initialSite?.id || '');
  const [siteAddress, setSiteAddress] = useState<string>((forStore ? storePurchaseSite(sites).address : initialSite?.address) || '');
  const [inchargeName, setInchargeName] = useState<string>((forStore ? inchargeOfStore(storeId).name : initialSite?.incharge_name) || '');
  const [inchargeMobile, setInchargeMobile] = useState<string>((forStore ? inchargeOfStore(storeId).mobile : initialSite?.incharge_phone) || '');
  const [triedSubmit, setTriedSubmit] = useState(false);
  // The company the vendor bills (Sunny, 23 Dec): asked once the Director lists two or more in Settings
  const [billingCompanyId, setBillingCompanyId] = useState('');
  // The PO's own date, one for every PO of the set (Karan, 21 Dec): any day of this month up to today, like the
  // requirement date; the Director with past dates on, any past day (QA 1112, K1)
  const poDateBackDating = mayBackDate(currentUser, dbStore.getAppSettings());
  const [poDateValue, setPoDateValue] = useState(() => todayDateKey());
  const poDateFor = () => (poDateValue && poDateValue !== todayDateKey() ? poDateValue : undefined);
  // The day the POs are dated: the delivery date cannot be before it (client 11 Dec, item 9)
  const issueDate = poDateFor() ?? todayDateKey();
  const appSettings = dbStore.getAppSettings();
  const draftCheck = {
    vendorExists: (id: string) => vendors.some((v) => v.id === id),
    needsMaterial: true,
    poDate: issueDate,
    quoteSettings: appSettings,
    vendorName: (id: string) => vendors.find((v) => v.id === id)?.name ?? '',
  };

  /**
   * A requirement's lines as PO lines: the name, quantity and unit the site typed, and nothing made up. The rate is
   * left empty for the purchaser (the vendor's last rate for the item shows beside the rate box); a
   * photo or voice requirement gives an empty name and quantity.
   * A T.D requirement already part sent from stock or ordered asks only for what is left of each line (T.D case 3).
   */
  const buildLineItemsForReq = (req: SiteRequirement, material: string): POLineItem[] => {
    // One vehicle's rest, from its tab in Issue from stock: only its lines, each for that vehicle
    if (vehicleRest && vehicleRest.requirementId === req.id && vehicleRest.lines.length > 0) {
      return withMaterial(
        vehicleRest.lines.map((l, idx) => ({
          ...emptyPOLine(`item-${idx + 1}`),
          item_name: l.item_name,
          quantity: l.quantity,
          unit: l.unit,
          for_vehicle_id: l.for_vehicle_id,
          for_vehicle_number: l.for_vehicle_number,
        })),
        material
      );
    }
    // T.D, or a store such as Piyush's that sent part of it from stock: the PO is for what is still wanted (Karan, 17 Dec)
    const forTD = dbStore.isForTD(req);
    const serving = dbStore.getServing(req);
    const partServed = forTD
      ? serving.stockChallans.length > 0 || serving.pos.length > 0
      : serving.stockChallans.some((c) => c.status !== 'Rejected');
    const leftOf = (name: string | undefined) => (partServed ? serving!.lines.find((l) => l.key === stockItemKey(name ?? ''))?.left : undefined);
    const stillWanted = (req.items ?? []).filter((it) => (leftOf(it.item_name) ?? 1) > 0);
    const reqItems = partServed && stillWanted.length > 0 ? stillWanted : req.items;
    const lines: POLineItem[] =
      reqItems && reqItems.length > 0
        ? reqItems.map((it, idx) => {
            const isSteel = it.category === 'Steel' && !!it.steel_details;
            return {
              ...emptyPOLine(`item-${idx + 1}`),
              item_name: it.item_name?.trim() || '',
              specifications: it.specs_or_description?.trim() || '',
              quantity: isSteel ? it.steel_details!.total_ton : (leftOf(it.item_name) ?? it.quantity) || 0,
              unit: isSteel ? 'MT' : it.unit || '',
              ...(it.steel_details ? { steel_breakdown: it.steel_details } : {}),
              ...(it.for_vehicle_id ? { for_vehicle_id: it.for_vehicle_id, for_vehicle_number: it.for_vehicle_number } : {}),
            };
          })
        : [
            {
              ...emptyPOLine('item-1'),
              item_name: req.item_details?.item_name?.trim() || '',
              specifications: req.item_details?.description?.trim() || '',
              quantity: req.steel_details ? req.steel_details.total_ton : req.item_details?.quantity || 0,
              unit: req.steel_details ? 'MT' : req.item_details?.unit || '',
              ...(req.steel_details ? { steel_breakdown: req.steel_details } : {}),
            },
          ];
    return withMaterial(lines, material);
  };

  // The POs being typed: one for a Single PO, one per party for Multiple (Changes.pdf 2.1)
  // T.D's own purchase (client's note, case 4) is received at Transport Dept with no challan, unless changed
  const tdOwnDefaults = activeRequirement && isTDOwnRequirement(activeRequirement, dbStore.getSites()) ? { challanRequired: false } : {};
  const firstDraft = (req: SiteRequirement | undefined, mode: POFlowMode): PODraft => {
    if (mode === 'inhouse') return newDraft('po-1', { material: storeStartMaterial(storeId, storeMaterials), challanRequired: false });
    if (mode === 'direct') return newDraft('po-1');
    const forPerson = personFor(req);
    const material = materialOf(req, forPerson ? materialChoicesFor(forPerson) : FALLBACK_CHOICES);
    return newDraft('po-1', { material, lineItems: req ? buildLineItemsForReq(req, material) : undefined, ...tdOwnDefaults });
  };
  const [drafts, setDrafts] = useState<PODraft[]>(() => kept?.drafts ?? [firstDraft(activeRequirement, poFlowMode)]);
  const [active, setActive] = useState(kept?.active ?? 0);
  const [partyMode, setPartyMode] = useState<'single' | 'multiple'>(kept?.partyMode ?? 'single');
  // Keep what is typed for the next opening (see keptPOForm); nothing typed keeps nothing
  useEffect(() => {
    keepPOForm(drafts.some(draftTyped) ? { key: formKey, poFlowMode, storeId, selectedReqId, drafts, active, partyMode } : null);
  }, [formKey, poFlowMode, storeId, selectedReqId, drafts, active, partyMode]);
  const startAgain = () => {
    keepPOForm(null);
    setRestored(false);
    setDrafts([firstDraft(activeRequirement, poFlowMode)]);
    setActive(0);
    setPartyMode('single');
  };
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // Parties picked on two POs of one submit: asked once before issuing
  const [repeatAsk, setRepeatAsk] = useState<string[] | null>(null);
  const draft = drafts[Math.min(active, drafts.length - 1)];
  const activeIndex = Math.min(active, drafts.length - 1);
  // With no requirement to name a person, a PO is for the head of the material picked on it
  const personOf = (d: PODraft): UserProfile | undefined => {
    if (poFlowMode !== 'direct') return reqPerson;
    const head = d.material ? dbStore.getPurchasePersonForRequirement({ item_category: d.material }) : undefined;
    // A full-rights account ordering another head's material keeps the PO in its own lists
    if (!head || isForPurchasePerson({ purchase_person_id: head.id }, currentUser) !== false) return head;
    return currentUser.role === 'purchase_head' ? currentUser : dbStore.getUsers().find((u) => u.id === currentUser.reports_to_head_id);
  };
  const person = personOf(draft);
  // After a refused submit, everything missing on every PO of the set, red where it is (client 15 Dec, item 8)
  const issuesByDraft = triedSubmit ? drafts.map((d) => draftIssues(d, draftCheck)) : [];
  // The site (or store) in-charge is shared by every PO of the set
  const place = forStore ? 'Store' : 'Site';
  const sharedIssues = triedSubmit
    ? [
        ...(forStore && !storeId ? [{ key: 'store', text: 'Store missing' }] : []),
        ...(!(inchargeName ?? '').trim() ? [{ key: 'inchargeName', text: `${place} in-charge name missing` }] : []),
        ...(!(inchargeMobile ?? '').trim() ? [{ key: 'inchargeMobile', text: `${place} in-charge mobile missing` }] : []),
      ]
    : [];
  const summary = [...sharedIssues.map((i) => ({ index: -1, text: i.text })), ...issuesSummary(issuesByDraft)];
  const activeIssues = issuesByDraft[activeIndex] ?? [];
  const issueOf = (field: DraftIssue['field']) => activeIssues.find((i) => i.field === field);
  const lineProblems = new Map(activeIssues.filter((i) => i.field === 'line' && i.line !== undefined).map((i) => [i.line!, i.lineFields ?? []]));
  // Opens that PO's tab and brings its first red box into view, with the cursor in it
  const [jumpTick, setJumpTick] = useState(0);
  const goToIssue = (index: number) => {
    if (index >= 0) setActive(index);
    setJumpTick((n) => n + 1);
  };
  useEffect(() => {
    if (jumpTick === 0) return;
    const t = setTimeout(() => {
      const first = document.querySelector<HTMLElement>('[data-testid="po-create-form"] [data-po-invalid]');
      if (!first) return;
      first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const box = first.matches('input, select, textarea') ? first : first.querySelector<HTMLElement>('[aria-invalid="true"], input, select, textarea');
      box?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(t);
  }, [jumpTick]);
  const update = (index: number, patch: Partial<PODraft>) => {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
    setRepeatAsk(null);
  };
  const updateActive = (patch: Partial<PODraft>) => update(activeIndex, patch);

  // The parties offered: the person's own (2.3), A to Z; the Director can show every party. With no person (an
  // in-house purchase, or an older requirement whose head has no account) the parties of the material, as before.
  // Parties the register files under a department ("Diesel And Petrol"), not a person, go by their material (Karan, 21 Dec)
  const partyMatch = person ? { heads: itemHeadsOf(person), people: dbStore.getUsers().map((u) => u.name) } : undefined;
  const personParties = person ? partiesOf(vendors, person.name, partyMatch) : null;
  const categoryMatchedVendors = dbStore.getVendorsForCategory(draft.material || activeRequirement?.item_category);
  const seesEveryParty = isDirector || poFlowMode === 'direct';
  const ownList = Boolean(personParties) && !(seesEveryParty && draft.showAllVendors);
  const baseVendors = personParties
    ? ownList
      ? personParties
      : vendors
    : !draft.showAllVendors && categoryMatchedVendors.length > 0
      ? categoryMatchedVendors
      : vendors;
  const vendorQuery = draft.vendorSearch.trim().toLowerCase();
  const displayedVendors = vendorQuery
    ? baseVendors.filter(
        (v) =>
          v.name.toLowerCase().includes(vendorQuery) ||
          (v.assigned_owner || '').toLowerCase().includes(vendorQuery) ||
          (v.category || '').toLowerCase().includes(vendorQuery)
      )
    : baseVendors;
  const vendorToggle = personParties
    ? seesEveryParty
      ? draft.showAllVendors
        ? `All ${vendors.length} parties • Only ${person!.name}'s (${personParties.length})`
        : `${personParties.length} parties of ${person!.name} • Show all ${vendors.length}`
      : undefined
    : categoryMatchedVendors.length > 0
      ? draft.showAllVendors
        ? `All ${vendors.length} Vendors • Filter to ${draft.material} (${categoryMatchedVendors.length})`
        : `${categoryMatchedVendors.length} Approved for ${draft.material} • Show all ${vendors.length}`
      : undefined;

  const [showAddVendorModal, setShowAddVendorModal] = useState(false);
  const [newVendorName, setNewVendorName] = useState('');
  const [newVendorGstin, setNewVendorGstin] = useState('');
  const [newVendorContact, setNewVendorContact] = useState('');
  const [newVendorPhone, setNewVendorPhone] = useState('');
  const [newVendorAddress, setNewVendorAddress] = useState('');
  const [newVendorCreditDays, setNewVendorCreditDays] = useState('');
  const [newVendorOwner, setNewVendorOwner] = useState('');
  const [newVendorError, setNewVendorError] = useState('');
  // "+ Add" opens the party form: for the purchase team and the Director (Changes.pdf point 6)
  const mayAddParty = canAddParty(currentUser);
  const ownerChoices = creditorOwners(vendors);

  const resetForRequirement = (req: SiteRequirement | undefined, mode: POFlowMode) => {
    setDrafts([firstDraft(req, mode)]);
    setActive(0);
    setPartyMode('single');
    setRepeatAsk(null);
  };

  const handleSwitchFlowMode = (mode: POFlowMode) => {
    setPoFlowMode(mode);
    setErrorMsg('');
    setTriedSubmit(false);
    // The store and the site each have their own address and in-charge: the form shows the ones of the way picked
    if (mode === 'inhouse') {
      setSiteAddress(storePurchaseSite(sites).address);
      showStoreIncharge(storeId);
    } else if (forStore) handleSiteChange(siteId);
    if (mode !== 'requirement') resetForRequirement(undefined, mode);
    else if (approvedRequirements[0]) handleSelectRequirement(approvedRequirements[0].id);
  };

  const showStoreIncharge = (store: StoreId | '') => {
    const incharge = inchargeOfStore(store);
    setInchargeName(incharge.name);
    setInchargeMobile(incharge.mobile);
  };
  const handlePickStore = (store: StoreId) => {
    if (store === storeId) return;
    setStoreId(store);
    setErrorMsg('');
    showStoreIncharge(store);
    // The mess buys mess items: picked for it, unless a material already is
    const start = storeStartMaterial(store, storeMaterials);
    if (!draft.material && start) changeMaterial(start);
  };
  // A keeper's name picked from the list brings their mobile
  const handleStoreInchargeName = (name: string) => {
    setInchargeName(name);
    const keeper = storeId ? storeKeepers(storeId, dbStore.getUsers()).find((u) => u.name === name) : undefined;
    if (keeper?.phone) setInchargeMobile(keeper.phone);
  };

  // Handle switching requirement: its site, and a fresh PO with its lines
  const handleSelectRequirement = (newReqId: string) => {
    setSelectedReqId(newReqId);
    const req = approvedRequirements.find((r) => r.id === newReqId);
    if (!req) return;
    const matchedSite = sites.find((s) => s.id === req.site_id);
    if (matchedSite) {
      setSiteId(matchedSite.id);
      setSiteAddress(matchedSite.address);
      setInchargeName(matchedSite.incharge_name);
      setInchargeMobile(matchedSite.incharge_phone);
    }
    resetForRequirement(req, 'requirement');
  };

  // Handle manual site change
  const handleSiteChange = (newSiteId: string) => {
    setSiteId(newSiteId);
    const matched = sites.find((s) => s.id === newSiteId);
    if (matched) {
      setSiteAddress(matched.address);
      setInchargeName(matched.incharge_name);
      setInchargeMobile(matched.incharge_phone);
    }
  };

  // Single or Multiple POs, and from how many parties (2.1). Nothing typed is dropped without being asked to.
  const setPartyCount = (count: number) => {
    const n = Math.max(1, Math.min(MAX_PARTIES, count));
    const dropped = drafts.slice(n).findIndex(draftHasWork);
    if (dropped >= 0) {
      setErrorMsg(`PO ${n + dropped + 1} has entries. Remove it on its tab first.`);
      return;
    }
    setErrorMsg('');
    setDrafts((prev) => resizeDrafts(prev, n, (i) => newDraft(`po-${Date.now()}-${i + 1}`, { material: prev[0]?.material ?? '', ...tdOwnDefaults })));
    setActive((a) => Math.min(a, n - 1));
    setPartyMode(n > 1 ? 'multiple' : 'single');
  };
  const removeDraft = (index: number) => {
    if (drafts.length <= 1) return;
    setDrafts((prev) => prev.filter((_, i) => i !== index));
    setActive((a) => Math.max(0, Math.min(a > index ? a - 1 : a, drafts.length - 2)));
    if (drafts.length - 1 === 1) setPartyMode('single');
  };

  // Calculations for the PO on screen
  const lineItems = draft.lineItems;
  const takesVehicleNumber = poTakesVehicleNumber({ items: withMaterial(lineItems, draft.material) });
  const { totals } = draftTotals(draft);
  const grandTotal = totals.grandTotal;
  // A paid requirement advance comes off the first PO only
  const advanceOnThis = activeIndex === 0 ? advanceAmount : 0;
  const balancePayable = Math.max(0, subtractMoney(grandTotal, advanceOnThis));

  const updateLineItem = (index: number, field: keyof POLineItem, val: unknown) => {
    const lineId = draft.lineItems[index]?.id;
    updateActive({
      lineItems: draft.lineItems.map((line, i) => (i === index ? withLineChange(line, field, val) : line)),
      // GST picked on this line: it no longer shows "Select GST" (client 11 Dec, item 6)
      ...(field === 'gst_percent' && lineId && !draft.gstPicked.includes(lineId) ? { gstPicked: [...draft.gstPicked, lineId] } : {}),
    });
  };
  const setGstInRate = (index: number, included: boolean) =>
    updateActive({ lineItems: draft.lineItems.map((line, i) => (i === index ? withGstInRate(line, included) : line)) });
  const gstPicked = new Set(draft.gstPicked);
  const pickChargeGst = (id: string) => update(activeIndex, { gstPicked: [...new Set([...draft.gstPicked, id])] });
  const addLineItem = () => updateActive({ lineItems: [...draft.lineItems, ...withMaterial([emptyPOLine(`item-${Date.now()}`)], draft.material)] });
  const removeLineItem = (index: number) => {
    if (draft.lineItems.length <= 1) return;
    updateActive({ lineItems: draft.lineItems.filter((_, i) => i !== index) });
  };
  const changeMaterial = (material: string) => updateActive({ material, lineItems: withMaterial(draft.lineItems, material) });

  // Add a party: the form opens empty, with the creditor owner filled in: the purchase person the PO is for, else
  // whoever is adding it (the Director picks one)
  const openAddVendor = () => {
    setNewVendorName('');
    setNewVendorGstin('');
    setNewVendorContact('');
    setNewVendorPhone('');
    setNewVendorAddress('');
    setNewVendorCreditDays('');
    setNewVendorOwner(
      person
        ? creditorOwnerFor({ ...person, role: 'purchase_head' }, dbStore.getUsers(), ownerChoices)
        : creditorOwnerFor(currentUser, dbStore.getUsers(), ownerChoices)
    );
    setNewVendorError('');
    setShowAddVendorModal(true);
  };

  // Saves only what was typed: no made-up phone, email, address or bank details
  const handleCreateVendor = (e: React.FormEvent) => {
    e.preventDefault();
    setNewVendorError('');
    const name = tidyPartyName(newVendorName);
    const owner = newVendorOwner.replace(/\s+/g, ' ').trim();
    // GSTIN is optional (Karan, 21 Dec): many small parties have none
    if (!name) return;
    const same = findSameParty(vendors, name);
    if (same) {
      setNewVendorError(`"${same.name}" is already in the party list. Pick it from the list.`);
      return;
    }
    if (!owner) {
      setNewVendorError('Pick the creditor owner of this party.');
      return;
    }
    const creditDays = newVendorCreditDays.trim() === '' ? undefined : Number(newVendorCreditDays);
    try {
      const vendor = dbStore.addVendor(
        {
          name,
          gstin: newVendorGstin.trim(),
          contact_person: newVendorContact.trim(),
          phone: newVendorPhone.trim(),
          email: '',
          address: newVendorAddress.trim(),
          ...(creditDays === undefined ? {} : { credit_days: creditDays }),
          bank_name: '',
          account_number: '',
          ifsc: '',
          assigned_owner: owner,
        },
        currentUser
      );
      // A party outside the list on screen (another owner, or no material yet): show every party, so it is picked
      const inList = personParties ? isPartyOf(vendor, person!.name, partyMatch) : categoryMatchedVendors.some((v) => v.id === vendor.id);
      updateActive({ vendorId: vendor.id, vendorSearch: '', ...(inList ? {} : { showAllVendors: true }) });
      setShowAddVendorModal(false);
    } catch (err) {
      setNewVendorError(err instanceof Error ? err.message : 'The party could not be added.');
    }
  };

  const vendorName = (id: string) => vendors.find((v) => v.id === id)?.name ?? id;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    issue(false);
  };

  const issue = (repeatConfirmed: boolean) => {
    setErrorMsg('');

    if (forStore && drafts.some((d) => d.material && !canCreatePOForCategory(d.material, currentUser))) {
      setErrorMsg('You can raise a Purchase Order only for the materials you look after.');
      return;
    }
    if (poFlowMode === 'requirement' && (!activeRequirement || !selectedReqId || activeRequirement.status !== 'Approved')) {
      setErrorMsg('Purchase Order cannot be created: Requirement must be approved by the Purchase Head first.');
      return;
    }
    const selectedSite = forStore ? storePurchaseSite(sites) : sites.find((s) => s.id === siteId);
    if (!selectedSite) {
      setErrorMsg('Please select a valid site.');
      return;
    }

    // Every PO of the set must be complete; the first one that is not is opened and named
    const problem = firstDraftProblem(drafts, draftCheck);
    if ((forStore && !storeId) || !(inchargeName ?? '').trim() || !(inchargeMobile ?? '').trim()) {
      setTriedSubmit(true);
      // Opens the first PO with something missing too; the view goes to the first red box, the in-charge here
      goToIssue(problem ? problem.index : -1);
      setErrorMsg(problem || (forStore && !storeId) ? '' : `Enter the ${place.toLowerCase()} in-charge's ${!(inchargeName ?? '').trim() ? 'name' : 'mobile'}.`);
      return;
    }
    if (problem) {
      setTriedSubmit(true);
      goToIssue(problem.index);
      // The summary at the top lists every one; this line is for a single thing missing
      setErrorMsg(drafts.length > 1 ? '' : problem.message);
      return;
    }
    if (asksBillingCompany(appSettings) && !billingCompanyId) {
      setErrorMsg('Choose the company this PO is billed to.');
      return;
    }
    const repeated = repeatedParties(drafts, vendorName);
    if (repeated.length > 0 && !repeatConfirmed) {
      setRepeatAsk(repeated);
      return;
    }

    const orders = drafts.map((d, i) => {
      const buyer = personOf(d);
      const vendor = vendors.find((v) => v.id === d.vendorId)!;
      const items = withMaterial(d.lineItems, d.material);
      const charges = chargesToSave(d.charges);
      const { fields } = poTotalsFields(items, charges);
      const advancePaid = i === 0 ? advanceAmount : 0;
      return {
        requirement_id: poFlowMode === 'requirement' ? activeRequirement!.id : '',
        ...(poFlowMode === 'direct' ? { without_requirement: true } : {}),
        ...(buyer ? { purchase_person_id: buyer.id, purchase_person_name: buyer.name } : {}),
        ...(d.material ? { material: d.material } : {}),
        site_id: selectedSite.id,
        site_name: forStore && storeId ? storePlaceName(storeId, selectedSite.name) : selectedSite.name,
        site_address: siteAddress,
        site_incharge_name: inchargeName,
        site_incharge_mobile: inchargeMobile,
        ...(poTakesVehicleNumber({ items }) ? { vehicle_number: d.vehicleNumber } : {}),
        ...(billingCompanyId ? { billing_company_id: billingCompanyId } : {}),
        vendor_id: vendor.id,
        vendor_name: vendor.name,
        vendor_gstin: vendor.gstin,
        vendor_phone: vendor.phone,
        vendor_address: vendor.address,
        items,
        charges,
        ...fields,
        advance_amount_paid: advancePaid,
        balance_payable: Math.max(0, subtractMoney(fields.grand_total, advancePaid)),
        delivery_date: d.deliveryDate,
        ...(cleanQuotes(d.quotes ?? []).length ? { quotes: cleanQuotes(d.quotes ?? []) } : {}),
        ...((d.quoteReason ?? '').trim() && chosenNotLowest(vendor.name, fields.grand_total, cleanQuotes(d.quotes ?? [])) ? { quote_choice_reason: (d.quoteReason ?? '').trim() } : {}),
        terms_and_conditions: draftTerms({ terms: d.terms, lineItems: items }),
        remarks: d.remarks,
        status: 'Issued' as const,
        is_inhouse_store: forStore,
        ...(forStore && storeId ? { stock_store: storeId } : {}),
        challan_required: forStore || noChallan ? false : d.challanRequired,
        created_by_id: currentUser.id,
        created_by_name: currentUser.name,
        ...(poDateFor() ? { po_date: poDateFor() } : {}),
      };
    });

    setIsSubmitting(true);
    try {
      const created = dbStore.createPOSet(orders, currentUser.name, currentUser.role);
      // Each advance is recorded once, with the Director who approved it and how it was paid (client 11 Dec, item 1)
      created.forEach((po, i) => {
        const ask = draftAdvanceAsk(drafts[i]);
        if (ask)
          dbStore.recordPOAdvance(
            po.id,
            { ...ask, ...advanceDetailsInput(drafts[i].advanceDetails) },
            { id: currentUser.id, name: currentUser.name, role: currentUser.role }
          );
      });

      playChime('success');
      try {
        confetti({ particleCount: 70, spread: 80, origin: { y: 0.6 } });
      } catch {
        // ignore
      }
      setTimeout(() => {
        setIsSubmitting(false);
        keepPOForm(null);
        if (onSuccess) onSuccess(created);
      }, 450);
    } catch (err) {
      console.error('Create PO failed', err);
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Failed to submit Purchase Order for approval.');
      setIsSubmitting(false);
    }
  };

  const selectedVendor = vendors.find((v) => v.id === draft.vendorId);
  const issueLabel =
    forStore
      ? `Issue Purchase Order (${storeId ? STORE_SHORT[storeId] : 'For store'})`
      : poFlowMode === 'direct'
        ? 'Issue Purchase Order (No requirement)'
      : drafts.length > 1
        ? `Issue ${drafts.length} POs (Linked to ${activeRequirement?.id || ''})`
        : `Issue Purchase Order (Linked to ${activeRequirement?.id || ''})`;

  if (nothingToOrder) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-3 text-slate-100">
        <h3 className="font-bold text-sm text-amber-400">Nothing to order yet</h3>
        <p className="text-xs text-slate-300">
          There is no approved requirement for your materials. Approve one in Requirements, then raise its Purchase Order here.
        </p>
        {onCancel && (
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold">
            Back
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xl space-y-5 text-slate-100">
      {/* Add Vendor Modal */}
      {showAddVendorModal && (
        <div className="fixed inset-0 z-60 bg-black/80 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-5 w-full max-w-md space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h4 className="font-bold text-sm text-amber-400">{t('add_new_vendor')}</h4>
              <button
                onClick={() => setShowAddVendorModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateVendor} className="space-y-3 text-xs" data-testid="add-party-form">
              <div>
                <label htmlFor="new-vendor-name" className="block text-slate-400 mb-1">Company / Vendor Name *</label>
                <input
                  id="new-vendor-name"
                  type="text"
                  required
                  value={newVendorName}
                  onChange={(e) => {
                    setNewVendorName(e.target.value);
                    setNewVendorError('');
                  }}
                  placeholder="e.g. Tata Steel / Ambuja Cement"
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="new-vendor-owner" className="block text-slate-400 mb-1">Creditor owner *</label>
                <input
                  id="new-vendor-owner"
                  type="text"
                  required
                  list="new-vendor-owner-choices"
                  value={newVendorOwner}
                  onChange={(e) => setNewVendorOwner(e.target.value)}
                  readOnly={currentUser.role !== 'director'}
                  placeholder="Pick or type the owner"
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 read-only:text-slate-300 read-only:bg-slate-900"
                />
                <datalist id="new-vendor-owner-choices">
                  {ownerChoices.map((owner) => (
                    <option key={owner} value={owner} />
                  ))}
                </datalist>
                <p className="mt-1 text-slate-500">
                  {currentUser.role === 'director'
                    ? 'The person whose party this is, as on the creditors list.'
                    : 'Only the Director changes the owner.'}
                </p>
              </div>
              <div>
                <label htmlFor="new-vendor-gstin" className="block text-slate-400 mb-1">GSTIN Number (optional)</label>
                <input
                  id="new-vendor-gstin"
                  type="text"
                  value={newVendorGstin}
                  onChange={(e) => setNewVendorGstin(e.target.value.toUpperCase())}
                  placeholder="22AAAAA0000A1Z5"
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">Contact Person</label>
                  <input
                    type="text"
                    value={newVendorContact}
                    onChange={(e) => setNewVendorContact(e.target.value)}
                    placeholder="Manager"
                    className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Phone</label>
                  <input
                    type="text"
                    value={newVendorPhone}
                    onChange={(e) => setNewVendorPhone(e.target.value)}
                    placeholder="+91..."
                    className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Office / Works Address</label>
                <input
                  type="text"
                  value={newVendorAddress}
                  onChange={(e) => setNewVendorAddress(e.target.value)}
                  placeholder="City, State"
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Credit days (optional)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={365}
                  step={1}
                  value={newVendorCreditDays}
                  onChange={(e) => setNewVendorCreditDays(e.target.value)}
                  placeholder="e.g. 30: days to pay after the bill"
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                />
              </div>
              {newVendorError && (
                <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 font-semibold text-red-300">
                  {newVendorError}
                </p>
              )}
              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddVendorModal(false)}
                  className="flex-1 py-2 rounded-xl bg-slate-800 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 rounded-xl bg-amber-500 font-bold text-slate-950 shadow"
                >
                  Add Vendor
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Form Header */}
      <div className="flex items-center justify-between pb-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-100">{t('create_po')}</h2>
              {activeRequirement && (
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold">
                  Against: {activeRequirement.id}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Authorized Purchaser Form • Auto-numbered & PDF Generation Ready
            </p>
          </div>
        </div>
        {onCancel && (
          <button
            onClick={onCancel}
            className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {restored && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-500/40 bg-teal-500/10 px-3 py-2 text-xs text-teal-200" data-testid="po-form-restored">
          <span>Your unfinished PO is back as you left it.</span>
          <button type="button" onClick={startAgain} className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-100 font-bold hover:bg-slate-700">
            Start again
          </button>
        </div>
      )}

      {(() => {
        const photoUrl = poFlowMode === 'requirement' && activeRequirement ? requirementReference(activeRequirement)?.photoUrl : undefined;
        const besideUrl = photoBeside && photoUrl ? photoUrl : undefined;
        const enlarge = (url: string) =>
          activeRequirement &&
          openLightbox({
            url,
            title: `Requirement photo: ${activeRequirement.id}`,
            subtitle: `${requirementSubject(activeRequirement)} at ${activeRequirement.site_name}, from ${activeRequirement.requested_by_name}`,
            timestamp: activeRequirement.created_at,
          });
        return (
      <div className={besideUrl ? 'lg:grid lg:grid-cols-2 lg:gap-5 lg:items-start' : undefined}>
        {besideUrl && activeRequirement && (
          <aside
            aria-label="Requirement photo beside the form"
            className="sticky top-0 lg:top-4 z-30 -mx-4 sm:mx-0 mb-4 lg:mb-0 bg-slate-950 border-y sm:border border-slate-700 sm:rounded-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800">
              <span className="text-xs font-bold text-slate-200 truncate">
                {activeRequirement.id}: {requirementSubject(activeRequirement)}
              </span>
              <span className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => enlarge(besideUrl)}
                  className="px-2 py-1 rounded-lg text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-1"
                >
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Full screen
                </button>
                <button
                  type="button"
                  onClick={() => setPhotoBeside(false)}
                  className="px-2 py-1 rounded-lg text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  Close
                </button>
              </span>
            </div>
            <ZoomPanImage key={besideUrl} src={besideUrl} alt={`Requirement slip for ${activeRequirement.id}`} className="h-[38vh] lg:h-[calc(100vh-12rem)]" />
          </aside>
        )}
      {/* noValidate: the form itself names every missing box, on every PO of the set (client 15 Dec, item 8), where the
          browser showed one bubble on the PO open at the time */}
      <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs min-w-0" data-testid="po-create-form">
        {summary.length > 0 && (
          <div role="alert" className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 space-y-1.5" data-testid="po-missing-summary">
            <p className="font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {summary.length === 1 ? 'One thing is missing' : `${summary.length} things are missing`}: fix the boxes in red.
            </p>
            <ul className="space-y-0.5 pl-6 list-disc">
              {summary.map((s, n) => (
                <li key={n}>
                  <button type="button" onClick={() => goToIssue(s.index)} className="text-left underline decoration-rose-400/50 hover:decoration-rose-300">
                    {s.text}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {errorMsg && (
          <div role="alert" className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {poFlowMode === 'requirement' && activeRequirement && !besideUrl && (
          <RequirementPhotoPanel requirement={activeRequirement} onEnlarge={enlarge} onShowBeside={() => setPhotoBeside(true)} />
        )}

        {/* STEP 1: PO FLOW MODE & SOURCE REQUIREMENT / IN-HOUSE STORE */}
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-extrabold text-amber-400 text-xs flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 text-amber-400" />
              <span>1. Procurement Flow *</span>
            </span>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
              <button
                type="button"
                onClick={() => handleSwitchFlowMode('requirement')}
                disabled={approvedRequirements.length === 0}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                  poFlowMode === 'requirement'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-white disabled:opacity-40'
                }`}
              >
                Site Requirement ({approvedRequirements.length})
              </button>
              <button
                type="button"
                onClick={() => handleSwitchFlowMode('inhouse')}
                disabled={storeMaterials.length === 0}
                data-testid="po-flow-store"
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                  poFlowMode === 'inhouse'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-400 hover:text-white disabled:opacity-40'
                }`}
              >
                Purchase for Store
              </button>
              {mayOrderDirect && (
                <button
                  type="button"
                  onClick={() => handleSwitchFlowMode('direct')}
                  data-testid="po-flow-direct"
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                    poFlowMode === 'direct' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  No Requirement
                </button>
              )}
            </div>
          </div>

          {poFlowMode === 'direct' ? (
            <p className="p-2.5 rounded-xl bg-slate-950 border border-amber-500/30 text-xs text-slate-300" data-testid="po-direct-note">
              For an old entry that never had a requirement, any material. Pick the site and the PO date below; the challan, GRN,
              invoice and payment follow as usual.
            </p>
          ) : poFlowMode === 'inhouse' ? (
            <p className="p-2.5 rounded-xl bg-slate-950 border border-teal-500/30 text-xs text-slate-300" data-testid="po-store-note">
              For goods we keep in our own store. No site, requirement or challan is needed: when they arrive, they are
              received into the store you pick, then the invoice and payment follow as usual.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <label className="block text-slate-300 text-xs font-semibold">
                  Select Approved Requirement to Order Against *
                </label>
                {activeRequirement && (
                  <span className="text-xs px-2.5 py-0.5 rounded-full font-bold border bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                    ✓ Purchase Head Approved
                  </span>
                )}
              </div>
              <select
                value={selectedReqId}
                onChange={(e) => handleSelectRequirement(e.target.value)}
                data-testid="po-requirement-select"
                className="w-full h-11 rounded-xl bg-slate-950 border border-amber-500/40 px-3 text-slate-100 font-bold text-xs focus:outline-none focus:border-amber-400 cursor-pointer"
                required
              >
                {sortAZ(approvedRequirements, (r) => r.id).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} • {r.site_name} • {requirementSubject(r)} [{r.status}] (Requested by: {r.requested_by_name})
                  </option>
                ))}
              </select>
              {activeRequirement && (
                <div className="space-y-3 pt-2 border-t border-amber-500/20">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                    <span>
                      Site: <strong className="text-slate-100">{activeRequirement.site_name}</strong>
                    </span>
                    <span data-testid="po-purchase-person">
                      Purchase person:{' '}
                      <strong className="text-slate-100">{person?.name ?? 'no account'}</strong>
                      {person && (
                        <span className="ml-1 text-xs px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300">
                          {activeRequirement.purchase_person_id ? 'from the site' : 'by material'}
                        </span>
                      )}
                    </span>
                  </div>
                  {/* Changes.pdf 2.1: one PO, or one PO per party in one go */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800" role="radiogroup" aria-label="Single or multiple PO">
                      {(['single', 'multiple'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          role="radio"
                          aria-checked={partyMode === m}
                          onClick={() => setPartyCount(m === 'single' ? 1 : Math.max(MIN_PARTIES, drafts.length))}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold ${partyMode === m ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'}`}
                        >
                          {m === 'single' ? 'Single PO' : 'Multiple POs'}
                        </button>
                      ))}
                    </div>
                    {partyMode === 'multiple' && (
                      <div className="flex items-center gap-2 text-xs text-slate-300">
                        <span id="po-party-count-label" className="font-semibold">
                          From how many parties? *
                        </span>
                        <div className="flex items-center gap-1" role="group" aria-labelledby="po-party-count-label">
                          <button
                            type="button"
                            onClick={() => setPartyCount(drafts.length - 1)}
                            disabled={drafts.length <= MIN_PARTIES}
                            aria-label="One party fewer"
                            className="w-7 h-7 rounded-lg bg-slate-950 border border-slate-700 flex items-center justify-center disabled:opacity-40"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <output className="w-6 text-center font-black text-amber-300" data-testid="po-party-count">
                            {drafts.length}
                          </output>
                          <button
                            type="button"
                            onClick={() => setPartyCount(drafts.length + 1)}
                            disabled={drafts.length >= MAX_PARTIES}
                            aria-label="One party more"
                            className="w-7 h-7 rounded-lg bg-slate-950 border border-slate-700 flex items-center justify-center disabled:opacity-40"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Advance Payment Notice if already disbursed */}
          {linkedAdvance && (
            <div className="p-2.5 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-300 flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5 font-bold">
                <Banknote className="w-4 h-4 text-purple-400" />
                <span>Advance Disbursed: {formatINR(linkedAdvance.amount)} ({referenceWord(linkedAdvance.payment_mode)} {linkedAdvance.utr_reference})</span>
              </div>
              <span className="text-xs text-purple-300/80 bg-purple-500/20 px-2 py-0.5 rounded font-bold">
                Auto-Deducted from PO
              </span>
            </div>
          )}
        </div>

        {/* STEP 2: SITE DELIVERY DESTINATION & INCHARGE */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          {forStore ? (
            <>
              <div
                data-po-invalid={sharedIssues.some((i) => i.key === 'store') || undefined}
                className={`space-y-2 rounded-xl ${sharedIssues.some((i) => i.key === 'store') ? 'ring-2 ring-rose-500 p-2' : ''}`}
              >
                <span id="po-store-label" className="font-bold text-amber-400 block text-xs">
                  Which store is it for? *
                </span>
                <div role="radiogroup" aria-labelledby="po-store-label" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {STORES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={storeId === s}
                      onClick={() => handlePickStore(s)}
                      data-testid={`po-store-${s}`}
                      className={`min-h-11 px-3 py-2 rounded-xl border text-left text-xs font-bold ${
                        storeId === s ? 'bg-teal-600 text-white border-teal-500' : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'
                      }`}
                    >
                      {STORE_NAME[s]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="po-store-incharge" className="block text-slate-400 mb-1">Store Incharge Name *</label>
                  <input
                    id="po-store-incharge"
                    type="text"
                    list="po-store-keepers"
                    value={inchargeName}
                    onChange={(e) => handleStoreInchargeName(e.target.value)}
                    data-po-invalid={sharedIssues.some((i) => i.key === 'inchargeName') || undefined}
                    aria-invalid={sharedIssues.some((i) => i.key === 'inchargeName') || undefined}
                    className={`${sharedIssues.some((i) => i.key === 'inchargeName') ? '!border-rose-500 ring-2 ring-rose-500/60 ' : ''}w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold`}
                    required
                  />
                  <datalist id="po-store-keepers">
                    {(storeId ? storeKeepers(storeId, dbStore.getUsers()) : []).map((u) => (
                      <option key={u.id} value={u.name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label htmlFor="po-store-mobile" className="block text-slate-400 mb-1">Store Incharge Mobile *</label>
                  <input
                    id="po-store-mobile"
                    type="tel"
                    value={inchargeMobile}
                    onChange={(e) => setInchargeMobile(e.target.value)}
                    data-po-invalid={sharedIssues.some((i) => i.key === 'inchargeMobile') || undefined}
                    aria-invalid={sharedIssues.some((i) => i.key === 'inchargeMobile') || undefined}
                    className={`${sharedIssues.some((i) => i.key === 'inchargeMobile') ? '!border-rose-500 ring-2 ring-rose-500/60 ' : ''}w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-mono`}
                    required
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <span className="font-bold text-amber-400 block text-xs">
                Site Delivery Destination & Incharge (all POs)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Site Project *</label>
                  <select
                    value={siteId}
                    onChange={(e) => handleSiteChange(e.target.value)}
                    className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold"
                  >
                    {sortAZ(sites, (s) => `${s.code} - ${s.name}`).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} - {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Site Address (Auto-filled)</label>
                  <input
                    type="text"
                    value={siteAddress}
                    onChange={(e) => setSiteAddress(e.target.value)}
                    className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Site Incharge Name *</label>
                  <input
                    type="text"
                    value={inchargeName}
                    onChange={(e) => setInchargeName(e.target.value)}
                    data-po-invalid={sharedIssues.some((i) => i.key === 'inchargeName') || undefined}
                    aria-invalid={sharedIssues.some((i) => i.key === 'inchargeName') || undefined}
                    className={`${sharedIssues.some((i) => i.key === 'inchargeName') ? '!border-rose-500 ring-2 ring-rose-500/60 ' : ''}w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold`}
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Site Incharge Mobile *</label>
                  <input
                    type="text"
                    value={inchargeMobile}
                    onChange={(e) => setInchargeMobile(e.target.value)}
                    data-po-invalid={sharedIssues.some((i) => i.key === 'inchargeMobile') || undefined}
                    aria-invalid={sharedIssues.some((i) => i.key === 'inchargeMobile') || undefined}
                    className={`${sharedIssues.some((i) => i.key === 'inchargeMobile') ? '!border-rose-500 ring-2 ring-rose-500/60 ' : ''}w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-mono`}
                    required
                  />
                </div>
              </div>
            </>
          )}

          {(() => {
            const range = poDateWindow(poDateBackDating, poFlowMode === 'requirement' ? stepBeforePODate(activeRequirement) : undefined);
            return (
              <div className="sm:w-1/2 sm:pr-1.5" data-testid="po-date-wrap">
                <label htmlFor="po-date" className="block text-xs font-bold mb-1 text-slate-200">
                  PO date
                </label>
                <DateField
                  id="po-date"
                  data-testid="po-date"
                  value={poDateValue}
                  min={range.min}
                  max={range.max}
                  onChange={setPoDateValue}
                  required
                  className="w-full h-9 rounded-xl border px-2.5 pr-9 text-xs focus:outline-none focus:border-teal-500 font-semibold bg-slate-900 border-slate-800 text-slate-100"
                />
                <p className="mt-1 text-xs text-slate-400">
                  {range.min ? `${formatDate(range.min)} to today` : 'Any day up to today'}. Change it when the PO was made on an earlier day.
                </p>
              </div>
            );
          })()}

        </div>

        {/* One tab per party (Changes.pdf 2.1): each a whole PO. Switching tabs loses nothing. */}
        {drafts.length > 1 && (
          <div className="flex flex-wrap items-stretch gap-2" role="tablist" aria-label="POs to issue">
            {drafts.map((d, i) => {
              const ready = !draftProblem(d, draftCheck);
              return (
                <button
                  key={d.key}
                  type="button"
                  role="tab"
                  aria-selected={i === activeIndex}
                  onClick={() => setActive(i)}
                  data-testid={`po-party-tab-${i + 1}`}
                  data-has-issues={(issuesByDraft[i]?.length ?? 0) > 0 || undefined}
                  className={`px-3 py-1.5 rounded-xl border text-left text-xs font-bold ${
                    i === activeIndex ? 'border-amber-400 bg-amber-500/15 text-amber-300' : 'border-slate-700 bg-slate-950 text-slate-300'
                  } ${(issuesByDraft[i]?.length ?? 0) > 0 ? '!border-rose-500 ring-2 ring-rose-500/60' : ''}`}
                >
                  PO {i + 1}
                  <span className={`block font-semibold ${ready ? 'text-emerald-400' : 'text-slate-400'}`}>
                    {d.vendorId ? vendorName(d.vendorId) : 'party not picked'}
                    {ready ? ', ready' : ''}
                  </span>
                  {(issuesByDraft[i]?.length ?? 0) > 0 && (
                    <span className="block font-semibold text-rose-400">{issuesByDraft[i].length} missing</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="space-y-4" role={drafts.length > 1 ? 'tabpanel' : undefined} aria-label={drafts.length > 1 ? `PO ${activeIndex + 1}` : undefined}>
          {drafts.length > 1 && (
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                PO {activeIndex + 1} of {drafts.length}
                {activeIndex > 0 && activeRequirement ? ": the requirement's lines are on PO 1" : ''}
              </span>
              {drafts.length > MIN_PARTIES && (
                <button type="button" onClick={() => removeDraft(activeIndex)} className="font-bold text-rose-400 hover:underline">
                  Remove PO {activeIndex + 1}
                </button>
              )}
            </div>
          )}

          <MissingRing issue={issueOf('material')}>
            <POMaterialPick
              value={draft.material}
              choices={forStore ? storeMaterials : materialChoices}
              onChange={changeMaterial}
              hint={forStore ? 'Whatever the store needs' : poFlowMode === 'direct' ? (person ? `Goes to ${person.name}` : 'Every material') : person ? `${person.name}'s item heads, then ${miscellaneousOf(person.name)}` : 'No purchase person account: every material'}
            />
          </MissingRing>

          {asksBillingCompany(appSettings) && (
            <label className="block text-xs font-bold text-slate-400">
              Bill to (company) *
              <select
                value={billingCompanyId}
                onChange={(e) => {
                  setBillingCompanyId(e.target.value);
                  setErrorMsg('');
                }}
                aria-invalid={triedSubmit && !billingCompanyId}
                data-testid="po-billing-company"
                className="mt-1 w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
              >
                <option value="">Choose the company the vendor bills</option>
                {billingCompanies(appSettings).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {drafts.length > 1 && <span className="font-normal">The same for every PO here.</span>}
            </label>
          )}

          <MissingRing issue={issueOf('vendor')}>
          <POPartyPick
            vendorId={draft.vendorId}
            onPick={(id) => updateActive({ vendorId: id })}
            onAdd={openAddVendor}
            mayAdd={mayAddParty}
            addLabel={t('add_new_vendor')}
            partyLabel={t('vendor_party')}
            shown={displayedVendors}
            ownList={ownList}
            search={draft.vendorSearch}
            onSearch={(q) => updateActive({ vendorSearch: q })}
            toggleLabel={vendorToggle}
            onToggle={() => updateActive({ showAllVendors: !draft.showAllVendors })}
            selected={selectedVendor}
          />
          </MissingRing>

          {takesVehicleNumber && (
            <VehicleNumberField
              value={draft.vehicleNumber}
              onChange={(v) => updateActive({ vehicleNumber: v })}
              showProblem={triedSubmit}
              labelClassName="block text-slate-400 mb-1"
              inputClassName="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-mono font-bold"
            />
          )}

          {/* STEP 4: MATERIAL ITEMS CART */}
          <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
            <span className="font-bold text-amber-400 text-xs block">4. Material Line Items (Cart)</span>
            <POLinesEditor
              lines={lineItems}
              onChange={updateLineItem}
              onGstInRate={setGstInRate}
              onRemove={removeLineItem}
              units={units}
              suggestions={dbStore.getItemNameSuggestions(draft.material)}
              vendorId={draft.vendorId}
              allPOs={allPOs}
              itemsMaster={itemsMaster}
              gstPicked={gstPicked}
              addLineLabel={t('add_line_item')}
              onAdd={addLineItem}
              rateLabel={t('base_rate')}
              gstLabel={t('gst_percent')}
              lineProblems={lineProblems}
            />
            {(() => {
              const other = activeIssues.find((i) => i.field === 'line' && i.line === undefined) ?? issueOf('charges');
              return other ? (
                <p role="alert" data-po-invalid className="text-xs font-bold text-rose-400">
                  {other.message}
                </p>
              ) : null;
            })()}

            {/* Freight and other charges under the lines, then the totals with the grand total last (Changes.pdf 2.6) */}
            <POChargesEditor rows={draft.charges} onChange={(charges) => updateActive({ charges })} gstPicked={gstPicked} onGstPicked={pickChargeGst} variant="cart" />

            <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5 text-xs">
              <POTotalsRows totals={totals} variant="cart" grandTotalLabel={drafts.length > 1 ? `${t('grand_total')}, PO ${activeIndex + 1}` : t('grand_total')} />
              {advanceOnThis > 0 && (
                <>
                  <div className="flex justify-between text-emerald-400 font-semibold pt-1">
                    <span>Less Advance Paid:</span>
                    <span>-{formatINR(advanceOnThis)}</span>
                  </div>
                  <div className="flex justify-between text-slate-100 font-extrabold border-t border-slate-800 pt-1">
                    <span>Net Balance Payable:</span>
                    <span className="text-emerald-400">{formatINR(balancePayable)}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          <POQuotesEditor
            quotes={draft.quotes ?? []}
            reason={draft.quoteReason ?? ''}
            onChange={(patch) => updateActive(patch)}
            chosenName={vendors.find((v) => v.id === draft.vendorId)?.name ?? ''}
            grandTotal={grandTotal}
            needed={quotesNeeded(grandTotal, appSettings)}
            threshold={quotesThreshold(appSettings)}
          />

          <POPartyTerms
            draft={draft}
            update={updateActive}
            grandTotal={grandTotal}
            inhouse={forStore}
            labels={{ deliveryDate: t('delivery_date'), terms: t('terms_conditions') }}
            poDate={issueDate}
            directors={directorList}
            ownDirectorKey={ownDirectorKey}
            siteName={activeRequirement?.site_name}
            deliveryIssue={issueOf('deliveryDate')?.message}
            noChallan={noChallan}
          />
          {['advance', 'quotes', 'other'].map((f) => {
            const issue = issueOf(f as DraftIssue['field']);
            return issue ? (
              <p key={f} role="alert" data-po-invalid className="text-xs font-bold text-rose-400">
                {issue.message}
              </p>
            ) : null;
          })}
        </div>

        {repeatAsk && (
          <div role="alert" className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 space-y-2" data-testid="po-same-party-twice">
            <p className="font-bold">Same party twice? {repeatAsk.join(', ')} is on more than one of these POs.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setRepeatAsk(null)} className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 font-bold">
                Go back
              </button>
              <button type="button" onClick={() => issue(true)} className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold">
                Issue anyway
              </button>
            </div>
          </div>
        )}

        {drafts.length > 1 && (
          <ul className="text-xs text-slate-300 space-y-1" aria-label="The POs this issues">
            {drafts.map((d, i) => (
              <li key={d.key} className="flex justify-between gap-2">
                <span>
                  <strong>PO {i + 1}</strong> {d.vendorId ? vendorName(d.vendorId) : 'pick a party'}
                </span>
                <span className="font-mono">{formatINR(draftTotals(d).totals.grandTotal)}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Submit Button */}
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full py-3.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm shadow-lg shadow-amber-500/20 transition-all flex items-center justify-center gap-2 min-h-[48px] active:scale-95"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Issuing Purchase Order...</span>
            </>
          ) : (
            <>
              <FileSpreadsheet className="w-5 h-5 stroke-[2.5]" />
              <span>{issueLabel}</span>
            </>
          )}
        </button>
      </form>
      </div>
        );
      })()}
    </div>
  );
}

/** The Site Engineer's slip photo (or, without one, their voice note or description), so the PO matches what was asked for. */
function RequirementPhotoPanel({
  requirement,
  onEnlarge,
  onShowBeside,
}: {
  requirement: SiteRequirement;
  onEnlarge: (url: string) => void;
  /** Keeps the photo on screen beside the form (pinned above it on a phone), zoomable, while the PO is typed. */
  onShowBeside: () => void;
}) {
  const reference = requirementReference(requirement);
  if (!reference) return null;
  const { photoUrl, voiceNote, description } = reference;

  return (
    <section
      aria-label="Requirement photo"
      data-requirement-id={requirement.id}
      className="rounded-2xl border border-slate-700 bg-slate-950/60 p-3 sm:p-4 flex flex-col sm:flex-row gap-3 sm:gap-4"
    >
      {photoUrl ? (
        <button
          type="button"
          onClick={() => onEnlarge(photoUrl)}
          aria-label={`Open requirement photo for ${requirement.id} full screen`}
          className="group relative shrink-0 w-full sm:w-56 h-56 sm:h-40 rounded-xl overflow-hidden border border-slate-700 bg-black focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img key={photoUrl} src={photoUrl} alt={`Requirement slip for ${requirement.id}`} className="w-full h-full object-contain" />
          <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg bg-black/70 px-2 py-1 text-xs font-semibold text-white">
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            Tap to enlarge
          </span>
        </button>
      ) : null}

      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 className="text-sm font-bold text-slate-100">Requirement photo</h3>
        <p className="text-xs text-slate-400">
          {requirement.id}: {requirementSubject(requirement)} at {requirement.site_name}, raised by {requirement.requested_by_name} on{' '}
          {formatDate(requirementDateOf(requirement))}
        </p>
        {photoUrl && (
          <button
            type="button"
            onClick={onShowBeside}
            className="mt-1 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold hover:bg-amber-500/25"
          >
            <Columns2 className="w-4 h-4" aria-hidden="true" />
            Keep photo beside the form
          </button>
        )}
        {!photoUrl && (
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400">
            <ImageOff className="w-3.5 h-3.5" aria-hidden="true" />
            No photo attached
          </p>
        )}
        {voiceNote && (
          <p className="text-xs text-slate-200 flex items-start gap-1.5">
            <Mic className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              <span className="font-semibold">Voice note:</span> {voiceNote}
            </span>
          </p>
        )}
        {!photoUrl && description && (
          <p className="text-xs text-slate-200">
            <span className="font-semibold">Asked for:</span> {description}
          </p>
        )}
      </div>
    </section>
  );
}
