'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { sortAZ, sortNamesAZ } from '@/lib/sort-az';
import { ADD_OPTION_VALUE, canAddParty, creditorOwnerFor, creditorOwners, findSameParty, tidyPartyName } from '@/lib/party-add';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { SiteRequirement, POLineItem } from '@/types';
import { formatINR, formatDate, playChime, validateIndianGSTIN, calculateRateVariance } from '@/lib/utils';
import { INHOUSE_STORE_CATEGORIES } from '@/lib/inhouse-store';
import { canCreatePOForCategory, canCreatePOForRequirement } from '@/lib/access-scope';
import { requirementReference } from '@/lib/requirement-reference';
import { poNeedsVehicleNumber, poVehicleNumberProblem } from '@/lib/diesel-po';
import { advanceAmountFor, advanceRequestProblem } from '@/lib/finance';
import { VehicleNumberField } from './VehicleNumberField';
import { useLightbox } from '@/context/LightboxContext';
import {
  FileSpreadsheet,
  Plus,
  Trash2,
  X,
  AlertCircle,
  Loader2,
  ClipboardList,
  Banknote,
  Search,
  ImageOff,
  Maximize2,
  Mic,
  Columns2,
} from 'lucide-react';
import { ZoomPanImage } from '@/components/ui/ZoomPanImage';
import confetti from 'canvas-confetti';
import { requirementDateOf } from '@/lib/requirement-date';
import { lineAmount, poTotals, subtractMoney } from '@/lib/amounts';
import { emptyPOLine, poLinesProblem } from '@/lib/po-lines';
import { pastRateFor } from '@/lib/past-rate';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';

interface POCreateFormProps {
  sourceRequirement?: SiteRequirement | null;
  onSuccess?: () => void;
  onCancel?: () => void;
}

export function POCreateForm({ sourceRequirement: requestedRequirement, onSuccess, onCancel }: POCreateFormProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();

  const sites = dbStore.getSites();
  const vendors = dbStore.getVendors();
  const allPOs = dbStore.getPOs();
  const itemsMaster = dbStore.getItems();
  const allRequirements = dbStore.getRequirements();
  // A Purchase Head orders only the materials they look after; everyone else who raises POs orders any material
  const approvedRequirements = allRequirements.filter(
    (r) => r.status === 'Approved' && canCreatePOForRequirement(r, currentUser)
  );
  const sourceRequirement =
    requestedRequirement && canCreatePOForRequirement(requestedRequirement, currentUser) ? requestedRequirement : null;
  const inhouseCategories: string[] = INHOUSE_STORE_CATEGORIES.filter((c) => canCreatePOForCategory(c, currentUser));
  const nothingToOrder = approvedRequirements.length === 0 && !sourceRequirement && inhouseCategories.length === 0;
  const advancePayments = dbStore.getAdvancePayments();

  // PO Mode: Site Requirement vs In-House Store Purchase (Spare Parts, Crusher/Plant Parts, Site Maintenance, Shuttering Plates)
  const [poFlowMode, setPoFlowMode] = useState<'requirement' | 'inhouse'>(
    sourceRequirement ? 'requirement' : approvedRequirements.length === 0 ? 'inhouse' : 'requirement'
  );
  const [inhouseCategory, setInhouseCategory] = useState<string>(inhouseCategories[0] ?? '');
  // The requirement photo beside the form (on a phone, pinned above it), to type the PO while reading the slip
  const [photoBeside, setPhotoBeside] = useState(false);

  // Active requirement selection state (only Purchase Head–approved requirements are eligible for PO)
  const [selectedReqId, setSelectedReqId] = useState<string>(
    sourceRequirement && sourceRequirement.status === 'Approved'
      ? sourceRequirement.id
      : approvedRequirements[0]?.id || ''
  );

  const activeRequirement =
    poFlowMode === 'requirement'
      ? (sourceRequirement && sourceRequirement.id === selectedReqId && sourceRequirement.status === 'Approved'
          ? sourceRequirement
          : approvedRequirements.find((r) => r.id === selectedReqId)) || approvedRequirements[0]
      : undefined;

  // Find linked advance payment for the active requirement if any
  const linkedAdvance = activeRequirement
    ? advancePayments.find(
        (a) => a.requirement_id === activeRequirement.id && a.status === 'Paid'
      )
    : undefined;
  const advanceAmount = linkedAdvance ? linkedAdvance.amount : 0;

  // Selected Site (defaults to the requirement's site)
  const initialSite = activeRequirement
    ? sites.find((s) => s.id === activeRequirement.site_id) || sites[0]
    : sites[0];

  const [siteId, setSiteId] = useState<string>(initialSite?.id || '');
  const [siteAddress, setSiteAddress] = useState<string>(initialSite?.address || '');
  const [inchargeName, setInchargeName] = useState<string>(initialSite?.incharge_name || '');
  const [inchargeMobile, setInchargeMobile] = useState<string>(initialSite?.incharge_phone || '');
  // Diesel is bought for one vehicle (gaadi): its number goes on the PO
  const [vehicleNumber, setVehicleNumber] = useState<string>('');
  const [triedSubmit, setTriedSubmit] = useState(false);

  // Vendor
  const vendorFilterCategory =
    poFlowMode === 'inhouse' ? inhouseCategory : activeRequirement?.item_category;
  const categoryMatchedVendors = dbStore.getVendorsForCategory(vendorFilterCategory);
  const [showAllVendors, setShowAllVendors] = useState<boolean>(false);
  const [vendorSearch, setVendorSearch] = useState<string>('');
  const [vendorId, setVendorId] = useState<string>(
    (categoryMatchedVendors[0] || vendors[0])?.id || ''
  );
  const baseVendors =
    !showAllVendors && categoryMatchedVendors.length > 0
      ? categoryMatchedVendors
      : vendors;
  const vendorQuery = vendorSearch.trim().toLowerCase();
  const displayedVendors = vendorQuery
    ? baseVendors.filter(
        (v) =>
          v.name.toLowerCase().includes(vendorQuery) ||
          (v.assigned_owner || '').toLowerCase().includes(vendorQuery) ||
          (v.category || '').toLowerCase().includes(vendorQuery)
      )
    : baseVendors;
  const [showAddVendorModal, setShowAddVendorModal] = useState(false);
  const [newVendorName, setNewVendorName] = useState('');
  const [newVendorGstin, setNewVendorGstin] = useState('');
  const [newVendorContact, setNewVendorContact] = useState('');
  const [newVendorPhone, setNewVendorPhone] = useState('');
  const [newVendorAddress, setNewVendorAddress] = useState('');
  const [newVendorOwner, setNewVendorOwner] = useState('');
  const [newVendorError, setNewVendorError] = useState('');
  // "+ Add" opens the party form: for the purchase team and the Director (Changes.pdf point 6)
  const mayAddParty = canAddParty(currentUser);
  const ownerChoices = creditorOwners(vendors);

  // Delivery & Terms
  const [deliveryDate, setDeliveryDate] = useState<string>('2026-11-28');
  const [terms, setTerms] = useState<string>(
    '1. Material must conform to IS specifications.\n2. GST Invoice, Weighbridge kata slip and Mill Test Certificate mandatory with delivery.\n3. Payment release 30 days after site GRN verification.'
  );
  const [remarks, setRemarks] = useState<string>('Priority project milestone delivery.');
  const [challanRequired, setChallanRequired] = useState<boolean>(true);
  // An advance to ask the Director for, with the PO: an amount or a percentage of its value
  const [advanceWanted, setAdvanceWanted] = useState(false);
  const [advanceBasis, setAdvanceBasis] = useState<'amount' | 'percent'>('percent');
  const [advanceValue, setAdvanceValue] = useState('');

  // An empty line; GST until the item master supplies it (client item 49): diesel is outside GST, the rest 18%
  const emptyLine = (id: string, category?: string) => emptyPOLine(id, category === 'Diesel' ? 0 : 18);

  /**
   * A requirement's lines as PO lines: the name, quantity and unit the site typed, and nothing made up. Rate and
   * freight are left empty for the purchaser (the vendor's last rate for the item shows beside the rate box); a
   * photo or voice requirement gives an empty name and quantity.
   */
  const buildLineItemsForReq = (req: SiteRequirement): POLineItem[] => {
    if (!req) return [];
    if (req.items && req.items.length > 0) {
      return req.items.map((it, idx) => {
        const isSteel = it.category === 'Steel' && !!it.steel_details;
        return {
          ...emptyLine(`item-${idx + 1}`, it.category),
          item_name: it.item_name?.trim() || '',
          specifications: it.specs_or_description?.trim() || '',
          quantity: isSteel ? it.steel_details!.total_ton : it.quantity || 0,
          unit: isSteel ? 'MT' : it.unit || '',
          ...(it.steel_details ? { steel_breakdown: it.steel_details } : {}),
        };
      });
    }
    return [
      {
        ...emptyLine('item-1', req.item_category),
        item_name: req.item_details?.item_name?.trim() || '',
        specifications: req.item_details?.description?.trim() || '',
        quantity: req.steel_details ? req.steel_details.total_ton : req.item_details?.quantity || 0,
        unit: req.steel_details ? 'MT' : req.item_details?.unit || '',
        ...(req.steel_details ? { steel_breakdown: req.steel_details } : {}),
      },
    ];
  };

  // An in-house store purchase starts with one empty line under the chosen category
  const buildInHouseLineItems = (cat: string): POLineItem[] => [{ ...emptyLine('item-1', cat), category: cat }];

  const [lineItems, setLineItems] = useState<POLineItem[]>(
    activeRequirement
      ? buildLineItemsForReq(activeRequirement)
      : buildInHouseLineItems(inhouseCategories[0] ?? '')
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSwitchFlowMode = (mode: 'requirement' | 'inhouse') => {
    setPoFlowMode(mode);
    setErrorMsg('');
    if (mode === 'inhouse') {
      setChallanRequired(false);
      setLineItems(buildInHouseLineItems(inhouseCategory));
    } else if (approvedRequirements[0]) {
      setChallanRequired(true);
      handleSelectRequirement(approvedRequirements[0].id);
    }
  };

  // Handle switching requirement
  const handleSelectRequirement = (newReqId: string) => {
    setSelectedReqId(newReqId);
    const req = approvedRequirements.find((r) => r.id === newReqId);
    if (!req) return;

    // Auto-update site details
    const matchedSite = sites.find((s) => s.id === req.site_id);
    if (matchedSite) {
      setSiteId(matchedSite.id);
      setSiteAddress(matchedSite.address);
      setInchargeName(matchedSite.incharge_name);
      setInchargeMobile(matchedSite.incharge_phone);
    }

    // Auto-populate line items from requirement
    setLineItems(buildLineItemsForReq(req));

    // Auto-select first category-matched vendor if available
    const matched = dbStore.getVendorsForCategory(req.item_category);
    if (matched.length > 0) {
      setVendorId(matched[0].id);
      setShowAllVendors(false);
    }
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

  // Calculations
  const needsVehicleNumber = poNeedsVehicleNumber({ items: lineItems });
  // Kept to the paisa: the grand total is exactly items + GST + freight, as saved and as printed
  const {
    base: totalBaseAmount,
    tax: totalTaxAmount,
    freight: totalFreight,
    grandTotal,
  } = poTotals(lineItems);
  const balancePayable = Math.max(0, subtractMoney(grandTotal, advanceAmount));

  // Line item changes
  const updateLineItem = (index: number, field: keyof POLineItem, val: unknown) => {
    setLineItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index], [field]: val };
      item.amount = lineAmount(item.quantity, item.rate);
      updated[index] = item;
      return updated;
    });
  };

  const addLineItem = () => {
    setLineItems((prev) => [...prev, emptyLine(`item-${Date.now()}`, poFlowMode === 'inhouse' ? inhouseCategory : undefined)]);
  };

  const removeLineItem = (index: number) => {
    if (lineItems.length <= 1) return;
    setLineItems((prev) => prev.filter((_, i) => i !== index));
  };

  // Add a party: the form opens empty, with the creditor owner filled in (the Director picks one)
  const openAddVendor = () => {
    setNewVendorName('');
    setNewVendorGstin('');
    setNewVendorContact('');
    setNewVendorPhone('');
    setNewVendorAddress('');
    setNewVendorOwner(creditorOwnerFor(currentUser, dbStore.getUsers(), ownerChoices));
    setNewVendorError('');
    setShowAddVendorModal(true);
  };

  // Saves only what was typed: no made-up phone, email, address or bank details
  const handleCreateVendor = (e: React.FormEvent) => {
    e.preventDefault();
    setNewVendorError('');
    const name = tidyPartyName(newVendorName);
    const owner = newVendorOwner.replace(/\s+/g, ' ').trim();
    if (!name || !newVendorGstin.trim()) return;
    const same = findSameParty(vendors, name);
    if (same) {
      setNewVendorError(`"${same.name}" is already in the party list. Pick it from the list.`);
      return;
    }
    if (!owner) {
      setNewVendorError('Pick the creditor owner of this party.');
      return;
    }
    try {
      const vendor = dbStore.addVendor(
        {
          name,
          gstin: newVendorGstin.trim(),
          contact_person: newVendorContact.trim(),
          phone: newVendorPhone.trim(),
          email: '',
          address: newVendorAddress.trim(),
          bank_name: '',
          account_number: '',
          ifsc: '',
          assigned_owner: owner,
        },
        currentUser
      );
      setVendorId(vendor.id);
      setVendorSearch('');
      // A new party has no material yet: show every party, so the one just added is in the list and picked
      if (!categoryMatchedVendors.some((v) => v.id === vendor.id)) setShowAllVendors(true);
      setShowAddVendorModal(false);
    } catch (err) {
      setNewVendorError(err instanceof Error ? err.message : 'The party could not be added.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (poFlowMode === 'inhouse' && !canCreatePOForCategory(inhouseCategory, currentUser)) {
      setErrorMsg('You can raise a Purchase Order only for the materials you look after.');
      return;
    }

    if (poFlowMode === 'requirement' && (!activeRequirement || !selectedReqId || activeRequirement.status !== 'Approved')) {
      setErrorMsg('Purchase Order cannot be created: Requirement must be approved by the Purchase Head first.');
      return;
    }

    const selectedVendor = vendors.find((v) => v.id === vendorId);
    const selectedSite = sites.find((s) => s.id === siteId);

    if (!selectedVendor || !selectedSite) {
      setErrorMsg('Please select a valid site and vendor.');
      return;
    }

    if (lineItems.length === 0) {
      setErrorMsg('Please add at least one material line item.');
      return;
    }
    const lineProblem = poLinesProblem(lineItems);
    if (lineProblem) {
      setTriedSubmit(true);
      setErrorMsg(lineProblem);
      return;
    }

    const vehicleProblem = poVehicleNumberProblem({ items: lineItems, vehicle_number: vehicleNumber });
    if (vehicleProblem) {
      setTriedSubmit(true);
      setErrorMsg(vehicleProblem);
      return;
    }

    const advanceAsk = advanceBasis === 'percent' ? { percent: Number(advanceValue) } : { amount: Number(advanceValue) };
    if (advanceWanted) {
      const advanceProblem = advanceRequestProblem(
        { id: 'new', po_number: 'This PO', status: 'Issued', grand_total: grandTotal },
        advanceAmountFor({ grand_total: grandTotal }, advanceAsk),
        linkedAdvance ? [linkedAdvance] : [],
        advanceAsk.percent
      );
      if (advanceProblem) {
        setErrorMsg(`Advance: ${advanceProblem}`);
        return;
      }
    }

    setIsSubmitting(true);

    try {
      const createdPO = dbStore.createPO(
        {
          requirement_id: poFlowMode === 'inhouse' ? '' : activeRequirement!.id,
          site_id: selectedSite.id,
          site_name: selectedSite.name,
          site_address: siteAddress,
          site_incharge_name: inchargeName,
          site_incharge_mobile: inchargeMobile,
          ...(needsVehicleNumber ? { vehicle_number: vehicleNumber } : {}),
          vendor_id: selectedVendor.id,
          vendor_name: selectedVendor.name,
          vendor_gstin: selectedVendor.gstin,
          vendor_phone: selectedVendor.phone,
          vendor_address: selectedVendor.address,
          items: lineItems,
          total_base_amount: totalBaseAmount,
          total_tax_amount: totalTaxAmount,
          total_freight: totalFreight,
          grand_total: grandTotal,
          advance_amount_paid: advanceAmount,
          balance_payable: balancePayable,
          delivery_date: deliveryDate,
          terms_and_conditions: terms,
          remarks,
          status: 'Issued',
          is_inhouse_store: poFlowMode === 'inhouse',
          challan_required: poFlowMode === 'inhouse' ? false : challanRequired,
          created_by_id: currentUser.id,
          created_by_name: currentUser.name,
        },
        currentUser.name,
        currentUser.role
      );
      if (advanceWanted) {
        dbStore.requestPOAdvance(createdPO.id, advanceAsk, { id: currentUser.id, name: currentUser.name, role: currentUser.role });
      }

      playChime('success');
      try {
        confetti({
          particleCount: 70,
          spread: 80,
          origin: { y: 0.6 },
        });
      } catch {
        // ignore
      }

      setTimeout(() => {
        setIsSubmitting(false);
        if (onSuccess) onSuccess();
      }, 450);
    } catch (err) {
      console.error('Create PO failed', err);
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Failed to submit Purchase Order for approval.');
      setIsSubmitting(false);
    }
  };

  const selectedVendor = vendors.find((v) => v.id === vendorId);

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
                <label htmlFor="new-vendor-gstin" className="block text-slate-400 mb-1">GSTIN Number *</label>
                <input
                  id="new-vendor-gstin"
                  type="text"
                  required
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

      {(() => {
        const photoUrl = poFlowMode === 'requirement' && activeRequirement ? requirementReference(activeRequirement)?.photoUrl : undefined;
        const besideUrl = photoBeside && photoUrl ? photoUrl : undefined;
        const enlarge = (url: string) =>
          activeRequirement &&
          openLightbox({
            url,
            title: `Requirement photo: ${activeRequirement.id}`,
            subtitle: `${activeRequirement.item_category} at ${activeRequirement.site_name}, from ${activeRequirement.requested_by_name}`,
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
                {activeRequirement.id}: {activeRequirement.item_category}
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
      <form onSubmit={handleSubmit} className="space-y-4 text-xs min-w-0">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center gap-2">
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
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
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
                disabled={inhouseCategories.length === 0}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                  poFlowMode === 'inhouse'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-400 hover:text-white disabled:opacity-40'
                }`}
              >
                In-House Store (No Req)
              </button>
            </div>
          </div>

          {poFlowMode === 'inhouse' ? (
            <div className="space-y-2">
              <div className="p-2.5 rounded-xl bg-teal-500/10 border border-teal-500/30 text-xs text-teal-300">
                <strong>In-House Store Purchase Lifecycle:</strong> PO → GRN → Invoice → Payment (No Site Requirement or Challan required).
              </div>
              <div>
                <label className="block text-slate-300 mb-1 text-xs font-semibold">
                  In-House Store Category (Spare Parts / Crusher &amp; Plant Parts / Site Maintenance / Shuttering Plates / Mess) *
                </label>
                <select
                  value={inhouseCategory}
                  onChange={(e) => {
                    const cat = e.target.value;
                    setInhouseCategory(cat);
                    setLineItems(buildInHouseLineItems(cat));
                  }}
                  className="w-full h-10 rounded-xl bg-slate-950 border border-teal-500/40 px-3 text-slate-100 font-bold text-xs focus:outline-none focus:border-teal-400 cursor-pointer"
                >
                  {sortNamesAZ(inhouseCategories).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>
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
                className="w-full h-11 rounded-xl bg-slate-950 border border-amber-500/40 px-3 text-slate-100 font-bold text-xs focus:outline-none focus:border-amber-400 cursor-pointer"
                required
              >
                {sortAZ(approvedRequirements, (r) => r.id).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} • {r.site_name} • {r.item_category} [{r.status}] (Requested by: {r.requested_by_name})
                  </option>
                ))}
              </select>
              {activeRequirement && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-300 border-t border-amber-500/20">
                  <span>
                    Site: <strong className="text-slate-100">{activeRequirement.site_name}</strong> • Material: <strong className="text-amber-700 dark:text-amber-300">{activeRequirement.item_category}</strong>
                  </span>
                  <span>
                    Required by: <strong className="text-slate-200">{formatDate(activeRequirement.required_by_date)}</strong>
                  </span>
                </div>
              )}
            </>
          )}

          {/* Advance Payment Notice if already disbursed */}
          {linkedAdvance && (
            <div className="p-2.5 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-300 flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5 font-bold">
                <Banknote className="w-4 h-4 text-purple-400" />
                <span>Advance Disbursed: {formatINR(linkedAdvance.amount)} (UTR: {linkedAdvance.utr_reference})</span>
              </div>
              <span className="text-xs text-purple-300/80 bg-purple-500/20 px-2 py-0.5 rounded font-bold">
                Auto-Deducted from PO
              </span>
            </div>
          )}
        </div>

        {/* STEP 2: SITE DELIVERY DESTINATION & INCHARGE */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <span className="font-bold text-amber-400 block text-xs">
            2. Site Delivery Destination & Incharge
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
                className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold"
                required
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Site Incharge Mobile *</label>
              <input
                type="text"
                value={inchargeMobile}
                onChange={(e) => setInchargeMobile(e.target.value)}
                className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-mono"
                required
              />
            </div>
          </div>

          {needsVehicleNumber && (
            <VehicleNumberField
              value={vehicleNumber}
              onChange={setVehicleNumber}
              showProblem={triedSubmit}
              labelClassName="block text-slate-400 mb-1"
              inputClassName="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-mono font-bold"
            />
          )}
        </div>

        {/* STEP 3: VENDOR SELECTION */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-amber-400 text-xs">3. Supplier / Vendor Party</span>
              {activeRequirement && categoryMatchedVendors.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllVendors((prev) => !prev)}
                  className="text-xs font-bold px-2 py-0.5 rounded-full border border-teal-500/30 bg-teal-500/10 text-teal-400 hover:bg-teal-500/20 transition-colors"
                >
                  {showAllVendors
                    ? `All ${vendors.length} Vendors • Filter to ${activeRequirement.item_category} (${categoryMatchedVendors.length})`
                    : `${categoryMatchedVendors.length} Approved for ${activeRequirement.item_category} • Show all ${vendors.length}`}
                </button>
              )}
            </div>
            {mayAddParty && (
              <button
                type="button"
                onClick={openAddVendor}
                className="text-amber-400 hover:underline text-xs font-bold flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('add_new_vendor')}</span>
              </button>
            )}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={vendorSearch}
              onChange={(e) => setVendorSearch(e.target.value)}
              placeholder="Search vendor party by name, category, or owner (e.g. Vijay Sir, Bitumen)..."
              className="w-full h-9 pl-8 pr-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">
                {t('vendor_party')} * ({displayedVendors.length} shown)
              </label>
              <select
                value={vendorId}
                onChange={(e) => (e.target.value === ADD_OPTION_VALUE ? openAddVendor() : setVendorId(e.target.value))}
                data-testid="po-vendor-select"
                className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold"
              >
                {!vendorId && (
                  <option value="" disabled>
                    Select party…
                  </option>
                )}
                {mayAddParty && (
                  <option value={ADD_OPTION_VALUE} className="font-bold text-amber-500">
                    {t('add_new_vendor')}
                  </option>
                )}
                {/* The party picked stays in the list while a search hides it, so the box always shows it */}
                {sortAZ(
                  selectedVendor && !displayedVendors.some((v) => v.id === selectedVendor.id)
                    ? [selectedVendor, ...displayedVendors]
                    : displayedVendors,
                  (v) => v.name
                ).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.assigned_owner && v.assigned_owner !== 'General' ? ` (${v.assigned_owner})` : ''}
                  </option>
                ))}
              </select>
              {selectedVendor && (selectedVendor.category || selectedVendor.assigned_owner) && (
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                  {(selectedVendor.categories || (selectedVendor.category ? [selectedVendor.category] : [])).map((cat) => (
                    <span
                      key={cat}
                      className="text-xs font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20"
                    >
                      {cat}
                    </span>
                  ))}
                  {selectedVendor.assigned_owner && selectedVendor.assigned_owner !== 'General' && (
                    <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                      Owner: {selectedVendor.assigned_owner}
                    </span>
                  )}
                </div>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-slate-400">GSTIN & Contact</label>
                {selectedVendor?.gstin && (
                  <span
                    className={`text-xs font-mono font-bold px-1.5 py-0.5 rounded ${
                      validateIndianGSTIN(selectedVendor.gstin)
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {validateIndianGSTIN(selectedVendor.gstin) ? 'Valid 15-Digit GSTIN ✓' : 'Check GSTIN Format'}
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled
                value={`${selectedVendor?.gstin || ''} • ${selectedVendor?.phone || ''}`}
                className="w-full h-10 rounded-xl bg-slate-900/60 border border-slate-800 px-3 text-slate-400"
              />
            </div>
          </div>

        </div>

        {/* STEP 4: MATERIAL ITEMS CART */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-400 text-xs">4. Material Line Items (Cart)</span>
            <button
              type="button"
              onClick={addLineItem}
              className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('add_line_item')}</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {lineItems.map((item, idx) => {
              // What this vendor last charged for this item: a hint only, never filled in
              const pastRate = pastRateFor(allPOs, vendorId, item.item_name);
              return (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex-1">
                    <input
                      type="text"
                      value={item.item_name}
                      onChange={(e) => updateLineItem(idx, 'item_name', e.target.value)}
                      placeholder="Material Name"
                      className="w-full h-8 bg-transparent font-bold text-slate-100 border-b border-slate-700 focus:outline-none focus:border-amber-500 text-xs"
                      required
                    />
                  </div>
                  {lineItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeLineItem(idx)}
                      className="text-slate-500 hover:text-rose-400 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                  <div>
                    <label className="text-xs text-slate-500 block">Quantity</label>
                    <NumberField
                      decimals={3}
                      value={item.quantity}
                      onValueChange={(v) => updateLineItem(idx, 'quantity', v ?? 0)}
                      aria-label={`Line ${idx + 1} quantity`}
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100 font-bold"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500 block">Unit</label>
                    <input
                      type="text"
                      value={item.unit}
                      onChange={(e) => updateLineItem(idx, 'unit', e.target.value)}
                      aria-label={`Line ${idx + 1} unit`}
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500 block">{t('base_rate')}</label>
                    <NumberField
                      decimals={2}
                      value={item.rate}
                      onValueChange={(v) => updateLineItem(idx, 'rate', v ?? 0)}
                      aria-label={`Line ${idx + 1} rate`}
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-amber-400 font-bold"
                      required
                    />
                    {pastRate && (
                      <p className="mt-0.5 text-xs text-slate-400" data-testid="past-rate">
                        Last {formatINR(pastRate.rate)}/{pastRate.unit || 'unit'} on {formatDate(pastRate.date)}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="text-xs text-slate-500 block">{t('gst_percent')}</label>
                    <select
                      value={item.gst_percent}
                      onChange={(e) =>
                        updateLineItem(idx, 'gst_percent', parseFloat(e.target.value) || 0)
                      }
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100"
                    >
                      <option value="0">0%</option>
                      <option value="5">5%</option>
                      <option value="12">12%</option>
                      <option value="18">18%</option>
                      <option value="28">28%</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-slate-500 block">{t('freight')}</label>
                    <NumberField
                      decimals={2}
                      value={item.freight_amount}
                      onValueChange={(v) => updateLineItem(idx, 'freight_amount', v ?? 0)}
                      aria-label={`Line ${idx + 1} freight`}
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100"
                    />
                  </div>
                </div>
                {(() => {
                  const matchedMaster = itemsMaster.find((m) =>
                    item.item_name.toLowerCase().includes(m.name.toLowerCase()) ||
                    item.item_name.toLowerCase().includes(m.category.toLowerCase())
                  );
                  const baseline = matchedMaster?.typical_rate || pastRate?.rate || 0;
                  const variance = calculateRateVariance(item.rate, baseline, 10);
                  if (!variance.isHighVariance) return null;
                  return (
                    <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-1.5 font-semibold">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>
                        Rate Variance Alert: Quoted rate {formatINR(item.rate)} is +{variance.variancePct}% above typical baseline ({formatINR(baseline)}).
                      </span>
                    </div>
                  );
                })()}
              </div>
              );
            })}
          </div>

          {/* Pricing Totals Box */}
          <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-400">
              <span>Base Value:</span>
              <span>{formatINR(totalBaseAmount)}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>GST Tax Amount:</span>
              <span>{formatINR(totalTaxAmount)}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Freight Charges:</span>
              <span>{formatINR(totalFreight)}</span>
            </div>
            <div className="flex justify-between text-slate-100 font-extrabold text-sm pt-1 border-t border-slate-800">
              <span>{t('grand_total')}:</span>
              <span className="text-amber-400">{formatINR(grandTotal)}</span>
            </div>

            {advanceAmount > 0 && (
              <>
                <div className="flex justify-between text-emerald-400 font-semibold pt-1">
                  <span>Less Advance Paid:</span>
                  <span>-{formatINR(advanceAmount)}</span>
                </div>
                <div className="flex justify-between text-slate-100 font-extrabold border-t border-slate-800 pt-1">
                  <span>Net Balance Payable:</span>
                  <span className="text-emerald-400">{formatINR(balancePayable)}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* STEP 5: EXPECTED DELIVERY & REMARKS */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="po-delivery-date" className="block text-slate-400 mb-1">{t('delivery_date')} *</label>
            <DateField
              id="po-delivery-date"
              value={deliveryDate}
              onChange={setDeliveryDate}
              className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 focus:outline-none focus:border-amber-500"
              required
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Remarks / Dispatch Notes</label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {/* STEP 6: DELIVERY CHALLAN REQUIREMENT */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="font-bold text-amber-400 block text-xs">
                6. Is Delivery Challan Required for this PO? *
              </span>
              <span className="text-xs text-slate-400">
                Choose No for service, transport, or direct-invoice POs that skip site challan/kata entry.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setChallanRequired(true)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                  challanRequired
                    ? 'bg-teal-600 text-white border-teal-500 shadow-sm'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                Yes, Required
              </button>
              <button
                type="button"
                onClick={() => setChallanRequired(false)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                  !challanRequired
                    ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                No, Not Required
              </button>
            </div>
          </div>
        </div>

        {/* Advance to the vendor, approved by the Director before it is paid */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2" data-testid="po-advance-ask">
          <label className="flex items-center gap-2 font-bold text-amber-400 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={advanceWanted}
              onChange={(e) => setAdvanceWanted(e.target.checked)}
              className="w-4 h-4 accent-amber-500"
            />
            This PO needs an advance to the vendor
          </label>
          {advanceWanted && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex gap-2 shrink-0" role="radiogroup" aria-label="Advance as">
                {(['percent', 'amount'] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    role="radio"
                    aria-checked={advanceBasis === b}
                    onClick={() => setAdvanceBasis(b)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                      advanceBasis === b ? 'bg-teal-600 text-white border-teal-500' : 'bg-slate-900 text-slate-400 border-slate-800'
                    }`}
                  >
                    {b === 'percent' ? '% of PO value' : 'Amount (₹)'}
                  </button>
                ))}
              </div>
              <NumberField
                decimals={2}
                max={advanceBasis === 'percent' ? 100 : undefined}
                value={Number(advanceValue) || undefined}
                onValueChange={(v) => setAdvanceValue(v === undefined ? '' : String(v))}
                placeholder={advanceBasis === 'percent' ? 'e.g. 20' : 'e.g. 100000'}
                aria-label={advanceBasis === 'percent' ? 'Advance as a percentage of the PO value' : 'Advance amount in rupees'}
                className="w-full sm:w-40 h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 focus:outline-none focus:border-amber-500"
              />
              <span className="text-xs text-slate-400">
                {Number(advanceValue) > 0 &&
                  `${formatINR(
                    advanceAmountFor({ grand_total: grandTotal }, advanceBasis === 'percent' ? { percent: Number(advanceValue) } : { amount: Number(advanceValue) })
                  )}. `}
                The Director approves it before it is paid.
              </span>
            </div>
          )}
        </div>

        {/* STEP 7: TERMS & CONDITIONS */}
        <div>
          <label className="block text-slate-400 mb-1">{t('terms_conditions')}</label>
          <textarea
            rows={2}
            value={terms}
            onChange={(e) => setTerms(e.target.value)}
            className="w-full rounded-xl bg-slate-950 border border-slate-800 p-2 text-slate-100 focus:outline-none focus:border-amber-500 text-xs"
          />
        </div>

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
              <span>
                Issue Purchase Order (
                {poFlowMode === 'inhouse'
                  ? `In-House Store • ${inhouseCategory}`
                  : `Linked to ${activeRequirement?.id || ''}`}
                )
              </span>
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
          {requirement.id}: {requirement.item_category} at {requirement.site_name}, raised by {requirement.requested_by_name} on{' '}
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
