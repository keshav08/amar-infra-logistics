import { describe, it, expect } from 'vitest';
import { dbStore } from '@/lib/db-store';
import {
  isSiteVisibleToUser,
  isRequirementVisibleToUser,
  isPOVisibleToUser,
} from '@/lib/access-scope';
import { dateKeyDaysFromToday } from '@/lib/utils';

describe('Account approval and per-role visibility', () => {
  it('sends every new account for approval by the right people, and keeps no PIN in the record', () => {
    dbStore.resetToDefaults();

    // 1. New Site Engineer -> Pending, only Director can approve
    const seUser = dbStore.registerUser({
      name: 'Kiran Patel',
      phone: '9826177777',
      role: 'site_engineer',
      pin: '4321',
    });
    expect(seUser.account_status).toBe('Pending');
    expect(seUser.pin).toBeUndefined();
    expect(() => dbStore.approveUser(seUser.id, 'Yogesh Sir', 'purchase_head')).toThrow(
      /Only Director can approve/
    );
    dbStore.approveUser(seUser.id, 'Amar Singhania', 'director');

    // 2. New Purchase Head -> Pending, only Director can approve
    const phUser = dbStore.registerUser({
      name: 'Raghav Verma',
      phone: '9826166666',
      role: 'purchase_head',
      pin: '5678',
    });
    expect(phUser.account_status).toBe('Pending');
    expect(() => dbStore.approveUser(phUser.id, 'Yogesh Sir', 'purchase_head')).toThrow(
      /Only Director can approve/
    );
    dbStore.approveUser(phUser.id, 'Amar Singhania', 'director');

    // 3. New Purchase Associate -> Pending, can be approved by Admin (Director) OR Purchase Head
    const paUser = dbStore.registerUser({
      name: 'Neha Sharma',
      phone: '9826155555',
      role: 'purchaser',
      pin: '2468',
    });
    expect(paUser.account_status).toBe('Pending');
    expect(dbStore.getPendingUsersForRole('purchase_head').some((u) => u.id === paUser.id)).toBe(true);
    expect(() => dbStore.approveUser(paUser.id, 'Ramesh', 'site_engineer')).toThrow(
      /Only Admin \(Director\) or Purchase Head/
    );
    dbStore.approveUser(paUser.id, 'Yogesh Sir', 'purchase_head');

    // 4. Only Admin (Director) can change any user's role
    expect(() => dbStore.updateUserRole(paUser.id, 'purchase_head', 'Yogesh Sir', 'purchase_head')).toThrow(
      /Only Admin \(Director\) can change user roles/
    );
    const updated = dbStore.updateUserRole(paUser.id, 'purchase_head', 'Karan', 'director');
    expect(updated?.role).toBe('purchase_head');

    // 5. A Director sign-up waits for an existing Director too: nobody makes themselves Director
    const selfMadeDirector = dbStore.registerUser({ name: 'Someone', phone: '9826188888', role: 'director', pin: '4826' });
    expect(selfMadeDirector.account_status).toBe('Pending');

    // 6. Rejected user can re-submit registration and transitions back to Pending
    const rejUser = dbStore.registerUser({
      name: 'Vikash Test',
      phone: '9826199999',
      role: 'site_engineer',
      pin: '1111',
    });
    dbStore.rejectUser(rejUser.id, 'Karan', 'director');

    const resubmitted = dbStore.registerUser({
      name: 'Vikash Test Updated',
      phone: '9826199999',
      role: 'site_engineer',
      pin: '2222',
    });
    expect(resubmitted.account_status).toBe('Pending');
    expect(resubmitted.pin).toBeUndefined();
  });

  it('only the Director deletes an account, never their own, and the deletion is in the audit trail', async () => {
    dbStore.resetToDefaults();
    const person = dbStore.registerUser({ name: 'Kiran Patel', phone: '9826177777', role: 'site_engineer', pin: '4321' });
    const director = dbStore.getUsers().find((u) => u.role === 'director')!;
    const head = dbStore.getUsers().find((u) => u.role === 'purchase_head')!;

    await expect(dbStore.deleteUser(person.id, head)).rejects.toThrow(/Only the Director/);
    await expect(dbStore.deleteUser(director.id, director)).rejects.toThrow(/your own account/);
    expect(dbStore.getUsers().some((u) => u.id === person.id)).toBe(true);

    await dbStore.deleteUser(person.id, director);
    expect(dbStore.getUsers().some((u) => u.id === person.id)).toBe(false);
    expect(dbStore.getAuditLogs('user', person.id)[0]).toMatchObject({
      action: 'USER_DELETED',
      actor_id: director.id,
    });
    await expect(dbStore.deleteUser(person.id, director)).rejects.toThrow(/no longer exists/);
  });

  it('segregates sites and materials per role while granting Admin full visibility', () => {
    const ph = dbStore.registerUser({
      name: 'Head Steel',
      phone: '9826170001',
      role: 'purchase_head',
      pin: '1234',
      assigned_materials: ['Steel'],
    });
    dbStore.approveUser(ph.id, 'Karan', 'director');

    const assoc = dbStore.registerUser({
      name: 'Assoc Steel',
      phone: '9826170002',
      role: 'purchaser',
      pin: '1234',
      reports_to_head_id: ph.id,
      reports_to_head_name: ph.name,
    });
    dbStore.approveUser(assoc.id, ph.name, 'purchase_head');

    const se = dbStore.registerUser({
      name: 'Eng Site A',
      phone: '9826170003',
      role: 'site_engineer',
      pin: '1234',
      assigned_site_ids: ['site-odi'],
    });
    dbStore.approveUser(se.id, 'Karan', 'director');

    const admin = {
      id: 'user-karan',
      name: 'Karan',
      phone: '9876543210',
      role: 'director' as const,
    };

    const allUsers = dbStore.getUsers();
    const steelReqOdi = {
      id: 'REQ-S1',
      site_id: 'site-odi',
      site_name: 'Odisha',
      project_manager_id: 'pm-1',
      project_manager_name: 'PM',
      item_category: 'Steel',
      categories: ['Steel'],
      items: [{ id: '1', category: 'Steel', item_name: 'TMT 12mm', quantity: 10, unit: 'MT' }],
      input_mode: 'typed' as const,
      priority: 'normal' as const,
      required_by_date: dateKeyDaysFromToday(14),
      requested_by_id: se.id,
      requested_by_name: se.name,
      requested_by_phone: se.phone,
      status: 'Submitted' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const cementReqCg3 = {
      ...steelReqOdi,
      id: 'REQ-C1',
      site_id: 'site-cg3',
      item_category: 'Cement',
      categories: ['Cement'],
      items: [{ id: '2', category: 'Cement', item_name: 'OPC 53', quantity: 50, unit: 'Bags' }],
    };

    // Site Engineer sees only site-odi
    expect(isSiteVisibleToUser('site-odi', se)).toBe(true);
    expect(isSiteVisibleToUser('site-cg3', se)).toBe(false);
    expect(isRequirementVisibleToUser(steelReqOdi, se, allUsers)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, se, allUsers)).toBe(false);

    // Purchase Head & reporting Purchase Associate see only Steel
    expect(isRequirementVisibleToUser(steelReqOdi, ph, allUsers)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, ph, allUsers)).toBe(false);
    expect(isRequirementVisibleToUser(steelReqOdi, assoc, allUsers)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, assoc, allUsers)).toBe(false);

    // Admin sees everything
    expect(isSiteVisibleToUser('site-cg3', admin)).toBe(true);
    expect(isRequirementVisibleToUser(cementReqCg3, admin, allUsers)).toBe(true);
    expect(
      isPOVisibleToUser(
        {
          id: 'PO-C1',
          po_number: 'PO-1',
          requirement_id: 'REQ-C1',
          site_id: 'site-cg3',
          site_name: 'CG-03',
          site_address: 'CG',
          site_incharge_name: 'Raju',
          site_incharge_mobile: '9826100000',
          vendor_id: 'v-1',
          vendor_name: 'Vendor',
          vendor_gstin: '',
          vendor_phone: '',
          vendor_address: '',
          items: [{ id: 'i1', category: 'Cement', item_name: 'OPC 53', specifications: '', quantity: 50, unit: 'Bags', rate: 350, gst_percent: 28, freight_amount: 0, amount: 17500 }],
          total_base_amount: 17500,
          total_tax_amount: 4900,
          total_freight: 0,
          grand_total: 22400,
          advance_amount_paid: 0,
          balance_payable: 22400,
          delivery_date: dateKeyDaysFromToday(10),
          terms_and_conditions: '',
          status: 'Issued',
          created_by_id: assoc.id,
          created_by_name: assoc.name,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        assoc,
        allUsers
      )
    ).toBe(false);
  });
});

