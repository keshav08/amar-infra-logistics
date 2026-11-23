'use client';

import React from 'react';
import { dbStore } from '@/lib/db-store';
import { useLanguage } from '@/context/LanguageContext';
import { jsPDF } from 'jspdf';
import { formatINR, formatDate } from '@/lib/utils';
import { FileDown, FileText, Download } from 'lucide-react';

interface ExportToolbarProps {
  selectedSiteId?: string;
}

export function ExportToolbar({ selectedSiteId }: ExportToolbarProps) {
  const { t } = useLanguage();

  const handleExportCSV = () => {
    const requirements = dbStore.getRequirements(selectedSiteId);
    if (requirements.length === 0) return;

    const headers = [
      'ID',
      'Site',
      'Item Category',
      'Quantity/Steel',
      'Priority',
      'Status',
      'Requested By',
      'Required By',
      'PO Number',
      'Created At',
    ];

    const rows = requirements.map((r) => [
      r.id,
      `"${r.site_name}"`,
      r.item_category,
      r.steel_details ? `"${r.steel_details.total_ton} MT"` : `"${r.item_details?.quantity || ''} ${r.item_details?.unit || ''}"`,
      r.priority,
      r.status,
      `"${r.requested_by_name}"`,
      r.required_by_date,
      r.po_id || '',
      r.created_at,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `AmarInfra_Procurement_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportExecutivePDF = () => {
    const doc = new jsPDF();
    const sites = dbStore.getSites();
    const pos = dbStore.getPOs();
    const payments = dbStore.getPayments();

    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 24, 'F');
    doc.setFillColor(245, 158, 11);
    doc.rect(0, 23, 210, 1.5, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('AMAR INFRASTRUCTURE & LOGISTICS - EXECUTIVE SUMMARY', 14, 12);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(203, 213, 225);
    doc.text(`Generated on: ${new Date().toLocaleString('en-IN')} | Amar Infra Portal`, 14, 18);

    let y = 34;
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('1. Active Sites & Financial Allocations', 14, y);
    y += 8;

    sites.forEach((site) => {
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text(`${site.name} (${site.code})`, 14, y);
      doc.setFont('helvetica', 'normal');
      doc.text(
        `Budget: ${formatINR(site.allocated_budget)} | Spent: ${formatINR(site.spent_amount)} | Incharge: ${site.incharge_name}`,
        14,
        y + 5
      );
      y += 11;
    });

    y += 4;
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('2. Recent Purchase Orders', 14, y);
    y += 8;

    pos.slice(0, 5).forEach((po) => {
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      doc.text(
        `${po.po_number} | ${po.vendor_name} | ${formatINR(po.grand_total)} | Status: ${po.status} | Site: ${po.site_name}`,
        14,
        y
      );
      y += 6;
    });

    doc.save(`AmarInfra_Executive_Summary_${Date.now()}.pdf`);
  };

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={handleExportCSV}
        className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 font-semibold flex items-center gap-1.5 transition-all shadow min-h-[36px]"
      >
        <FileDown className="w-3.5 h-3.5 text-emerald-400" />
        <span>{t('export_excel')}</span>
      </button>

      <button
        onClick={handleExportExecutivePDF}
        className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 font-semibold flex items-center gap-1.5 transition-all shadow min-h-[36px]"
      >
        <FileText className="w-3.5 h-3.5 text-amber-400" />
        <span>{t('export_pdf')}</span>
      </button>
    </div>
  );
}

