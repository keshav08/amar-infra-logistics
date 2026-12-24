import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { roundMoney, roundRate } from './amounts';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Compact units for Indian currency, largest first.
const COMPACT_UNITS = [
  { divisor: 10000000, label: 'Cr', digits: 2 },
  { divisor: 100000, label: 'L', digits: 2 },
  { divisor: 1000, label: 'K', digits: 1 },
];

/** "1.50 L" style text for an absolute amount >= 1,000, rolling up when rounding reaches the next unit. */
function formatCompactAmount(absAmount: number): string {
  const index = COMPACT_UNITS.findIndex((unit) => absAmount >= unit.divisor);
  const unit = COMPACT_UNITS[index];
  const text = (absAmount / unit.divisor).toFixed(unit.digits);
  const larger = COMPACT_UNITS[index - 1];
  if (larger && Number(text) >= larger.divisor / unit.divisor) {
    return `${(absAmount / larger.divisor).toFixed(larger.digits)} ${larger.label}`;
  }
  return `${text} ${unit.label}`;
}

// Indian Currency Formatter (₹)
export function formatINR(amount: number | undefined | null, compact: boolean = false): string {
  if (amount === undefined || amount === null || !Number.isFinite(amount)) return '₹0';

  const absAmount = Math.abs(amount);
  const fixed = absAmount.toFixed(2);
  // A value that rounds to zero is shown as zero, never as "-₹0"
  const sign = amount < 0 && Number(fixed) !== 0 ? '-' : '';

  if (compact && absAmount >= 1000) {
    return `${sign}₹${formatCompactAmount(absAmount)}`;
  }

  // Standard Indian comma separator format
  const parts = fixed.split('.');
  const integerPart = parts[0];
  const decimalPart = parts[1] === '00' ? '' : `.${parts[1]}`;

  let lastThree = integerPart.substring(integerPart.length - 3);
  const otherNumbers = integerPart.substring(0, integerPart.length - 3);
  if (otherNumbers !== '') {
    lastThree = ',' + lastThree;
  }
  const formatted = otherNumbers.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + lastThree;

  return `${sign}₹${formatted}${decimalPart}`;
}

/** A rate as people read it: like money, with a third decimal when it has one (₹194.915). */
export function formatRate(rate: number | undefined | null): string {
  const value = roundRate(Number(rate) || 0);
  return value === roundMoney(value) ? formatINR(value) : `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}`;
}

/**
 * Calendar day (YYYY-MM-DD) of a timestamp in the viewer's local time zone.
 * Plain dates pass through; unparseable input gives ''. Using the UTC prefix of an ISO string would
 * file anything before 05:30 IST under the previous day.
 */
export function toLocalDateKey(dateString: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return dateString;
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Today's calendar day (YYYY-MM-DD) in local time, for stamping records created now. */
export function todayDateKey(): string {
  return toLocalDateKey(new Date().toISOString());
}

/** The calendar day (YYYY-MM-DD) `days` from today, in local time. */
export function dateKeyDaysFromToday(days: number, now: Date = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return toLocalDateKey(date.toISOString());
}

// Date formatter
export function formatDate(dateString?: string): string {
  if (!dateString) return '-';
  try {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return dateString;
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return dateString;
  }
}

/**
 * How long ago something happened, in a few words: "Just now", "5 min ago", "3 h ago",
 * "Yesterday", then the date ("02 Dec 2026"). Used where a full date and time is too long.
 */
export function formatRelativeTime(dateString?: string, now: Date = new Date()): string {
  if (!dateString) return '-';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24 && date.getDate() === now.getDate()) return `${hours} h ago`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return 'Yesterday';
  }
  return formatDate(dateString);
}

export function formatDateTime(dateString?: string): string {
  if (!dateString) return '-';
  try {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return dateString;
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    return dateString;
  }
}

// Indian Vehicle Registration Number Validator
// Formats: CG 04 AB 1234, CG04AB1234, OD-15-B-9988, MH12DE1432, DL-1C-AA-1111
export function validateIndianVehicleNumber(vehicleNo: string): boolean {
  if (!vehicleNo) return false;
  const clean = vehicleNo.trim().toUpperCase().replace(/[\s-]/g, '');
  // Format: 2 letters (State) + 1-2 digits (RTO) + optional 1-3 letters + 4 digits
  const regex = /^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$/;
  return regex.test(clean);
}

/** The longest vehicle text kept: a registration, or a short description with a number (Sunny, 21 Dec). */
export const MAX_VEHICLE_TEXT = 40;

/** The longest name kept for who took a delivery. */
export const MAX_PERSON_NAME = 60;

/**
 * What is wrong with a vehicle number as typed, or null when it will do. It is required, and is either a full Indian
 * registration (CG-04-JB-8821) or whatever the site knows of the vehicle with its number, since the whole number is
 * often not known: "E riksha - 7808", "Auto - 1234", "Hywa - 5521" (Sunny, 21 Dec). So it only needs a digit.
 */
export function vehicleNumberProblem(raw?: string | null): string | null {
  const value = (raw ?? '').trim();
  if (!value) return 'Enter the vehicle number.';
  if (!/\d/.test(value)) return 'Add the vehicle number, e.g. CG07LY4441 or Auto - 1234.';
  if (value.length > MAX_VEHICLE_TEXT) return `Keep the vehicle to ${MAX_VEHICLE_TEXT} characters.`;
  return null;
}

/** A vehicle as saved: a full registration as CG-07-LY-4441; anything else as typed, in capitals, spaces tidied. */
export function formatVehicleNumber(raw: string): string {
  if (!validateIndianVehicleNumber(raw)) return raw.trim().replace(/\s+/g, ' ').toUpperCase();
  const clean = raw.trim().toUpperCase().replace(/[\s-]/g, '');
  const state = clean.substring(0, 2);
  let rest = clean.substring(2);
  // Match RTO (1-2 digits)
  const rtoMatch = rest.match(/^\d{1,2}/);
  if (!rtoMatch) return raw.toUpperCase();
  const rto = rtoMatch[0];
  rest = rest.substring(rto.length);
  // Match series letters
  const seriesMatch = rest.match(/^[A-Z]{1,3}/);
  if (!seriesMatch) return `${state}-${rto}-${rest}`;
  const series = seriesMatch[0];
  const number = rest.substring(series.length);
  return `${state}-${rto}-${series}-${number}`;
}

// Client-side image compression with timestamp watermark
export async function compressAndWatermarkImage(
  file: File | Blob,
  siteName: string = 'Amar Infra',
  extraDetail?: string,
  extraRef?: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(e.target?.result as string);
          return;
        }

        // Target max dimension 1280px for high quality yet small size (<200KB)
        const maxDim = 1280;
        let width = img.width;
        let height = img.height;

        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }

        canvas.width = width;
        canvas.height = height;

        // Draw image
        ctx.drawImage(img, 0, 0, width, height);

        // Stamp timestamp watermark band at bottom
        const timestamp = new Date().toLocaleString('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'medium',
        });
        const extraInfo = [extraDetail, extraRef].filter(Boolean).join(' • ');
        const watermarkText = `Amar Infra • ${siteName}${extraInfo ? ` • ${extraInfo}` : ''} • ${timestamp}`;

        const barHeight = Math.max(32, Math.round(height * 0.04));
        ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.fillRect(0, height - barHeight, width, barHeight);

        ctx.fillStyle = '#f59e0b';
        ctx.font = `bold ${Math.round(barHeight * 0.45)}px sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.fillText(watermarkText, 16, height - barHeight / 2);

        // Export as JPEG with 0.72 quality
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        resolve(dataUrl);
      };
      img.onerror = reject;
      img.src = e.target?.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Indian GSTIN Validator (15-character standard format: 22AAACI9988D1ZP)
export function validateIndianGSTIN(gstin: string): boolean {
  if (!gstin) return false;
  const clean = gstin.trim().toUpperCase();
  const regex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  return regex.test(clean);
}

// Indian GST e-Way Bill Validator (12-digit numeric standard format)
export function validateIndianEWayBill(eway: string): boolean {
  if (!eway) return false;
  const clean = eway.replace(/\s+/g, '').trim();
  return /^\d{12}$/.test(clean);
}

// Compare quoted rate against baseline rate to highlight price spikes
export function calculateRateVariance(
  rate: number,
  baselineRate: number,
  thresholdPercent: number = 10
): { variancePct: number; isHighVariance: boolean } {
  if (!baselineRate || baselineRate <= 0 || !rate || rate <= 0) {
    return { variancePct: 0, isHighVariance: false };
  }
  const variancePct = ((rate - baselineRate) / baselineRate) * 100;
  return {
    variancePct: Number(variancePct.toFixed(1)),
    isHighVariance: variancePct > thresholdPercent,
  };
}

// Web Audio API Synth Chimes - Sound disabled per user request
export function playChime(_type?: 'notification' | 'approve' | 'reject' | 'success') {
  // Sound completely muted/disabled across the application
  return;
}


/** Up to two upper-case initials for an avatar chip; "?" when there is no name. */
export function getInitials(fullName: string): string {
  const letters = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase());
  return letters.length > 0 ? letters.join('') : '?';
}
