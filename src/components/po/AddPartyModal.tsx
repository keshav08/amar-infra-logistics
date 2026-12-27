'use client';

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { creditorOwners, findSameParty, tidyPartyName } from '@/lib/party-add';
import type { VendorMaster } from '@/types';

/** "+ Add" on a PO's party list (Changes.pdf point 6): a new party with its creditor owner. */
export function AddPartyModal({ owner, onAdded, onClose }: { owner: string; onAdded: (vendor: VendorMaster) => void; onClose: () => void }) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const vendors = dbStore.getVendors();
  const ownerChoices = creditorOwners(vendors);
  const [newVendorName, setNewVendorName] = useState('');
  const [newVendorGstin, setNewVendorGstin] = useState('');
  const [newVendorContact, setNewVendorContact] = useState('');
  const [newVendorPhone, setNewVendorPhone] = useState('');
  const [newVendorAddress, setNewVendorAddress] = useState('');
  const [newVendorCreditDays, setNewVendorCreditDays] = useState('');
  const [newVendorOwner, setNewVendorOwner] = useState(owner);
  const [newVendorError, setNewVendorError] = useState('');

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
      onAdded(vendor);
    } catch (err) {
      setNewVendorError(err instanceof Error ? err.message : 'The party could not be added.');
    }
  };

  return (
    <div className="fixed inset-0 z-60 bg-black/80 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl p-5 w-full max-w-md space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800 pb-2">
          <h4 className="font-bold text-sm text-amber-400">{t('add_new_vendor')}</h4>
          <button
            onClick={() => onClose()}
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
              onClick={() => onClose()}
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
  );
}
