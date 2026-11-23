import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Indian Currency Formatter (₹)
export function formatINR(amount: number | undefined | null, compact: boolean = false): string {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  
  if (compact) {
    if (Math.abs(amount) >= 10000000) {
      return `₹${(amount / 10000000).toFixed(2)} Cr`;
    }
    if (Math.abs(amount) >= 100000) {
      return `₹${(amount / 100000).toFixed(2)} L`;
    }
    if (Math.abs(amount) >= 1000) {
      return `₹${(amount / 1000).toFixed(1)} K`;
    }
  }

  // Standard Indian comma separator format
  const parts = amount.toFixed(2).split('.');
  let integerPart = parts[0];
  const decimalPart = parts[1] === '00' ? '' : `.${parts[1]}`;
  
  const isNegative = integerPart.startsWith('-');
  if (isNegative) integerPart = integerPart.substring(1);

  let lastThree = integerPart.substring(integerPart.length - 3);
  const otherNumbers = integerPart.substring(0, integerPart.length - 3);
  if (otherNumbers !== '') {
    lastThree = ',' + lastThree;
  }
  const formatted = otherNumbers.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + lastThree;

  return `${isNegative ? '-' : ''}₹${formatted}${decimalPart}`;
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

export function formatVehicleNumber(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/[\s-]/g, '');
  if (clean.length < 5) return raw.toUpperCase();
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
  siteName: string = 'SiteProcure'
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
        const watermarkText = `SiteProcure • ${siteName} • ${timestamp}`;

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

// Web Audio API Synth Chimes (Real-time pop-up alert & Action Haptics)
export function playChime(type: 'notification' | 'approve' | 'reject' | 'success') {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    if (type === 'notification') {
      // Construction alert chime: two crisp bell tones (880Hz -> 1320Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(880, ctx.currentTime);
      gain1.gain.setValueAtTime(0.15, ctx.currentTime);
      gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start();
      osc1.stop(ctx.currentTime + 0.35);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1320, ctx.currentTime + 0.12);
      gain2.gain.setValueAtTime(0.2, ctx.currentTime + 0.12);
      gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(ctx.currentTime + 0.12);
      osc2.stop(ctx.currentTime + 0.55);
    } else if (type === 'approve' || type === 'success') {
      // Harmonic chord: C5 -> E5 -> G5
      const freqs = [523.25, 659.25, 783.99];
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.06);
        gain.gain.setValueAtTime(0.12, ctx.currentTime + idx * 0.06);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45 + idx * 0.06);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + idx * 0.06);
        osc.stop(ctx.currentTime + 0.5 + idx * 0.06);
      });
    } else if (type === 'reject') {
      // Low dual warning buzz
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(180, ctx.currentTime + 0.25);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    }
  } catch {
    // Ignore audio context error if browser blocks autoplay before user gesture
  }
}

