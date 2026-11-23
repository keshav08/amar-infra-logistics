-- =========================================================
-- SiteProcure: Row Level Security (RLS) Policies
-- Enforces role-based permissions per company rules:
--   - Site Engineer: access to assigned site requirements & GRNs
--   - Purchaser: view approved requests, create POs, make payments
--   - Director: full view & approval across all sites
--   - Store/Accounts: read access + payment records
-- =========================================================

-- Enable RLS on all operational tables
ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE items_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE goods_receipt_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE advance_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE diesel_consumption ENABLE ROW LEVEL SECURITY;

-- Helper functions to get current user role and site
CREATE OR REPLACE FUNCTION current_user_role()
RETURNS TEXT AS $$
  SELECT role FROM user_profiles WHERE auth_user_id = auth.uid() LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION current_user_site()
RETURNS UUID AS $$
  SELECT site_id FROM user_profiles WHERE auth_user_id = auth.uid() LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER;

-- SITES:
-- All authenticated users can read active sites
CREATE POLICY "Allow read active sites to all"
ON sites FOR SELECT
USING (true);

-- Only directors can insert or update sites
CREATE POLICY "Allow directors to manage sites"
ON sites FOR ALL
USING (current_user_role() = 'director');

-- ITEMS & VENDORS:
-- Everyone can read item masters and vendor catalogs
CREATE POLICY "Allow read items to all" ON items_master FOR SELECT USING (true);
CREATE POLICY "Allow purchaser and director to manage items" ON items_master FOR ALL 
USING (current_user_role() IN ('purchaser', 'director'));

CREATE POLICY "Allow read vendors to all" ON vendors_master FOR SELECT USING (true);
CREATE POLICY "Allow purchaser and director to manage vendors" ON vendors_master FOR ALL 
USING (current_user_role() IN ('purchaser', 'director'));

-- SITE REQUIREMENTS:
-- Site Engineer: can read and create for their assigned site
CREATE POLICY "Site engineers read their site requirements"
ON site_requirements FOR SELECT
USING (
  current_user_role() IN ('director', 'purchaser', 'store_accounts')
  OR (current_user_role() = 'site_engineer' AND (site_id = current_user_site() OR requested_by_id IN (SELECT id FROM user_profiles WHERE auth_user_id = auth.uid())))
);

CREATE POLICY "Site engineers create requirements"
ON site_requirements FOR INSERT
WITH CHECK (
  current_user_role() = 'site_engineer' 
  OR current_user_role() = 'director'
);

CREATE POLICY "Directors and purchasers update requirement status"
ON site_requirements FOR UPDATE
USING (
  current_user_role() IN ('director', 'purchaser')
  OR (current_user_role() = 'site_engineer' AND status = 'Draft')
);

-- PURCHASE ORDERS:
-- Everyone can read POs (site engineers see POs for their site)
CREATE POLICY "Read purchase orders"
ON purchase_orders FOR SELECT
USING (
  current_user_role() IN ('director', 'purchaser', 'store_accounts')
  OR (current_user_role() = 'site_engineer' AND site_id = current_user_site())
);

CREATE POLICY "Purchasers and directors create/update POs"
ON purchase_orders FOR ALL
USING (current_user_role() IN ('purchaser', 'director'));

-- GOODS RECEIPT NOTES:
-- Site engineers create and read GRNs for their site
CREATE POLICY "Read GRNs"
ON goods_receipt_notes FOR SELECT
USING (
  current_user_role() IN ('director', 'purchaser', 'store_accounts')
  OR (current_user_role() = 'site_engineer' AND site_id = current_user_site())
);

CREATE POLICY "Site engineers and store create GRNs"
ON goods_receipt_notes FOR INSERT
WITH CHECK (
  current_user_role() IN ('site_engineer', 'director', 'store_accounts')
);

-- PAYMENTS & ADVANCE:
-- Accounts, Purchaser, Director can view and update payments
CREATE POLICY "Read payments"
ON payments FOR SELECT
USING (current_user_role() IN ('director', 'purchaser', 'store_accounts'));

CREATE POLICY "Manage payments"
ON payments FOR ALL
USING (current_user_role() IN ('director', 'purchaser', 'store_accounts'));

CREATE POLICY "Manage advance payments"
ON advance_payments FOR ALL
USING (current_user_role() IN ('director', 'purchaser', 'store_accounts'));

-- AUDIT LOGS:
-- Immutable: Insert allowed, no updates or deletes permitted
CREATE POLICY "Read audit logs"
ON audit_logs FOR SELECT
USING (true);

CREATE POLICY "Insert audit logs"
ON audit_logs FOR INSERT
WITH CHECK (true);

-- STOCK & CONSUMPTION:
CREATE POLICY "Read stock ledger" ON stock_ledger FOR SELECT USING (true);
CREATE POLICY "Manage stock ledger" ON stock_ledger FOR ALL 
USING (current_user_role() IN ('director', 'store_accounts', 'purchaser', 'site_engineer'));

CREATE POLICY "Read diesel consumption" ON diesel_consumption FOR SELECT USING (true);
CREATE POLICY "Insert diesel consumption" ON diesel_consumption FOR INSERT 
WITH CHECK (current_user_role() IN ('site_engineer', 'store_accounts', 'director'));

