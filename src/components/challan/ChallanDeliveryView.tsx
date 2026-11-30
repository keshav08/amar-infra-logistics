'use client';

import React, { useState } from 'react';
import { PurchaseOrder, ChallanLine, GRNAttachments, AttachmentTimestamps } from '@/types';
import { dbStore } from '@/lib/db-store';
import {
  isSiteVisibleToUser,
  isPOVisibleToUser,
  isChallanVisibleToUser,
  isRequirementVisibleToUser,
} from '@/lib/access-scope';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useLightbox } from '@/context/LightboxContext';
import { offlineSyncManager } from '@/lib/offline-sync';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import { isInHouseStoreCategory } from '@/lib/inhouse-store';
import {
  validateIndianVehicleNumber,
  validateIndianEWayBill,
  formatVehicleNumber,
  compressAndWatermarkImage,
  formatDate,
} from '@/lib/utils';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';
import {
  Truck,
  AlertTriangle,
  Scale,
  Loader2,
  ArrowRight,
  Upload,
  X,
  Eye,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface ChallanDeliveryViewProps {
  preselectedPO?: PurchaseOrder | null;
  onSuccess?: () => void;
  onCancel?: () => void;
}

export function ChallanDeliveryView({ preselectedPO, onSuccess, onCancel }: ChallanDeliveryViewProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const { openLightbox } = useLightbox();

  const allUsers = dbStore.getUsers();
  const sites = dbStore.getSites().filter((s) => isSiteVisibleToUser(s.id, currentUser));
  const allPOs = dbStore
    .getPOs()
    .filter(
      (p) =>
        p.status !== 'Pending Approval' &&
        p.status !== 'Received' &&
        p.status !== 'Cancelled' &&
        p.challan_required !== false &&
        isPOVisibleToUser(p, currentUser, allUsers)
    );
  const allChallans = dbStore
    .getChallans()
    .filter((c) => isChallanVisibleToUser(c, currentUser));

  // PO Reference selection
  const [selectedPOId, setSelectedPOId] = useState<string>(
    preselectedPO?.id || (allPOs[0]?.id || '')
  );

  const isInHouseReqSelection = selectedPOId.startsWith('req:');
  const approvedInHouseReqs = dbStore
    .getRequirements()
    .filter(
      (r) =>
        r.status === 'Approved' &&
        !r.po_id &&
        isInHouseStoreCategory(r.item_category) &&
        isRequirementVisibleToUser(r, currentUser, allUsers)
    );
  const activeInHouseReq = isInHouseReqSelection
    ? approvedInHouseReqs.find((r) => r.id === selectedPOId.slice(4))
    : undefined;
  const activePO =
    selectedPOId && !isInHouseReqSelection
      ? allPOs.find((p) => p.id === selectedPOId) ||
        (preselectedPO?.id === selectedPOId ? preselectedPO : undefined)
      : undefined;
  const linkedRequirement =
    activeInHouseReq ||
    (activePO?.requirement_id ? dbStore.getRequirementById(activePO.requirement_id) : undefined);

  // Approved Shop / Vendor options filtered by the item(s) for which the PO/Requirement is issued
  const allVendors = dbStore.getVendors();
  const poVendorOptions = (() => {
    if (activeInHouseReq) {
      return [
        {
          id: 'inhouse-central-store',
          name: 'In-House Central Store',
          category: activeInHouseReq.item_category,
          assigned_owner: 'Central Store',
          gstin: '',
          contact_person: 'Store Incharge',
          phone: '',
          email: '',
          address: '',
          bank_name: '',
          account_number: '',
          ifsc: '',
          last_rates: [],
        },
        ...dbStore.getVendorsForCategory(activeInHouseReq.item_category),
      ];
    }
    if (!activePO) return allVendors;
    const queries = [
      ...(linkedRequirement?.item_category ? [linkedRequirement.item_category] : []),
      ...(activePO.items || []).map((it) => it.item_name),
    ];
    const matchedMap = new Map<string, (typeof allVendors)[number]>();
    queries.forEach((q) => {
      dbStore.getVendorsForCategory(q).forEach((v) => {
        matchedMap.set(v.id, v);
      });
    });
    const list = matchedMap.size > 0 ? Array.from(matchedMap.values()) : [...allVendors];
    if (
      activePO.vendor_name &&
      !list.some((v) => v.name.toLowerCase() === activePO.vendor_name.toLowerCase())
    ) {
      const exact = allVendors.find((v) => v.id === activePO.vendor_id);
      if (exact) list.unshift(exact);
    }
    return list;
  })();

  // Site From and Site To (Destination locked to requirement/PO site when linked)
  const lockedSiteId = linkedRequirement?.site_id || activePO?.site_id || '';
  const [siteFrom, setSiteFrom] = useState<string>(
    activePO?.vendor_name || poVendorOptions[0]?.name || ''
  );
  const [siteToId, setSiteToId] = useState<string>(lockedSiteId || (sites[0]?.id || ''));
  const effectiveSiteToId = lockedSiteId || siteToId;
  const [deliveryDate, setDeliveryDate] = useState<string>(new Date().toISOString().substring(0, 10));

  // Vehicle, Particular & Actual Qty
  const [particular, setParticular] = useState<string>(
    activePO?.items?.map((it) => it.item_name).join(', ') || ''
  );
  const [vehicleNumber, setVehicleNumber] = useState<string>('CG-04-JB-8821');
  const [ewayBillNumber, setEwayBillNumber] = useState<string>('');
  const [vehicleError, setVehicleError] = useState<string>('');
  const [kataGross, setKataGross] = useState<number>(42.5);
  const [kataTare, setKataTare] = useState<number>(14.2);
  const [remarks, setRemarks] = useState<string>('Delivered at site bay. Weight verified on Dharamkanta.');

  // Attachments
  const [attachments, setAttachments] = useState<GRNAttachments>({});
  const [, setTimestamps] = useState<AttachmentTimestamps>({});
  const [activeUploadingSlot, setActiveUploadingSlot] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Existing chronological challans for this PO
  const existingChallansForPO = allChallans.filter((c) => c.po_id === activePO?.id);

  // Editable Lot Inputs for this current Challan
  const initialLineState = (activePO?.items || []).map((it) => {
    // Cumulative sent so far
    let prevSent = 0;
    existingChallansForPO.forEach((c) => {
      c.lines.forEach((l) => {
        if (l.item_name.toLowerCase().includes(it.item_name.toLowerCase())) {
          prevSent += l.qty_sent_site;
        }
      });
    });

    const defaultSent = Math.max(0, it.quantity - prevSent);
    const defaultReceived = defaultSent; // default matches sent

    return {
      po_line_id: it.id,
      item_name: it.item_name,
      qty_required_po: it.quantity,
      qty_received_shop: defaultReceived,
      qty_sent_site: defaultSent,
    };
  });

  const [currentLines, setCurrentLines] = useState(initialLineState);

  // Recalculate lines when PO or In-House Store Requirement changes
  React.useEffect(() => {
    if (activeInHouseReq) {
      const t = setTimeout(() => {
        setSiteToId(activeInHouseReq.site_id);
        setSiteFrom('In-House Central Store');
        const itemLabel = activeInHouseReq.item_details?.item_name || activeInHouseReq.item_category;
        const qty = activeInHouseReq.item_details?.quantity || 1;
        setParticular(itemLabel);
        setCurrentLines([
          {
            po_line_id: `req-${activeInHouseReq.id}`,
            item_name: itemLabel,
            qty_required_po: qty,
            qty_received_shop: qty,
            qty_sent_site: qty,
          },
        ]);
      }, 0);
      return () => clearTimeout(t);
    }
    if (!activePO) return;
    const t = setTimeout(() => {
      setSiteToId(activePO.site_id);
      setSiteFrom(activePO.vendor_name || '');
      setParticular(activePO.items?.map((it) => it.item_name).join(', ') || '');
      const lines = (activePO.items || []).map((it) => {
        let prevSent = 0;
        existingChallansForPO.forEach((c) => {
          c.lines.forEach((l) => {
            if (l.item_name.toLowerCase().includes(it.item_name.toLowerCase())) {
              prevSent += l.qty_sent_site;
            }
          });
        });
        const defaultSent = Math.max(0, it.quantity - prevSent);
        return {
          po_line_id: it.id,
          item_name: it.item_name,
          qty_required_po: it.quantity,
          qty_received_shop: defaultSent,
          qty_sent_site: defaultSent,
        };
      });
      setCurrentLines(lines);
    }, 0);
    return () => clearTimeout(t);
  }, [activePO, activeInHouseReq, existingChallansForPO]);

  const handleLineChange = (index: number, field: 'qty_received_shop' | 'qty_sent_site', val: number) => {
    setCurrentLines((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: val };
      return copy;
    });
  };

  const handleVehicleChange = (val: string) => {
    setVehicleNumber(val);
    if (val.trim().length > 4) {
      const isValid = validateIndianVehicleNumber(val);
      if (!isValid) {
        setVehicleError('Invalid Indian registration format (e.g. CG-04-JB-8821)');
      } else {
        setVehicleError('');
      }
    }
  };

  const handleFileUpload = async (slot: keyof GRNAttachments, file: File) => {
    setActiveUploadingSlot(slot);
    try {
      const targetSite = sites.find((s) => s.id === effectiveSiteToId);
      const siteCode = targetSite ? targetSite.code : 'SITE';
      const compressedDataUrl = await compressAndWatermarkImage(
        file,
        siteCode,
        siteToId,
        vehicleNumber || 'CG04'
      );
      const uploadedUrl = await uploadDocumentToCloud(compressedDataUrl, {
        fileName: `challan-${slot}-${vehicleNumber || 'truck'}.jpg`,
        folder: 'challan-evidence',
      });
      setAttachments((prev) => ({ ...prev, [slot]: uploadedUrl }));
      setTimestamps((prev) => ({ ...prev, [slot]: new Date().toISOString() }));
    } catch (err) {
      console.error('Image compression failed:', err);
    } finally {
      setActiveUploadingSlot(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!siteFrom.trim()) {
      setErrorMsg('Please enter From (Source / Shop / Vendor).');
      return;
    }

    if (!siteToId.trim()) {
      setErrorMsg('Please select To (Destination Site).');
      return;
    }

    if (!vehicleNumber.trim()) {
      setErrorMsg('Please enter Vehicle Number.');
      return;
    }

    if (vehicleNumber.trim().length > 4 && !validateIndianVehicleNumber(vehicleNumber)) {
      setErrorMsg('Please enter a valid vehicle registration number (e.g. CG-04-JB-8821).');
      return;
    }

    if (!particular.trim()) {
      setErrorMsg('Please enter Particular (material / item description).');
      return;
    }

    if (ewayBillNumber.trim() && !validateIndianEWayBill(ewayBillNumber)) {
      setErrorMsg('GST E-Way Bill number must be a valid 12-digit numeric code (e.g. 421009881234).');
      return;
    }

    setIsSubmitting(true);

    try {
      const targetSite = sites.find((s) => s.id === effectiveSiteToId);
      const poRefCode = activePO ? activePO.po_number.replace('PO-', '') : 'DIRECT';
      const challanNumber = `CHAL/${poRefCode}/${existingChallansForPO.length + 1}`;

      // Calculate Running Totals per PO line, or fallback to Particular line if standalone
      const challanLines: ChallanLine[] =
        currentLines.length > 0
          ? currentLines.map((line, idx) => {
              let prevSent = 0;
              let prevReceived = 0;
              existingChallansForPO.forEach((c) => {
                c.lines.forEach((l) => {
                  if (l.item_name.toLowerCase().includes(line.item_name.toLowerCase())) {
                    prevSent += l.qty_sent_site;
                    prevReceived += l.qty_received_shop;
                  }
                });
              });

              const cumSent = prevSent + line.qty_sent_site;
              const cumReceived = prevReceived + line.qty_received_shop;
              const outstanding = Math.max(0, line.qty_required_po - cumSent);
              const stock = Math.max(0, cumReceived - cumSent);

              return {
                id: `cl-${Date.now()}-${idx}`,
                challan_id: '',
                po_line_id: line.po_line_id,
                item_name: line.item_name,
                qty_received_shop: line.qty_received_shop,
                qty_required_po: line.qty_required_po,
                qty_sent_site: line.qty_sent_site,
                outstanding_qty: outstanding,
                stock_qty: stock,
              };
            })
          : [
              {
                id: `cl-direct-${poRefCode}-${existingChallansForPO.length + 1}`,
                challan_id: '',
                po_line_id: 'direct-1',
                item_name: particular.trim(),
                qty_received_shop: 1,
                qty_required_po: 1,
                qty_sent_site: 1,
                outstanding_qty: 0,
                stock_qty: 0,
              },
            ];

      const computedNetWeight = Math.max(0, Number((kataGross - kataTare).toFixed(2)));
      const dispatchedSum = challanLines.reduce((sum, l) => sum + (l.qty_sent_site || 0), 0);
      const dynamicActualQty = computedNetWeight > 0 ? computedNetWeight : dispatchedSum;

      const challanPayload = {
        challan_number: challanNumber,
        po_id: activePO?.id || '',
        po_number: activePO?.po_number || (activeInHouseReq ? 'IN-HOUSE-STORE' : 'STANDALONE'),
        requirement_id: activeInHouseReq?.id || activePO?.requirement_id,
        vendor_id: activePO?.vendor_id || (activeInHouseReq ? 'inhouse-central-store' : 'direct'),
        vendor_name: activePO?.vendor_name || siteFrom.trim(),
        site_from_id: 'shop-vendor',
        site_from_name: siteFrom.trim(),
        site_to_id: effectiveSiteToId,
        site_to_name: targetSite ? targetSite.name : linkedRequirement?.site_name || activePO?.site_name || 'Project Site',
        date: deliveryDate || new Date().toISOString().substring(0, 10),
        vehicle_number: formatVehicleNumber(vehicleNumber),
        eway_bill_number: ewayBillNumber.replace(/\s+/g, '').trim() || undefined,
        actual_qty: dynamicActualQty,
        lines: challanLines,
        attachments,
        remarks: remarks || particular.trim(),
        created_by_id: currentUser.id,
        created_by_name: currentUser.name,
      };

      if (!offlineSyncManager.isOnline()) {
        offlineSyncManager.enqueue('CREATE_CHALLAN', challanPayload);
      }

      dbStore.addChallan(
        challanPayload,
        currentUser.name,
        currentUser.role
      );

      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
      } catch {}

      setIsSubmitting(false);
      if (onSuccess) onSuccess();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record Delivery Challan.');
      setIsSubmitting(false);
    }
  };

  const uploadSlots: { key: keyof GRNAttachments; label: string; desc: string }[] = [
    { key: 'site_slip', label: '1. Site Receiving Slip', desc: 'Signed site indent' },
    { key: 'bill', label: '2. Vendor Bill / Challan', desc: 'Driver tax copy' },
    { key: 'vehicle_photo_front', label: '3. Vehicle Front View', desc: 'Visible license plate' },
    { key: 'vehicle_photo_back', label: '4. Vehicle Back / Cargo', desc: 'Loaded bed view' },
    { key: 'weighbridge_parchi', label: '5. Kata Parchi', desc: 'Gross & Tare slips' },
    { key: 'receipt_register', label: '6. Receipt Register', desc: 'Security logbook' },
  ];

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      {/* Workflow Stepper */}
      <WorkflowStepper currentStep="challan" />

      <form onSubmit={handleSubmit} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-[#22365A] rounded-2xl p-4 sm:p-6 shadow-sm space-y-5 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#22365A] pb-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold flex flex-wrap items-center gap-2">
                <span>{t('challan_entry_title')}</span>
                {activePO && (
                  <span className="text-xs px-2 py-0.5 rounded bg-teal-500/20 text-teal-700 dark:text-teal-300 font-mono">
                    PO: {activePO.po_number}
                  </span>
                )}
                {(activeInHouseReq?.id || activePO?.requirement_id) && (
                  <span className="text-xs px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-mono">
                    Req: {activeInHouseReq?.id || activePO?.requirement_id}
                  </span>
                )}
                {activeInHouseReq && (
                  <span className="text-[11px] px-2 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 font-bold">
                    In-House Store (REQ → Challan → GRN)
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('challan_entry_subtitle')}
              </p>
            </div>
          </div>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white"
            >
              Cancel
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Section 1: Header - PO Reference, From & To, Date */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] space-y-3">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
            1. Challan Header &amp; Route Information
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Target PO / In-House Requirement
              </label>
              <select
                value={selectedPOId}
                onChange={(e) => setSelectedPOId(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
              >
                <option value="">Standalone / No PO</option>
                {approvedInHouseReqs.length > 0 && (
                  <optgroup label="In-House Store Requirements (REQ → Challan → GRN)">
                    {approvedInHouseReqs.map((r) => (
                      <option key={`req:${r.id}`} value={`req:${r.id}`}>
                        {r.id} • {r.item_category} ({r.site_name})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Approved Purchase Orders">
                  {allPOs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.po_number}
                      {p.requirement_id ? ` • ${p.requirement_id}` : ''} ({p.vendor_name})
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                From (Shop / Vendor) * ({poVendorOptions.length})
              </label>
              <select
                value={siteFrom}
                onChange={(e) => setSiteFrom(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                required
              >
                {poVendorOptions.map((v) => (
                  <option key={v.id} value={v.name}>
                    {v.name}
                    {v.assigned_owner && v.assigned_owner !== 'General' ? ` (${v.assigned_owner})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                To (Destination Site) *
                {lockedSiteId && (
                  <span className="ml-1.5 text-[9px] font-bold text-teal-600 dark:text-teal-400">
                    (Fixed from Requirement)
                  </span>
                )}
              </label>
              {lockedSiteId ? (
                <div className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 font-semibold flex items-center truncate cursor-not-allowed">
                  {(() => {
                    const lockedSite = sites.find((s) => s.id === lockedSiteId);
                    return lockedSite
                      ? `${lockedSite.code} - ${lockedSite.name}`
                      : linkedRequirement?.site_name || activePO?.site_name || lockedSiteId;
                  })()}
                </div>
              ) : (
                <select
                  value={effectiveSiteToId}
                  onChange={(e) => setSiteToId(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  required
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} - {s.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Particular *
              </label>
              <input
                type="text"
                value={particular}
                onChange={(e) => setParticular(e.target.value)}
                placeholder="e.g. TMT Steel 12mm / Cement 500 Bags"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Challan Delivery Date (Optional)
              </label>
              <input
                type="date"
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              />
            </div>
          </div>

          {activePO && (
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900/80 border border-teal-500/30 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Purchase Order
                </span>
                <span className="font-mono font-bold text-teal-600 dark:text-teal-400">
                  {activePO.po_number}
                </span>
                <span className="text-slate-500 dark:text-slate-400 block text-[11px] truncate">
                  Vendor: {activePO.vendor_name} • Due: {formatDate(activePO.delivery_date)}
                </span>
              </div>

              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Linked Requirement
                </span>
                {activePO.requirement_id ? (
                  <>
                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                      {activePO.requirement_id}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 block text-[11px] truncate">
                      {linkedRequirement
                        ? `${linkedRequirement.item_category} • Requested by ${linkedRequirement.requested_by_name}`
                        : `Site: ${activePO.site_name}`}
                    </span>
                  </>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400 text-[11px] italic">
                    Direct / Unlinked PO
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Section 2: Lot Table (One row per lot, chronological running totals) */}
        <div className="space-y-2">
          {existingChallansForPO.length > 0 && (
            <div className="p-3 rounded-xl bg-teal-500/10 border border-teal-500/30 text-xs space-y-2">
              <div className="flex items-center justify-between font-bold text-teal-700 dark:text-teal-400">
                <div className="flex items-center gap-1.5">
                  <Truck className="w-4 h-4 shrink-0" />
                  <span>Previous Deliveries on this PO: {existingChallansForPO.length} Challan(s) Already Recorded</span>
                </div>
                <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-800 dark:text-teal-300 font-bold">
                  Now Recording Lot #{existingChallansForPO.length + 1}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-[11px]">
                {existingChallansForPO.map((c, cIdx) => (
                  <div key={c.id || cIdx} className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{c.challan_number}</span>
                      <span className="text-[10px] font-semibold text-teal-600 dark:text-teal-400">{c.actual_qty} MT</span>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center justify-between">
                      <span>Veh: {c.vehicle_number}</span>
                      <span>{formatDate(c.date)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
              2. Lot Table (Chronological Running Totals)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!activePO) return;
                  setCurrentLines(
                    (activePO.items || []).map((it) => {
                      let prevSent = 0;
                      existingChallansForPO.forEach((c) => {
                        c.lines.forEach((l) => {
                          if (l.item_name.toLowerCase().includes(it.item_name.toLowerCase())) {
                            prevSent += l.qty_sent_site;
                          }
                        });
                      });
                      const remaining = Math.max(0, it.quantity - prevSent);
                      return {
                        po_line_id: it.id,
                        item_name: it.item_name,
                        qty_required_po: it.quantity,
                        qty_received_shop: remaining,
                        qty_sent_site: remaining,
                      };
                    })
                  );
                }}
                className="px-2.5 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/20 text-[11px] font-bold transition-colors"
              >
                Fill Remaining Qty
              </button>
              <span className="hidden sm:inline text-[10px] text-teal-600 dark:text-teal-400 font-mono">
                Outstanding = Required - Σ Sent • Stock = Σ Rec - Σ Sent
              </span>
            </div>
          </div>

          {/* Mobile Friendly Lot Cards */}
          <div className="sm:hidden space-y-2.5">
            {currentLines.map((line, idx) => {
              let prevSent = 0;
              let prevReceived = 0;
              existingChallansForPO.forEach((c) => {
                c.lines.forEach((l) => {
                  if (l.item_name.toLowerCase().includes(line.item_name.toLowerCase())) {
                    prevSent += l.qty_sent_site;
                    prevReceived += l.qty_received_shop;
                  }
                });
              });
              const cumulativeSent = prevSent + (line.qty_sent_site || 0);
              const cumulativeRec = prevReceived + (line.qty_received_shop || 0);
              const outstanding = Math.max(0, line.qty_required_po - cumulativeSent);
              const stock = Math.max(0, cumulativeRec - cumulativeSent);

              return (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-[#162744] border border-slate-200 dark:border-[#22365A] space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-slate-100">{line.item_name}</span>
                    <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-300">
                      PO: {line.qty_required_po}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Rec. From Shop</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={line.qty_received_shop}
                        onChange={(e) =>
                          handleLineChange(idx, 'qty_received_shop', parseFloat(e.target.value) || 0)
                        }
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-teal-600 dark:text-teal-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Sent to Site</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={line.qty_sent_site}
                        onChange={(e) =>
                          handleLineChange(idx, 'qty_sent_site', parseFloat(e.target.value) || 0)
                        }
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-blue-600 dark:text-blue-400"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono pt-1 border-t border-slate-200 dark:border-slate-800">
                    <span className={outstanding > 0 ? 'text-amber-500 font-bold' : 'text-emerald-500 font-bold'}>
                      Outstanding: {outstanding.toFixed(1)}
                    </span>
                    <span className="text-teal-500 font-bold">Stock: {stock.toFixed(1)}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden sm:block overflow-x-auto border border-slate-200 dark:border-[#22365A] rounded-xl shadow-sm">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 dark:bg-[#162744] text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-[#22365A]">
                <tr>
                  <th className="p-2.5 font-bold">Item Description</th>
                  <th className="p-2.5 font-bold text-right">Required (PO)</th>
                  <th className="p-2.5 font-bold text-right">Rec. From Shop</th>
                  <th className="p-2.5 font-bold text-right">Sent to Site</th>
                  <th className="p-2.5 font-bold text-right">Outstanding</th>
                  <th className="p-2.5 font-bold text-right">Stock</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {currentLines.map((line, idx) => {
                  let prevSent = 0;
                  let prevReceived = 0;
                  existingChallansForPO.forEach((c) => {
                    c.lines.forEach((l) => {
                      if (l.item_name.toLowerCase().includes(line.item_name.toLowerCase())) {
                        prevSent += l.qty_sent_site;
                        prevReceived += l.qty_received_shop;
                      }
                    });
                  });

                  const cumulativeSent = prevSent + (line.qty_sent_site || 0);
                  const cumulativeRec = prevReceived + (line.qty_received_shop || 0);
                  const outstanding = Math.max(0, line.qty_required_po - cumulativeSent);
                  const stock = Math.max(0, cumulativeRec - cumulativeSent);

                  return (
                    <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="p-2.5 font-semibold text-slate-900 dark:text-slate-100">
                        {line.item_name}
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                        {line.qty_required_po}
                      </td>
                      <td className="p-2.5 text-right">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={line.qty_received_shop}
                          onChange={(e) =>
                            handleLineChange(idx, 'qty_received_shop', parseFloat(e.target.value) || 0)
                          }
                          className="w-24 h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-right text-teal-600 dark:text-teal-400"
                        />
                      </td>
                      <td className="p-2.5 text-right">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={line.qty_sent_site}
                          onChange={(e) =>
                            handleLineChange(idx, 'qty_sent_site', parseFloat(e.target.value) || 0)
                          }
                          className="w-24 h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-right text-blue-600 dark:text-blue-400"
                        />
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold">
                        <span className={outstanding > 0 ? 'text-amber-500' : 'text-emerald-500'}>
                          {outstanding.toFixed(1)}
                        </span>
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold text-teal-500">
                        {stock.toFixed(1)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Receiving Details - Vehicle, Weights & Remarks */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Vehicle Number *
            </label>
            <input
              type="text"
              value={vehicleNumber}
              onChange={(e) => handleVehicleChange(e.target.value)}
              placeholder="CG-04-JB-8821"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold uppercase"
              required
            />
            {vehicleError && <p className="text-[10px] text-rose-500 mt-1">{vehicleError}</p>}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Kata Gross Weight (MT)
            </label>
            <input
              type="number"
              step="0.01"
              value={kataGross}
              onChange={(e) => setKataGross(parseFloat(e.target.value) || 0)}
              className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Kata Tare Weight (MT)
            </label>
            <input
              type="number"
              step="0.01"
              value={kataTare}
              onChange={(e) => setKataTare(parseFloat(e.target.value) || 0)}
              className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Net Weighed Qty (MT)
            </label>
            <div className="h-10 px-3 rounded-xl border border-teal-500/30 bg-teal-500/10 flex items-center justify-between font-bold text-teal-700 dark:text-teal-300">
              <span>{Math.max(0, kataGross - kataTare).toFixed(2)} MT</span>
              <Scale className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              GST E-Way Bill No. (Optional)
            </label>
            <input
              type="text"
              value={ewayBillNumber}
              onChange={(e) => setEwayBillNumber(e.target.value)}
              placeholder="e.g. 421009881234"
              className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
            />
          </div>
        </div>

        {/* Section 4: Optional Image Attachments */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
              4. Photographic Gate Proofs (Optional)
            </label>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
              {Object.values(attachments).filter(Boolean).length} / 6 Uploaded
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
            {uploadSlots.map((slot) => {
              const photoUrl = attachments[slot.key];
              const hasFile = Boolean(photoUrl);
              const isUploading = activeUploadingSlot === slot.key;

              return (
                <div
                  key={slot.key}
                  className={`p-2 rounded-xl border text-center transition-all relative ${
                    hasFile
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                      : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-500 hover:border-teal-500'
                  }`}
                >
                  <span className="text-[10px] font-bold block truncate mb-1.5">{slot.label}</span>
                  <div className="flex flex-col items-center justify-center min-h-[52px]">
                    {hasFile && photoUrl ? (
                      <div className="relative group w-full flex flex-col items-center gap-1">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photoUrl}
                          alt={slot.label}
                          onClick={() =>
                            openLightbox({ url: photoUrl, title: `${activePO?.po_number || 'Challan'} • ${slot.label}` })
                          }
                          className="w-12 h-12 rounded-lg object-cover border border-emerald-500/40 cursor-pointer hover:scale-105 transition-transform"
                        />
                        <div className="flex items-center gap-1 text-[10px]">
                          <button
                            type="button"
                            onClick={() =>
                              openLightbox({ url: photoUrl, title: `${activePO?.po_number || 'Challan'} • ${slot.label}` })
                            }
                            className="text-teal-600 dark:text-teal-400 hover:underline flex items-center gap-0.5 font-semibold"
                          >
                            <Eye className="w-3 h-3" /> View
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setAttachments((prev) => {
                                const next = { ...prev };
                                delete next[slot.key];
                                return next;
                              })
                            }
                            className="text-rose-500 hover:text-rose-700 ml-1"
                            title="Remove photo"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : isUploading ? (
                      <Loader2 className="w-5 h-5 animate-spin text-teal-500" />
                    ) : (
                      <label className="cursor-pointer flex flex-col items-center gap-1">
                        <Upload className="w-5 h-5 text-slate-400 hover:text-teal-500" />
                        <span className="text-[9px] text-slate-400">{slot.desc}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => {
                            if (e.target.files?.[0]) handleFileUpload(slot.key, e.target.files[0]);
                          }}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Remarks */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
            Receiving Remarks
          </label>
          <input
            type="text"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            placeholder="Gate inspection & weighbridge notes"
          />
        </div>

        {/* Submit Button */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#22365A]">
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 shadow-md transition-all active:scale-95 flex items-center gap-1.5"
          >
            <span>{t('save_challan')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}

