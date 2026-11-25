import React from 'react';
import {
  Package,
  Truck,
  Layers,
  Fuel,
  Hammer,
} from 'lucide-react';

export interface CoreMaterialConfigEntry {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  bg: string;
  unit: string;
  responsiblePerson: string;
}

export const CORE_MATERIAL_CONFIG: Record<string, CoreMaterialConfigEntry> = {
  Diesel: {
    label: 'Bio Diesel, Diesel & Petrol',
    icon: Fuel,
    color: '#0F766E',
    bg: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
    unit: 'Litres',
    responsiblePerson: 'ARVIND SIR',
  },
  Gitti: {
    label: 'Gitti / Stone Aggregate',
    icon: Layers,
    color: '#8B5CF6',
    bg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
    unit: 'Brass',
    responsiblePerson: 'YOGESH SIR',
  },
  Steel: {
    label: 'Steel TMT (10/12/16/20mm)',
    icon: Hammer,
    color: '#3B82F6',
    bg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    unit: 'MT',
    responsiblePerson: 'YOGESH SIR',
  },
  Bitumen: {
    label: 'Bitumen Grade VG-30 & VG-40 Bulk',
    icon: Package,
    color: '#F43F5E',
    bg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    unit: 'MT',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  Bitumin: {
    label: 'Bitumen Grade VG-30 Bulk',
    icon: Package,
    color: '#F43F5E',
    bg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    unit: 'MT',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  Sand: {
    label: 'River Sand / Fine Aggregate',
    icon: Layers,
    color: '#F59E0B',
    bg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    unit: 'Brass',
    responsiblePerson: 'YOGESH SIR',
  },
  Cement: {
    label: 'Cement (OPC 53 / PPC UltraTech)',
    icon: Package,
    color: '#10B981',
    bg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    unit: 'Bags',
    responsiblePerson: 'YOGESH SIR',
  },
  Murum: {
    label: 'Murum & Sub-base Soil',
    icon: Layers,
    color: '#D97706',
    bg: 'bg-amber-600/10 text-amber-700 dark:text-amber-400',
    unit: 'Brass',
    responsiblePerson: 'YOGESH SIR',
  },
  Concrete: {
    label: 'Concrete (RMC M25/M35/PQC)',
    icon: Package,
    color: '#0284C7',
    bg: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    unit: 'Cu.M',
    responsiblePerson: 'YOGESH SIR',
  },
  'Hume Pipe': {
    label: 'Hume Pipe (NP3/NP4 RCC)',
    icon: Layers,
    color: '#475569',
    bg: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
    unit: 'Nos',
    responsiblePerson: 'YOGESH SIR',
  },
  'Rental Vehicle': {
    label: 'Rental Vehicle & Equipment Hire',
    icon: Truck,
    color: '#2563EB',
    bg: 'bg-blue-600/10 text-blue-600 dark:text-blue-400',
    unit: 'Hours',
    responsiblePerson: 'YOGESH SIR',
  },
  Emulsion: {
    label: 'Bitumen Emulsion (Tack / Prime Coat)',
    icon: Package,
    color: '#9333EA',
    bg: 'bg-purple-600/10 text-purple-600 dark:text-purple-400',
    unit: 'MT',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  LDO: {
    label: 'Light Diesel Oil (LDO) Burner Fuel',
    icon: Fuel,
    color: '#EA580C',
    bg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
    unit: 'Litres',
    responsiblePerson: 'VIJAY SAHU SIR',
  },
  'Crusher Machinery': {
    label: 'Crusher Machinery / Plant Parts',
    icon: Hammer,
    color: '#4B5563',
    bg: 'bg-gray-600/10 text-gray-600 dark:text-gray-400',
    unit: 'Set',
    responsiblePerson: 'SUNDRAM SIR',
  },
  'Shuttering Plate': {
    label: 'Site Maintenance & Shuttering Plates',
    icon: Layers,
    color: '#059669',
    bg: 'bg-emerald-600/10 text-emerald-600 dark:text-emerald-400',
    unit: 'Nos',
    responsiblePerson: 'PIYUSH SIR',
  },
  'Spare Parts': {
    label: 'Spare Parts (T.D. / Heavy Machinery)',
    icon: Package,
    color: '#DC2626',
    bg: 'bg-red-500/10 text-red-600 dark:text-red-400',
    unit: 'Lot',
    responsiblePerson: 'PRAVEEN SHRIVASTAV / SANDEEP CHOUDHARY',
  },
  'Mess Items': {
    label: 'Site Staff Mess Items & Camp Rations',
    icon: Package,
    color: '#16A34A',
    bg: 'bg-green-600/10 text-green-600 dark:text-green-400',
    unit: 'Month',
    responsiblePerson: 'ANAY SIR',
  },
  Miscellaneous: {
    label: 'Miscellaneous & Site Consumables',
    icon: Package,
    color: '#64748B',
    bg: 'bg-slate-500/10 text-slate-600 dark:text-slate-400',
    unit: 'Units',
    responsiblePerson: 'PIYUSH SIR',
  },
};

