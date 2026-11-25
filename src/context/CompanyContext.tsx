'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { CompanySettings } from '@/types';

const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  id: 'company-amar-main',
  company_name: 'Amar',
  logo_url: '', // Empty uses built-in stylized Amar logo SVG
  address: 'Ring Road No. 1, Raipur (C.G.)',
  gstin: '22AAACI9988D1ZP',
  phone: '+91 771 4099000',
  email: 'procurement@amarinfra.com',
  reapproval_threshold_percentage: 10,
  advance_payment_enabled: false,
  updated_at: new Date().toISOString(),
};

const STORAGE_KEY = 'siteprocure_company_settings';

interface CompanyContextType {
  settings: CompanySettings;
  updateSettings: (newSettings: Partial<CompanySettings>) => void;
  resetSettings: () => void;
}

const CompanyContext = createContext<CompanyContextType | null>(null);

export function CompanyProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_COMPANY_SETTINGS);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = setTimeout(() => {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          setSettings(JSON.parse(saved));
        } else {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_COMPANY_SETTINGS));
        }
      } catch (err) {
        console.warn('Error reading company settings from localStorage:', err);
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const updateSettings = (newSettings: Partial<CompanySettings>) => {
    setSettings((prev) => {
      const updated = { ...prev, ...newSettings, updated_at: new Date().toISOString() };
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      }
      return updated;
    });
  };

  const resetSettings = () => {
    setSettings(DEFAULT_COMPANY_SETTINGS);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_COMPANY_SETTINGS));
    }
  };

  return (
    <CompanyContext.Provider value={{ settings, updateSettings, resetSettings }}>
      {children}
    </CompanyContext.Provider>
  );
}

export function useCompany() {
  const ctx = useContext(CompanyContext);
  if (!ctx) {
    throw new Error('useCompany must be used within a CompanyProvider');
  }
  return ctx;
}

