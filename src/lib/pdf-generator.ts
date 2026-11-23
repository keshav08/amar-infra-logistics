import { jsPDF } from 'jspdf';
import { PurchaseOrder } from '@/types';
import { formatINR, formatDate } from './utils';

export function generatePOPDF(po: PurchaseOrder): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  // Header Banner (Industrial Dark Slate)
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Accent Line (Safety Amber)
  doc.setFillColor(245, 158, 11); // amber-500
  doc.rect(0, 27, pageWidth, 2, 'F');

  // App / Company Title
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('AMAR INFRASTRUCTURE & LOGISTICS', 14, 12);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225); // slate-300
  doc.text('Roads, Highways & Bridges Infrastructure Division', 14, 18);
  doc.text('Regd. Office: Ring Road No. 1, Raipur (C.G.) | GSTIN: 22AAACI9988D1ZP', 14, 23);

  // PO Badge right side
  doc.setTextColor(245, 158, 11);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('PURCHASE ORDER', pageWidth - 14, 13, { align: 'right' });
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.text(po.po_number, pageWidth - 14, 19, { align: 'right' });
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(`Date: ${formatDate(po.created_at)}`, pageWidth - 14, 24, { align: 'right' });

  y = 36;

  // Vendor & Delivery Grid (2 columns)
  const colWidth = (pageWidth - 34) / 2;

  // Left Box: Vendor Info
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, colWidth, 38, 2, 2, 'FD');

  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('VENDOR / SUPPLIER DETAILS:', 18, y + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(po.vendor_name, 18, y + 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`GSTIN: ${po.vendor_gstin}`, 18, y + 17);
  doc.text(`Phone: ${po.vendor_phone}`, 18, y + 22);
  const vendorAddressLines = doc.splitTextToSize(po.vendor_address, colWidth - 8);
  doc.text(vendorAddressLines, 18, y + 27);

  // Right Box: Delivery & Site Incharge Info
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14 + colWidth + 6, y, colWidth, 38, 2, 2, 'FD');

  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('DELIVERY SITE & INCHARGE:', 14 + colWidth + 10, y + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`${po.site_name}`, 14 + colWidth + 10, y + 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Incharge: ${po.site_incharge_name} (${po.site_incharge_mobile})`, 14 + colWidth + 10, y + 17);
  doc.text(`Expected Delivery: ${formatDate(po.delivery_date)}`, 14 + colWidth + 10, y + 22);
  const siteAddressLines = doc.splitTextToSize(`Destination: ${po.site_address}`, colWidth - 8);
  doc.text(siteAddressLines, 14 + colWidth + 10, y + 27);

  y += 44;

  // Items Table Header
  doc.setFillColor(30, 41, 59); // slate-800
  doc.rect(14, y, pageWidth - 28, 7, 'F');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255);
  doc.text('#', 17, y + 5);
  doc.text('Item Description & Specs', 26, y + 5);
  doc.text('Qty', 95, y + 5, { align: 'right' });
  doc.text('Unit', 110, y + 5);
  doc.text('Rate (₹)', 135, y + 5, { align: 'right' });
  doc.text('GST %', 152, y + 5, { align: 'right' });
  doc.text('Freight', 168, y + 5, { align: 'right' });
  doc.text('Total (₹)', pageWidth - 17, y + 5, { align: 'right' });

  y += 7;

  // Table Body Rows
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  po.items.forEach((item, index) => {
    const isEven = index % 2 === 0;
    if (isEven) {
      doc.setFillColor(248, 250, 252);
      doc.rect(14, y, pageWidth - 28, 9, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y + 9, pageWidth - 14, y + 9);

    doc.setTextColor(15, 23, 42);
    doc.text(String(index + 1), 17, y + 6);
    
    // Item name + specs truncated
    const nameStr = item.specifications ? `${item.item_name} (${item.specifications})` : item.item_name;
    const truncated = doc.splitTextToSize(nameStr, 65)[0];
    doc.text(truncated, 26, y + 6);

    doc.text(String(item.quantity), 95, y + 6, { align: 'right' });
    doc.text(item.unit, 110, y + 6);
    doc.text(item.rate.toLocaleString('en-IN'), 135, y + 6, { align: 'right' });
    doc.text(`${item.gst_percent}%`, 152, y + 6, { align: 'right' });
    doc.text(item.freight_amount.toLocaleString('en-IN'), 168, y + 6, { align: 'right' });
    doc.text(item.amount.toLocaleString('en-IN'), pageWidth - 17, y + 6, { align: 'right' });

    y += 9;
  });

  y += 4;

  // Summary Totals on Right
  const totalsX = pageWidth - 80;
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);

  doc.text('Subtotal (Base Value):', totalsX, y);
  doc.text(formatINR(po.total_base_amount), pageWidth - 17, y, { align: 'right' });
  y += 5;

  doc.text('Total GST Tax:', totalsX, y);
  doc.text(formatINR(po.total_tax_amount), pageWidth - 17, y, { align: 'right' });
  y += 5;

  doc.text('Total Freight Charges:', totalsX, y);
  doc.text(formatINR(po.total_freight), pageWidth - 17, y, { align: 'right' });
  y += 6;

  // Grand Total Highlight
  doc.setFillColor(254, 243, 199); // amber-100
  doc.rect(totalsX - 2, y - 4, 80 - 15, 8, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Grand Total:', totalsX, y + 1.5);
  doc.setTextColor(180, 83, 9); // amber-700
  doc.text(formatINR(po.grand_total), pageWidth - 17, y + 1.5, { align: 'right' });

  if (po.advance_amount_paid > 0) {
    y += 9;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Less Advance Paid:', totalsX, y);
    doc.setTextColor(22, 101, 52); // green-700
    doc.text(`-${formatINR(po.advance_amount_paid)}`, pageWidth - 17, y, { align: 'right' });

    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('Net Balance Payable:', totalsX, y);
    doc.text(formatINR(po.balance_payable), pageWidth - 17, y, { align: 'right' });
  }

  // Terms and Conditions Box
  y = Math.max(y + 10, 180);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(14, y, pageWidth - 28, 30, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('TERMS & CONDITIONS & NOTES:', 18, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  const termsText = po.terms_and_conditions || 
    '1. Material must conform strictly to IS standards and project test specs.\n' +
    '2. Delivery with GST Invoice, Weighbridge Kata Slip, and Mill Test Certificate mandatory.\n' +
    '3. Site Engineer inspection & GRN approval required prior to release of final payment.\n' +
    '4. Any rejected lot will be removed from site at vendor’s own risk and cost within 48 hours.';
  const splitTerms = doc.splitTextToSize(termsText, pageWidth - 36);
  doc.text(splitTerms, 18, y + 12);

  // Signatures
  y += 40;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);

  doc.line(18, y, 65, y);
  doc.text('Prepared by (Purchaser)', 18, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(po.created_by_name, 18, y + 8);

  doc.line(pageWidth - 75, y, pageWidth - 18, y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Authorised Signatory / Director', pageWidth - 75, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Amar Singhania (Director)', pageWidth - 75, y + 8);

  // Footer
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('This is an official computer generated document issued via Amar Infra Logistics & Procurement System.', pageWidth / 2, 290, { align: 'center' });

  return doc;
}

