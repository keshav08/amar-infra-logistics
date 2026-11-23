'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { formatINR, formatDate, playChime } from '@/lib/utils';
import { StockLedgerEntry, DieselConsumptionEntry } from '@/types';
import {
  Fuel,
  PackageCheck,
  AlertTriangle,
  Plus,
  Truck,
  TrendingDown,
  Building,
  CheckCircle2,
  Calendar,
  X,
  Gauge,
  Layers,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface ConsumptionModuleProps {
  selectedSiteId?: string;
}

export function ConsumptionModule({ selectedSiteId }: ConsumptionModuleProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const sites = dbStore.getSites();
  const stockLedger = dbStore.getStockLedger(selectedSiteId);
  const dieselLogs = dbStore.getDieselLogs(selectedSiteId);

  // Tab switcher inside consumption module
  const [activeSubTab, setActiveSubTab] = useState<'stock' | 'diesel' | 'budget'>('stock');

  // Diesel Log Entry Form Modal
  const [showDieselModal, setShowDieselModal] = useState(false);
  const [dieselSiteId, setDieselSiteId] = useState(
    selectedSiteId && selectedSiteId !== 'all' ? selectedSiteId : sites[0]?.id || ''
  );
  const [vehicleId, setVehicleId] = useState('EXC-02');
  const [vehicleName, setVehicleName] = useState('Komatsu PC210 Excavator');
  const [vehicleType, setVehicleType] = useState<DieselConsumptionEntry['vehicle_type']>('Excavator');
  const [hoursOrKm, setHoursOrKm] = useState(8.5);
  const [litresFilled, setLitresFilled] = useState(160);
  const [driverName, setDriverName] = useState('Sunder Lal');
  const [slipNo, setSlipNo] = useState('DSL-SLIP-8821');
  const [fuelType, setFuelType] = useState<'Diesel' | 'LDO'>('Diesel');

  const handleAddDieselLog = (e: React.FormEvent) => {
    e.preventDefault();
    const selectedSite = sites.find((s) => s.id === dieselSiteId) || sites[0];
    const efficiency = Number((hoursOrKm > 0 ? litresFilled / hoursOrKm : 0).toFixed(2));

    dbStore.addDieselLog({
      site_id: selectedSite.id,
      site_name: selectedSite.name,
      vehicle_or_machine_id: vehicleId,
      vehicle_name: vehicleName,
      vehicle_type: vehicleType,
      hours_run_or_km: hoursOrKm,
      litres_filled: litresFilled,
      date: new Date().toISOString().split('T')[0],
      driver_operator: driverName,
      slip_no: slipNo,
      kmpl_or_lph: efficiency,
      fuel_type: fuelType,
    });

    playChime('success');
    setShowDieselModal(false);
  };

  return (
    <div className="space-y-4 text-slate-100">
      {/* Add Diesel Modal */}
      {showDieselModal && (
        <div className="fixed inset-0 z-60 bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-slate-900 border border-slate-700 shadow-2xl p-5 space-y-3.5 text-xs text-slate-100 max-h-[92vh] overflow-y-auto">
            {/* Mobile Sheet Handle */}
            <div className="w-12 h-1 rounded-full bg-slate-700 mx-auto -mt-1 mb-2 sm:hidden" />

            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center">
                  <Fuel className="w-4 h-4" />
                </div>
                <h4 className="font-bold text-sm text-slate-100">Log Equipment Fuel Fill</h4>
              </div>
              <button
                onClick={() => setShowDieselModal(false)}
                className="p-1 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddDieselLog} className="space-y-3">
              <div>
                <label className="block text-slate-400 mb-1">Site Location *</label>
                <select
                  value={dieselSiteId}
                  onChange={(e) => setDieselSiteId(e.target.value)}
                  className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 font-semibold"
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">Fuel Type</label>
                  <select
                    value={fuelType}
                    onChange={(e) => setFuelType(e.target.value as any)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-2 text-slate-100"
                  >
                    <option value="Diesel">High Speed Diesel (HSD)</option>
                    <option value="LDO">Light Diesel Oil (LDO)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Equipment Type</label>
                  <select
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value as any)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-2 text-slate-100"
                  >
                    <option value="Excavator">Excavator</option>
                    <option value="Tipper">Tipper</option>
                    <option value="Batching Plant">Batching Plant DG</option>
                    <option value="Roller">Soil Roller</option>
                    <option value="Transit Mixer">Transit Mixer</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">Vehicle / Machine Tag</label>
                  <input
                    type="text"
                    value={vehicleId}
                    onChange={(e) => setVehicleId(e.target.value)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Machine Name</label>
                  <input
                    type="text"
                    value={vehicleName}
                    onChange={(e) => setVehicleName(e.target.value)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">Litres Dispensed *</label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    value={litresFilled}
                    onChange={(e) => setLitresFilled(parseFloat(e.target.value) || 0)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-amber-400 font-extrabold"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Hours Run / KM *</label>
                  <input
                    type="number"
                    step="any"
                    min="0.1"
                    value={hoursOrKm}
                    onChange={(e) => setHoursOrKm(parseFloat(e.target.value) || 0)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 font-bold"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">Driver / Operator</label>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Fuel Slip No.</label>
                  <input
                    type="text"
                    value={slipNo}
                    onChange={(e) => setSlipNo(e.target.value)}
                    className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-slate-100 font-mono"
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowDieselModal(false)}
                  className="flex-1 py-3 rounded-xl bg-slate-800 text-slate-300 font-semibold min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold shadow min-h-[44px]"
                >
                  Save Fuel Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sub-tab navigation */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-1.5 flex items-center gap-1 overflow-x-auto scrollbar-none">
        <button
          onClick={() => setActiveSubTab('stock')}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 min-h-[40px] whitespace-nowrap ${
            activeSubTab === 'stock'
              ? 'bg-amber-500 text-slate-950 shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <PackageCheck className="w-3.5 h-3.5 shrink-0" />
          <span>Stock Ledger</span>
        </button>

        <button
          onClick={() => setActiveSubTab('diesel')}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 min-h-[40px] whitespace-nowrap ${
            activeSubTab === 'diesel'
              ? 'bg-amber-500 text-slate-950 shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Fuel className="w-3.5 h-3.5 shrink-0" />
          <span>Diesel Fleet</span>
        </button>

        <button
          onClick={() => setActiveSubTab('budget')}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 min-h-[40px] whitespace-nowrap ${
            activeSubTab === 'budget'
              ? 'bg-amber-500 text-slate-950 shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Gauge className="w-3.5 h-3.5 shrink-0" />
          <span>Budget vs Actual</span>
        </button>
      </div>

      {/* TAB 1: STOCK LEDGER */}
      {activeSubTab === 'stock' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-lg space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div>
              <h3 className="text-sm font-bold text-slate-100">{t('stock_ledger_title')}</h3>
              <p className="text-[11px] text-slate-400">
                Opening + GRN Received - Issued to Works = Closing Stock
              </p>
            </div>
            <span className="text-[10px] text-slate-500 font-mono">{stockLedger.length} Items</span>
          </div>

          {/* Mobile Card List (Screen < sm) */}
          <div className="space-y-3 block sm:hidden">
            {stockLedger.map((stock) => {
              const isLow = stock.closing_stock <= stock.minimum_threshold;
              return (
                <div
                  key={stock.id}
                  className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-bold text-slate-100 text-sm">{stock.item_name}</h4>
                      <span className="text-[11px] text-slate-400 block">{stock.site_name}</span>
                    </div>
                    {isLow ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                        Reorder Low
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                        Healthy
                      </span>
                    )}
                  </div>

                  {/* Stock Balance Formula Grid */}
                  <div className="grid grid-cols-4 gap-1.5 p-2 rounded-xl bg-slate-900 border border-slate-800/80 text-center text-xs">
                    <div>
                      <span className="text-[9px] text-slate-500 block">Opening</span>
                      <span className="font-mono text-slate-300 font-semibold">{stock.opening_stock}</span>
                    </div>
                    <div>
                      <span className="text-[9px] text-emerald-400 block">+ Recv</span>
                      <span className="font-mono text-emerald-400 font-bold">+{stock.received_qty}</span>
                    </div>
                    <div>
                      <span className="text-[9px] text-amber-400 block">- Issued</span>
                      <span className="font-mono text-amber-400 font-bold">-{stock.issued_qty}</span>
                    </div>
                    <div className="border-l border-slate-800 pl-1">
                      <span className="text-[9px] text-slate-400 block">= Closing</span>
                      <span className="font-mono font-black text-amber-400">
                        {stock.closing_stock} {stock.unit}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table (Screen >= sm) */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead>
                <tr className="border-b border-slate-800 text-slate-500 text-[10px] uppercase font-bold tracking-wider">
                  <th className="py-2.5 px-3">Site Location</th>
                  <th className="py-2.5 px-3">Item Category</th>
                  <th className="py-2.5 px-3 text-right">Opening</th>
                  <th className="py-2.5 px-3 text-right text-emerald-400">+ Received</th>
                  <th className="py-2.5 px-3 text-right text-amber-400">- Issued</th>
                  <th className="py-2.5 px-3 text-right font-black text-white">= Closing Stock</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-medium">
                {stockLedger.map((stock) => {
                  const isLow = stock.closing_stock <= stock.minimum_threshold;
                  return (
                    <tr key={stock.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-3 font-semibold text-slate-200">{stock.site_name}</td>
                      <td className="py-3 px-3 font-bold text-slate-100">
                        {stock.item_name} <span className="text-[10px] text-slate-500">({stock.unit})</span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-400">
                        {stock.opening_stock}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-emerald-400">
                        +{stock.received_qty}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-amber-400">
                        -{stock.issued_qty}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-black text-white text-sm">
                        {stock.closing_stock} {stock.unit}
                      </td>
                      <td className="py-3 px-3 text-center">
                        {isLow ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                            Reorder Low
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                            Healthy
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: DIESEL CONSUMPTION TRACKER */}
      {activeSubTab === 'diesel' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-lg space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div>
              <h3 className="text-sm font-bold text-slate-100">{t('diesel_tracker_title')}</h3>
              <p className="text-[11px] text-slate-400">
                Heavy Fleet & Equipment Fuel Efficiency Tracking
              </p>
            </div>
            <button
              onClick={() => setShowDieselModal(true)}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1 shadow min-h-[36px]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ Log Fuel</span>
            </button>
          </div>

          {/* Mobile Card List (Screen < sm) */}
          <div className="space-y-3 block sm:hidden">
            {dieselLogs.map((d) => (
              <div
                key={d.id}
                className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 text-xs"
              >
                <div className="flex justify-between items-start">
                  <div>
                    <span className="font-bold text-slate-100 text-sm block">{d.vehicle_name}</span>
                    <span className="text-[10px] text-amber-400 font-mono">
                      {d.vehicle_or_machine_id} • {d.vehicle_type}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">{d.slip_no}</span>
                </div>

                <div className="grid grid-cols-3 gap-2 p-2 rounded-xl bg-slate-900 text-center">
                  <div>
                    <span className="text-[9px] text-slate-500 block">Filled</span>
                    <span className="font-mono font-bold text-amber-400">{d.litres_filled} L</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 block">Run</span>
                    <span className="font-mono text-slate-200">
                      {d.hours_run_or_km} {d.vehicle_type === 'Tipper' ? 'KM' : 'Hrs'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 block">Efficiency</span>
                    <span className="font-mono font-bold text-emerald-400">
                      {d.kmpl_or_lph} {d.vehicle_type === 'Tipper' ? 'km/L' : 'L/hr'}
                    </span>
                  </div>
                </div>

                <div className="flex justify-between text-[11px] text-slate-400 pt-1">
                  <span>Site: {d.site_name}</span>
                  <span>Driver: {d.driver_operator}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table (Screen >= sm) */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead>
                <tr className="border-b border-slate-800 text-slate-500 text-[10px] uppercase font-bold tracking-wider">
                  <th className="py-2.5 px-3">Date & Slip</th>
                  <th className="py-2.5 px-3">Equipment</th>
                  <th className="py-2.5 px-3">Site</th>
                  <th className="py-2.5 px-3 text-right">Litres Filled</th>
                  <th className="py-2.5 px-3 text-right">Hours/KM</th>
                  <th className="py-2.5 px-3 text-right">Efficiency Rate</th>
                  <th className="py-2.5 px-3">Operator</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-medium">
                {dieselLogs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-3">
                      <span className="font-mono text-slate-200 block">{d.slip_no}</span>
                      <span className="text-[10px] text-slate-500">{formatDate(d.date)}</span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="font-bold text-slate-100 block">{d.vehicle_name}</span>
                      <span className="text-[10px] text-amber-400 font-mono">
                        {d.vehicle_or_machine_id} ({d.vehicle_type})
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-400 truncate max-w-[120px]">{d.site_name}</td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-amber-400">
                      {d.litres_filled} L
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-300">
                      {d.hours_run_or_km} {d.vehicle_type === 'Tipper' ? 'KM' : 'Hrs'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-emerald-400">
                      {d.kmpl_or_lph} {d.vehicle_type === 'Tipper' ? 'km/L' : 'L/hr'}
                    </td>
                    <td className="py-3 px-3 text-slate-300">{d.driver_operator}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SITE BUDGET VS ACTUAL */}
      {activeSubTab === 'budget' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-lg space-y-4">
          <div className="border-b border-slate-800 pb-2">
            <h3 className="text-sm font-bold text-slate-100">{t('budget_vs_actual')}</h3>
            <p className="text-[11px] text-slate-400">
              Allocated Construction Capital vs Actual Disbursed Spend
            </p>
          </div>

          <div className="space-y-3.5">
            {sites.map((site) => {
              const pct = Math.min(100, Math.round((site.spent_amount / site.allocated_budget) * 100));
              const remaining = site.allocated_budget - site.spent_amount;

              return (
                <div
                  key={site.id}
                  className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-slate-100 text-sm">{site.name}</span>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        Incharge: {site.incharge_name} ({site.incharge_phone})
                      </span>
                    </div>
                    <span className="font-extrabold text-amber-400 text-sm">{pct}% Spent</span>
                  </div>

                  <div className="w-full bg-slate-800 h-2.5 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        pct > 80 ? 'bg-rose-500' : pct > 60 ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="flex justify-between text-[11px] text-slate-400 pt-0.5 font-medium">
                    <span>
                      Spent: <strong className="text-slate-200">{formatINR(site.spent_amount, true)}</strong>
                    </span>
                    <span>
                      Budget: <strong className="text-slate-200">{formatINR(site.allocated_budget, true)}</strong>
                    </span>
                    <span>
                      Balance: <strong className="text-emerald-400">{formatINR(remaining, true)}</strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
