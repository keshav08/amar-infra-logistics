import type { SiteMaster } from '@/types';

/**
 * The site changes the client asked for on 9 Dec 2026 (Changes.pdf 1.4 and point 5). The official site list
 * (seed-data.ts) carries them, and scripts/site-changes-1209.mjs writes them to a database so phones already in use
 * get them on their next sync. This file imports nothing but a type, so that script can load it.
 */

/** "Add site: Transport Dept". Not a road project: no construction budget, like Head Office. */
export const TRANSPORT_DEPT_SITE: SiteMaster = {
  id: 'site-transport',
  code: 'TRANSPORT',
  name: 'Transport Dept',
  state: 'Chhattisgarh',
  address: '',
  // In-charge to be confirmed by the client: the PO form asks for the name and mobile until it is set
  incharge_name: '',
  incharge_phone: '',
  allocated_budget: 0,
  spent_amount: 0,
  active: true,
  approval_status: 'Approved',
  remarks: 'Transport department',
  open_requirements_count: 0,
  pending_pos_count: 0,
  pending_payments_count: 0,
};

/**
 * "Create site CG3": a third site beside CG-03 P1 (whose id is already site-cg3) and CG-03 P2, so it has its own id.
 * Address, in-charge and budget to be confirmed by the client.
 */
export const CG03_SITE: SiteMaster = {
  id: 'site-cg03',
  code: 'CG-03',
  name: 'CG-03 Hatma Kondagaon',
  state: 'Chhattisgarh',
  address: '',
  incharge_name: '',
  incharge_phone: '',
  allocated_budget: 0,
  spent_amount: 0,
  active: true,
  approval_status: 'Approved',
  open_requirements_count: 0,
  pending_pos_count: 0,
  pending_payments_count: 0,
};

/** "Home is to be removed": the Home Requirement site is switched off. Its past records stay readable. */
export const SITES_SWITCHED_OFF = [{ id: 'site-home-requirement', remarks: 'OFF (removed at the client\'s request, 9 Dec 2026)' }];
