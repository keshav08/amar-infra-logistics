// Theme Constants for Navy + Teal Brand Palette and Charts

export const BRAND_COLORS = {
  light: {
    background: '#F5F7FA',
    surface: '#FFFFFF',
    elevated: '#FFFFFF',
    border: '#E3E8EF',
    text: '#0B1B33',
    muted: '#5B6B82',
    primary: '#0F766E',
    primaryHover: '#115E59',
    textOnPrimary: '#FFFFFF',
  },
  dark: {
    background: '#0A1424',
    surface: '#0F1D33',
    elevated: '#162744',
    border: '#22365A',
    text: '#E8EEF7',
    muted: '#8FA3C0',
    primary: '#2DD4BF',
    primaryHover: '#5EEAD4',
    textOnPrimary: '#042F2E',
  },
};

export const STATUS_CHIP_COLORS = {
  pending: {
    light: { text: '#B45309', bg: '#FEF3C7' },
    dark: { text: '#FCD34D', bg: '#3A2A06' },
  },
  approved: {
    light: { text: '#15803D', bg: '#DCFCE7' },
    dark: { text: '#4ADE80', bg: '#0F2E1A' },
  },
  rejected: {
    light: { text: '#B91C1C', bg: '#FEE2E2' },
    dark: { text: '#F87171', bg: '#3B1212' },
  },
  query: {
    light: { text: '#6D28D9', bg: '#EDE9FE' },
    dark: { text: '#A78BFA', bg: '#231A3F' },
  },
  poIssued: {
    light: { text: '#1D4ED8', bg: '#DBEAFE' },
    dark: { text: '#60A5FA', bg: '#10223F' },
  },
  partial: {
    light: { text: '#0E7490', bg: '#CFFAFE' },
    dark: { text: '#22D3EE', bg: '#082F3A' },
  },
};

export const CHART_PALETTE_LIGHT = [
  '#0F766E', // Primary Teal
  '#3B82F6', // Blue
  '#F59E0B', // Amber
  '#8B5CF6', // Purple
  '#F43F5E', // Rose
  '#64748B', // Slate
];

export const CHART_PALETTE_DARK = [
  '#2DD4BF', // Light Teal
  '#3B82F6', // Blue
  '#F59E0B', // Amber
  '#8B5CF6', // Purple
  '#F43F5E', // Rose
  '#64748B', // Slate
];

export function getChartPalette(isDark: boolean = false): string[] {
  return isDark ? CHART_PALETTE_DARK : CHART_PALETTE_LIGHT;
}

