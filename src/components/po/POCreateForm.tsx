'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { SiteRequirement, POLineItem, SteelQuantities, VendorMaster } from '@/types';
import { formatINR, playChime } from '@/lib/utils';
import { generatePOPDF } from '@/lib/pdf-generator';
import {
  FileSpreadsheet,
  Plus,
  Trash2,
  Calendar,
  Building,
  User,
  Phone,
  Truck,
  CheckCircle2,
  Download,
  Share2,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface POCreateFormProps {
  sourceRequirement?: SiteRequirement | null;
  onSuccess?: () => void;
  onCancel?: () => void;
}

export function POCreateForm({ sourceRequirement, onSuccess, onCancel }: POCreateFormProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const sites = dbStore.getSites();
  const vendors = dbStore.getVendors();
  const itemsMaster = dbStore.getItems();
  const advancePayments = dbStore.getAdvancePayments();

  // Find linked advance payment if any
  const linkedAdvance = sourceRequirement
    ? advancePayments.find(
        (a) => a.requirement_id === sourceRequirement.id && a.status === 'Paid'
      )
    : undefined;
  const advanceAmount = linkedAdvance ? linkedAdvance.amount : 0;

  // Selected Site
  const initialSite = sourceRequirement
    ? sites.find((s) => s.id === sourceRequirement.site_id) || sites[0]
    : sites[0];

  const [siteId, setSiteId] = useState<string>(initialSite?.id || '');
  const [siteAddress, setSiteAddress] = useState<string>(initialSite?.address || '');
  const [inchargeName, setInchargeName] = useState<string>(initialSite?.incharge_name || '');
  const [inchargeMobile, setInchargeMobile] = useState<string>(initialSite?.incharge_phone || '');

  // Vendor
  const [vendorId, setVendorId] = useState<string>(vendors[0]?.id || '');
  const [showAddVendorModal, setShowAddVendorModal] = useState(false);
  const [newVendorName, setNewVendorName] = useState('');
  const [newVendorGstin, setNewVendorGstin] = useState('');
  const [newVendorContact, setNewVendorContact] = useState('');
  const [newVendorPhone, setNewVendorPhone] = useState('');
  const [newVendorAddress, setNewVendorAddress] = useState('');

  // Delivery & Terms
  const [deliveryDate, setDeliveryDate] = useState<string>('2026-11-28');
  const [terms, setTerms] = useState<string>(
    '1. Material must conform to IS specifications.\n2. GST Invoice, Weighbridge kata slip and Mill Test Certificate mandatory with delivery.\n3. Payment release 30 days after site GRN verification.'
  );
  const [remarks, setRemarks] = useState<string>('Priority project milestone delivery.');

  // Cart of Line Items
  const initialItems: POLineItem[] = sourceRequirement
    ? [
        {
          id: 'item-1',
          item_name: sourceRequirement.item_category,
          specifications: sourceRequirement.steel_details
            ? `TMT Fe 550D Grid (${sourceRequirement.steel_details.total_ton} Tons)`
            : sourceRequirement.item_details?.description || 'Standard Spec',
          quantity: sourceRequirement.steel_details
            ? sourceRequirement.steel_details.total_ton
            : sourceRequirement.item_details?.quantity || 10,
          unit: sourceRequirement.steel_details ? 'MT' : sourceRequirement.item_details?.unit || 'Nos',
          rate: sourceRequirement.steel_details ? 57800 : 385,
          gst_percent: sourceRequirement.item_category === 'Diesel' ? 0 : 18,
          amount: sourceRequirement.steel_details
            ? Math.round(sourceRequirement.steel_details.total_ton * 57800)
            : Math.round((sourceRequirement.item_details?.quantity || 10) * 385),
          freight_amount: 15000,
          steel_breakdown: sourceRequirement.steel_details,
        },
      ]
    : [
        {
          id: 'item-1',
          item_name: 'OPC 53 Grade Cement',
          specifications: 'Standard 50kg Bags',
          quantity: 500,
          unit: 'Bags',
          rate: 380,
          gst_percent: 18,
          amount: 190000,
          freight_amount: 8000,
        },
      ];

  const [lineItems, setLineItems] = useState<POLineItem[]>(initialItems);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Handle site change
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
  const totalBaseAmount = lineItems.reduce((acc, item) => acc + item.quantity * item.rate, 0);
  const totalTaxAmount = lineItems.reduce(
    (acc, item) => acc + (item.quantity * item.rate * item.gst_percent) / 100,
    0
  );
  const totalFreight = lineItems.reduce((acc, item) => acc + (item.freight_amount || 0), 0);
  const grandTotal = Math.round(totalBaseAmount + totalTaxAmount + totalFreight);
  const balancePayable = Math.max(0, grandTotal - advanceAmount);

  // Line item changes
  const updateLineItem = (index: number, field: keyof POLineItem, val: unknown) => {
    setLineItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index], [field]: val };
      item.amount = Math.round(item.quantity * item.rate);
      updated[index] = item;
      return updated;
    });
  };

  const addLineItem = () => {
    const newItem: POLineItem = {
      id: `item-${Date.now()}`,
      item_name: 'Crushed Aggregate 20mm',
      specifications: 'Machine Crushed Basalt',
      quantity: 50,
      unit: 'Brass',
      rate: 3200,
      gst_percent: 5,
      amount: 160000,
      freight_amount: 5000,
    };
    setLineItems((prev) => [...prev, newItem]);
  };

  const removeLineItem = (index: number) => {
    if (lineItems.length <= 1) return;
    setLineItems((prev) => prev.filter((_, i) => i !== index));
  };

  // Quick Add Vendor
  const handleCreateVendor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVendorName || !newVendorGstin) return;

    const vendor = dbStore.addVendor({
      name: newVendorName,
      gstin: newVendorGstin,
      contact_person: newVendorContact || 'Operations Manager',
      phone: newVendorPhone || '+91 99999 00000',
      email: 'vendor@example.com',
      address: newVendorAddress || 'Industrial Area, Raipur',
      bank_name: 'HDFC Bank',
      account_number: '502000' + Date.now().toString().slice(-6),
      ifsc: 'HDFC0001234',
    });

    setVendorId(vendor.id);
    setShowAddVendorModal(false);
    setNewVendorName('');
    setNewVendorGstin('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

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

    setIsSubmitting(true);

    try {
      const newPO = dbStore.createPO(
        {
          requirement_id: sourceRequirement?.id || '',
          site_id: selectedSite.id,
          site_name: selectedSite.name,
          site_address: siteAddress,
          site_incharge_name: inchargeName,
          site_incharge_mobile: inchargeMobile,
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
          created_by_id: currentUser.id,
          created_by_name: currentUser.name,
        },
        currentUser.name,
        currentUser.role
      );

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

      // Generate & auto download PDF for user convenience
      setTimeout(() => {
        try {
          const doc = generatePOPDF(newPO);
          doc.save(`${newPO.po_number}.pdf`);
        } catch (err) {
          console.warn('Auto PDF download fallback:', err);
        }

        setIsSubmitting(false);
        if (onSuccess) onSuccess();
      }, 700);
    } catch {
      setErrorMsg('Failed to issue Purchase Order.');
      setIsSubmitting(false);
    }
  };

  const selectedVendor = vendors.find((v) => v.id === vendorId);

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
            <form onSubmit={handleCreateVendor} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Company / Vendor Name *</label>
                <input
                  type="text"
                  required
                  value={newVendorName}
                  onChange={(e) => setNewVendorName(e.target.value)}
                  placeholder="e.g. Tata Steel / Ambuja Cement"
                  className="w-full h-10 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">GSTIN Number *</label>
                <input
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

      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-100">{t('create_po')}</h2>
              {sourceRequirement && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                  Ref: {sourceRequirement.id}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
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

      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Site Details Card */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <span className="font-bold text-amber-400 block text-xs">
            1. Site Delivery Destination & Incharge
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Site Project *</label>
              <select
                value={siteId}
                onChange={(e) => handleSiteChange(e.target.value)}
                className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold"
              >
                {sites.map((s) => (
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
        </div>

        {/* Vendor Selection Card */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-400 text-xs">2. Supplier / Vendor Party</span>
            <button
              type="button"
              onClick={() => setShowAddVendorModal(true)}
              className="text-amber-400 hover:underline text-[11px] font-bold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('add_new_vendor')}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">{t('vendor_party')} *</label>
              <select
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
                className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-3 text-slate-100 font-semibold"
              >
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">GSTIN & Contact</label>
              <input
                type="text"
                disabled
                value={`${selectedVendor?.gstin || ''} • ${selectedVendor?.phone || ''}`}
                className="w-full h-10 rounded-xl bg-slate-900/60 border border-slate-800 px-3 text-slate-400"
              />
            </div>
          </div>

          {/* Last Rates Reference Pill */}
          {selectedVendor?.last_rates && selectedVendor.last_rates.length > 0 && (
            <div className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-400 flex items-center gap-2">
              <span className="font-bold text-amber-400">Past Rate History:</span>
              <span>
                {selectedVendor.last_rates[0].item_name}: ₹
                {selectedVendor.last_rates[0].rate.toLocaleString('en-IN')}/
                {selectedVendor.last_rates[0].unit} (as of {selectedVendor.last_rates[0].date})
              </span>
            </div>
          )}
        </div>

        {/* Material Items Cart */}
        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-bold text-amber-400 text-xs">3. Material Line Items (Cart)</span>
            <button
              type="button"
              onClick={addLineItem}
              className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30 text-[11px] font-bold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('add_line_item')}</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {lineItems.map((item, idx) => (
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
                    <label className="text-[10px] text-slate-500 block">Quantity</label>
                    <input
                      type="number"
                      step="any"
                      min="0.1"
                      value={item.quantity}
                      onChange={(e) =>
                        updateLineItem(idx, 'quantity', parseFloat(e.target.value) || 0)
                      }
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100 font-bold"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block">Unit</label>
                    <input
                      type="text"
                      value={item.unit}
                      onChange={(e) => updateLineItem(idx, 'unit', e.target.value)}
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block">{t('base_rate')}</label>
                    <input
                      type="number"
                      step="any"
                      value={item.rate}
                      onChange={(e) =>
                        updateLineItem(idx, 'rate', parseFloat(e.target.value) || 0)
                      }
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-amber-400 font-bold"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block">{t('gst_percent')}</label>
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
                    <label className="text-[10px] text-slate-500 block">{t('freight')}</label>
                    <input
                      type="number"
                      value={item.freight_amount}
                      onChange={(e) =>
                        updateLineItem(idx, 'freight_amount', parseFloat(e.target.value) || 0)
                      }
                      className="w-full h-8 rounded bg-slate-950 border border-slate-800 px-2 text-slate-100"
                    />
                  </div>
                </div>
              </div>
            ))}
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

        {/* Expected Delivery Date & Remarks */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-400 mb-1">{t('delivery_date')} *</label>
            <input
              type="date"
              value={deliveryDate}
              onChange={(e) => setDeliveryDate(e.target.value)}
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

        {/* Terms and Conditions */}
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
          className="w-full py-3.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm uppercase tracking-wider shadow-lg shadow-amber-500/20 transition-all flex items-center justify-center gap-2 min-h-[48px]"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Issuing PO & Generating PDF...</span>
            </>
          ) : (
            <>
              <FileSpreadsheet className="w-5 h-5 stroke-[2.5]" />
              <span>Issue PO & Download PDF</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}
