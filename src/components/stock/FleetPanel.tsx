'use client';

import React, { useMemo, useState } from 'react';
import { FileDown, Truck, X } from 'lucide-react';
import { dbStore } from '@/lib/db-store';
import { xlsxToCsv } from '@/lib/xlsx-reader';
import { downloadXlsx } from '@/lib/xlsx-writer';
import { formatQty } from '@/lib/amounts';
import { formatDate, formatINR, formatRate } from '@/lib/utils';
import { VEHICLE_TYPES, vehicleKey, vehicleTotal, type VehicleHistoryRow, type FleetImportPreview } from '@/lib/fleet';
import type { UserProfile, Vehicle } from '@/types';

const INPUT = 'h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs';
const SHOWN = 20;

/** Where a row's rate came from, or why it has none. */
const rateNote = (h: VehicleHistoryRow) =>
  h.costOnPO ? `Cost is on ${h.costOnPO}` : h.rate === undefined ? 'No purchase rate found' : h.rateFrom ? (h.rateFrom === 'Opening stock' ? 'Opening stock rate' : `Rate of ${h.rateFrom}`) : '';

/**
 * Vehicles (client 15 Dec, item 3): the fleet list, and for each vehicle everything issued or bought for it, newest
 * first, with an export. The Director adds, edits and imports the list (.xlsx or .csv, matched by number, never
 * duplicated); anyone who sees the Stock page sees a vehicle's history.
 */
export function FleetPanel({ actor, onClose }: { actor: UserProfile; onClose: () => void }) {
  const isDirector = actor.role === 'director';
  const vehicles = dbStore.getVehicles();
  const sites = dbStore.getSites();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState({ number: '', type: '', siteId: '' });
  const [importText, setImportText] = useState('');
  const [fileName, setFileName] = useState('');
  const preview: FleetImportPreview | undefined = useMemo(() => (importText ? dbStore.previewFleetImport(importText) : undefined), [importText]);

  const key = vehicleKey(search);
  const listed = vehicles.filter((v) => !key || vehicleKey(v.number).includes(key) || (v.type ?? '').toUpperCase().includes(search.trim().toUpperCase()));
  const vehicle = chosen ? vehicles.find((v) => v.id === chosen) : undefined;
  const history = vehicle ? dbStore.getVehicleHistory(vehicle.id) : [];
  const totals = dbStore.getVehicleTotals();
  const total = vehicleTotal(history);
  const toCheck = vehicles.filter((v) => v.added_from_issue).length;

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const v = dbStore.addVehicle({ number: adding.number, type: adding.type, siteId: adding.siteId || undefined }, actor);
      setAdding({ number: '', type: '', siteId: '' });
      setMessage(`${v.number} added to the fleet.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the vehicle.');
    }
  };

  const readFile = async (file: File | undefined) => {
    setError('');
    setMessage('');
    if (!file) return;
    try {
      if (/\.xlsx$/i.test(file.name)) setImportText(await xlsxToCsv(new Uint8Array(await file.arrayBuffer())));
      else if (/\.(csv|txt|tsv)$/i.test(file.name)) setImportText(await file.text());
      else return setError('Choose an Excel (.xlsx) or CSV file.');
      setFileName(file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The file could not be read. Save it as CSV and choose that.');
    }
  };

  const runImport = () => {
    if (!preview) return;
    try {
      const { added, updated } = dbStore.importFleet(preview, actor, fileName);
      setImportText('');
      setMessage(`Fleet list imported from ${fileName}: ${added} added, ${updated} updated.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import the fleet list.');
    }
  };

  const edit = (v: Vehicle, change: Parameters<typeof dbStore.updateVehicle>[1]) => {
    setError('');
    try {
      dbStore.updateVehicle(v.id, change, actor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the vehicle.');
    }
  };

  const exportHistory = () => {
    if (!vehicle) return;
    downloadXlsx(`AmarInfra_Vehicle_${vehicle.number}.xlsx`, [
      {
        name: vehicle.number,
        boldRows: [0, history.length + 1],
        rows: [
          ['Date', 'What', 'Item', 'Qty', 'Unit', 'Rate', 'Amount before GST', 'Rate from', 'Challan / PO', 'By'],
          ...history.map((h) => [formatDate(h.date), h.kind, h.item, h.qty, h.unit ?? '', h.rate ?? '', h.amount ?? '', rateNote(h), h.ref, h.by]),
          ['Total', '', '', '', '', '', total.amount, total.noRate > 0 ? `${total.noRate} without a rate, not in the total` : '', '', ''],
        ],
        widths: [12, 16, 36, 10, 8, 10, 18, 26, 22, 18],
      },
    ]);
  };

  return (
    <section className="bg-surface border border-line rounded-2xl p-4 space-y-3 text-xs" data-testid="fleet-panel">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-sm flex items-center gap-2">
          <Truck className="w-4 h-4 text-teal-600" aria-hidden="true" /> Vehicles ({vehicles.length})
          {isDirector && toCheck > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold">{toCheck} added from an issue, to check</span>
          )}
        </h3>
        <button type="button" onClick={onClose} aria-label="Close vehicles" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      {message && <p className="font-semibold text-emerald-700 dark:text-emerald-300" data-testid="fleet-message">{message}</p>}
      {error && <p className="font-semibold text-rose-600 dark:text-rose-400" role="alert" data-testid="fleet-error">{error}</p>}

      {isDirector && (
        <div className="grid gap-3 md:grid-cols-2">
          <form onSubmit={add} className="flex flex-wrap items-end gap-2 p-2.5 rounded-xl border border-line" data-testid="fleet-add">
            <label className="flex flex-col gap-1 font-semibold">
              Vehicle number *
              <input value={adding.number} onChange={(e) => setAdding({ ...adding, number: e.target.value })} placeholder="CG07LY4441 or Auto - 1234" className={`${INPUT} uppercase w-44`} data-testid="fleet-add-number" />
            </label>
            <label className="flex flex-col gap-1 font-semibold">
              Type
              <input value={adding.type} onChange={(e) => setAdding({ ...adding, type: e.target.value })} list="fleet-types" className={`${INPUT} w-28`} />
              <datalist id="fleet-types">
                {VEHICLE_TYPES.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </label>
            <label className="flex flex-col gap-1 font-semibold">
              Site
              <select value={adding.siteId} onChange={(e) => setAdding({ ...adding, siteId: e.target.value })} className={`${INPUT} w-36`}>
                <option value="">—</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
            <button type="submit" className="h-9 px-3 rounded-lg bg-teal-600 text-white font-bold" data-testid="fleet-add-save">+ Add vehicle</button>
          </form>
          <div className="p-2.5 rounded-xl border border-line space-y-2" data-testid="fleet-import">
            <label className="font-semibold block">
              Import the fleet list (.xlsx or .csv: Vehicle number, Type, Site)
              <input type="file" accept=".xlsx,.csv,.txt,.tsv" onChange={(e) => readFile(e.target.files?.[0])} className="block mt-1" data-testid="fleet-import-file" />
            </label>
            {preview && (
              <div className="space-y-1" data-testid="fleet-import-preview">
                {preview.problem ? (
                  <p className="text-rose-600 font-semibold">{preview.problem}</p>
                ) : (
                  <p className="font-semibold">
                    {preview.added.length} to add, {preview.updated.length} to update, {preview.unchanged.length} already in the list
                    {preview.unreadable.length ? `, ${preview.unreadable.length} not read` : ''}.
                  </p>
                )}
                {preview.unreadable.slice(0, SHOWN).map((u) => (
                  <p key={u.line} className="text-rose-600">Line {u.line}: {u.text} ({u.problem})</p>
                ))}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={runImport}
                    disabled={preview.added.length + preview.updated.length === 0}
                    className="h-8 px-3 rounded-lg bg-teal-600 text-white font-bold disabled:opacity-50"
                    data-testid="fleet-import-save"
                  >
                    Import
                  </button>
                  <button type="button" onClick={() => setImportText('')} className="h-8 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold">Cancel</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a number or type: 4441, Hyva…" aria-label="Search vehicles" className={`${INPUT} w-full`} data-testid="fleet-search" />
      {vehicles.length === 0 ? (
        <p className="text-slate-500">No vehicles yet.{isDirector ? ' Import the fleet list, or add one.' : ' The Director imports the fleet list.'}</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto" data-testid="fleet-list">
          {listed.slice(0, 200).map((v) => (
            <li key={v.id} className={`flex flex-wrap items-center justify-between gap-2 py-1.5 ${chosen === v.id ? 'bg-teal-500/10' : ''}`}>
              <button type="button" onClick={() => setChosen(chosen === v.id ? null : v.id)} className="text-left font-mono font-bold" data-testid="fleet-vehicle">
                {v.number}
                <span className="font-sans font-normal text-slate-500"> {[v.type, v.site_name].filter(Boolean).join(' • ')}</span>
                {!v.active && <span className="font-sans ml-1 text-slate-400">(not in use)</span>}
                {v.added_from_issue && <span className="font-sans ml-1 text-amber-700 dark:text-amber-300">added from an issue by {v.created_by_name}</span>}
              </button>
              <span className="ml-auto font-mono font-bold" data-testid="fleet-vehicle-total">{formatINR(totals.get(v.id)?.amount ?? 0)}</span>
              {isDirector && (
                <span className="flex gap-1">
                  {v.added_from_issue && (
                    <button type="button" onClick={() => edit(v, { checked: true })} className="h-7 px-2 rounded-lg border border-line font-bold">Checked</button>
                  )}
                  <button type="button" onClick={() => edit(v, { active: !v.active })} className="h-7 px-2 rounded-lg border border-line font-bold">
                    {v.active ? 'Not in use' : 'In use'}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {vehicle && (
        <div className="space-y-2" data-testid="fleet-history">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-bold">Sent or bought for {vehicle.number}</h4>
              <p data-testid="fleet-history-total">
                Total <span className="font-mono font-bold">{formatINR(total.amount)}</span> before GST
                {total.noRate > 0 && <span className="text-amber-700 dark:text-amber-300">, {total.noRate} {total.noRate === 1 ? 'entry has' : 'entries have'} no rate and {total.noRate === 1 ? 'is' : 'are'} not in it</span>}
              </p>
            </div>
            <button type="button" onClick={exportHistory} disabled={history.length === 0} className="h-8 px-2.5 rounded-lg border border-line font-bold flex items-center gap-1 disabled:opacity-50">
              <FileDown className="w-3.5 h-3.5" aria-hidden="true" /> Export .xlsx
            </button>
          </div>
          {history.length === 0 ? (
            <p className="text-slate-500">Nothing issued or bought for it yet.</p>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-1">Date</th>
                  <th>What</th>
                  <th>Item</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Rate</th>
                  <th className="text-right pr-3">Amount</th>
                  <th>Challan / PO</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {history.map((h, i) => (
                  <tr key={`${h.ref}-${i}`} data-testid="fleet-history-row">
                    <td className="py-1">{formatDate(h.date)}</td>
                    <td>{h.kind}</td>
                    <td>{h.item}</td>
                    <td className="text-right font-mono">{formatQty(h.qty)} {h.unit}</td>
                    <td className="text-right font-mono">
                      {h.rate !== undefined ? formatRate(h.rate) : '—'}
                      {rateNote(h) && <span className="block font-sans text-slate-500">{rateNote(h)}</span>}
                    </td>
                    <td className="text-right font-mono pr-3">{h.amount !== undefined ? formatINR(h.amount) : '—'}</td>
                    <td className="font-mono">{h.ref}</td>
                    <td>{h.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
