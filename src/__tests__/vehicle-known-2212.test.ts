import { describe, expect, it } from 'vitest';
import { knownVehicles, vehicleForReceipt, vehicleMatches } from '@/lib/fleet';

/** Karan, 22 Dec: often only the end of a vehicle number is known, and the GRN should carry the challan's vehicle. */
describe('the vehicle number', () => {
  const challans = ['CG-07-CK-1111', 'cg07ck1111', 'CG-04-JB-8821', 'CK1111', 'Auto - 1234'].map((vehicle_number) => ({ vehicle_number }));

  it('offers the full number for its last part, and not the short form itself', () => {
    const known = knownVehicles([{ number: 'CG07LY4441' }], challans);
    expect(known[0]).toBe('CG-07-CK-1111');
    expect(known).not.toContain('CK1111');
    expect(vehicleMatches(known, 'ck1111')).toEqual(['CG-07-CK-1111']);
    expect(vehicleMatches(known, '4441')).toEqual(['CG-07-LY-4441']);
    expect(vehicleMatches(known, '1234')).toEqual(['AUTO - 1234']);
  });

  it('offers nothing for one character, a new number, or one already complete', () => {
    const known = knownVehicles([], challans);
    expect(vehicleMatches(known, 'C')).toEqual([]);
    expect(vehicleMatches(known, 'ZZ9999')).toEqual([]);
    expect(vehicleMatches(known, 'CG07CK1111')).toEqual([]);
  });

  it('a receipt starts with the vehicle of the challan on its way, else the diesel PO’s, else empty', () => {
    const c = (status: 'Dispatched' | 'Received', vehicle_number: string, created_at: string) => ({ po_id: 'P', status, vehicle_number, date: '', created_at });
    const all = [c('Dispatched', 'CG-07-CK-1111', '2026-12-20'), c('Dispatched', 'CG-07-CK-2222', '2026-12-21'), c('Received', 'CG-07-CK-3333', '2026-12-22')];
    expect(vehicleForReceipt({ id: 'P' }, all)).toBe('CG-07-CK-2222');
    expect(vehicleForReceipt({ id: 'Q', vehicle_number: 'CG-04-JB-8821' }, all)).toBe('CG-04-JB-8821');
    expect(vehicleForReceipt({ id: 'Q' }, all)).toBe('');
  });
});
