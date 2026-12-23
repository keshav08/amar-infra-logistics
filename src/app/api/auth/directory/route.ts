import { NextResponse, connection } from 'next/server';
import { getNeonSql } from '@/lib/neon-postgres';
import { serverError } from '@/lib/server/request-auth';
import type { AppSettings, SiteMaster, UserProfile } from '@/types';

/**
 * What the sign-up form needs before anyone is signed in: the approved sites to choose from and the Purchase Heads
 * a Purchase Associate can work under. Names and ids only; no phone numbers, amounts or other details.
 */
export async function GET() {
  await connection(); // answered per request, never prerendered at build time
  try {
    const sql = getNeonSql();
    const rows = (await sql`
      SELECT collection, payload FROM public.siteprocure_entities
      WHERE collection IN ('siteprocure_sites', 'siteprocure_users', 'siteprocure_settings')
    `) as Array<{ collection: string; payload: (SiteMaster | UserProfile | AppSettings) & { deleted_at?: string } }>;

    const sites = rows
      .filter((r) => r.collection === 'siteprocure_sites' && !r.payload.deleted_at)
      .map((r) => r.payload as SiteMaster)
      .filter((s) => s.active !== false && (s.approval_status ?? 'Approved') === 'Approved')
      .map((s) => ({ id: s.id, code: s.code, name: s.name }))
      .sort((a, b) => String(a.code).localeCompare(String(b.code)));

    const purchaseHeads = rows
      .filter((r) => r.collection === 'siteprocure_users' && !r.payload.deleted_at)
      .map((r) => r.payload as UserProfile)
      .filter((u) => u.role === 'purchase_head' && (u.account_status ?? 'Approved') === 'Approved')
      .map((u) => ({ id: u.id, name: u.name, assigned_materials: u.assigned_materials }));

    // The Director may keep making logins to themselves (Sunny, 23 Dec): the sign-up form is then not offered
    const signUpOpen = !rows.some((r) => r.collection === 'siteprocure_settings' && (r.payload as AppSettings).sign_up_open === false);

    return NextResponse.json({ success: true, sites, purchaseHeads, signUpOpen }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return serverError('auth/directory', error);
  }
}
