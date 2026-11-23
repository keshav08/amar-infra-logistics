-- =========================================================
-- SiteProcure: Construction Site Procurement & Approval System
-- Database Schema (PostgreSQL / Supabase)
-- =========================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Sites Table
CREATE TABLE IF NOT EXISTS sites (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(16) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    state VARCHAR(100) NOT NULL,
    address TEXT NOT NULL,
    incharge_name VARCHAR(150) NOT NULL,
    incharge_phone VARCHAR(20) NOT NULL,
    allocated_budget NUMERIC(15, 2) NOT NULL DEFAULT 0,
    spent_amount NUMERIC(15, 2) NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Items Master Table
CREATE TABLE IF NOT EXISTS items_master (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    category VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    default_unit VARCHAR(50) NOT NULL,
    description TEXT,
    typical_rate NUMERIC(12, 2) DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Vendors Master Table
CREATE TABLE IF NOT EXISTS vendors_master (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    gstin VARCHAR(20) NOT NULL,
    contact_person VARCHAR(150) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    email VARCHAR(150),
    address TEXT NOT NULL,
    bank_name VARCHAR(150),
    account_number VARCHAR(50),
    ifsc VARCHAR(20),
    last_rates JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. User Profiles Table (maps to Supabase auth.users)
CREATE TABLE IF NOT EXISTS user_profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    auth_user_id UUID,
    name VARCHAR(150) NOT NULL,
    phone VARCHAR(20) UNIQUE NOT NULL,
    role VARCHAR(50) NOT NULL CHECK (role IN ('site_engineer', 'purchaser', 'director', 'store_accounts')),
    site_id UUID REFERENCES sites(id) ON DELETE SET NULL,
    avatar_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Site Requirements (Purchase Requests)
CREATE TABLE IF NOT EXISTS site_requirements (
    id VARCHAR(50) PRIMARY KEY, -- e.g. REQ-2026-001
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
    item_category VARCHAR(100) NOT NULL,
    input_mode VARCHAR(20) NOT NULL CHECK (input_mode IN ('typed', 'photo', 'voice')),
    steel_details JSONB, -- { tmt_10mm, tmt_12mm, tmt_16mm, tmt_20mm, total_ton }
    item_details JSONB,  -- { item_name, quantity, unit, description }
    media_url TEXT,
    voice_transcript TEXT,
    priority VARCHAR(20) NOT NULL CHECK (priority IN ('normal', 'urgent')),
    required_by_date DATE NOT NULL,
    requested_by_id UUID NOT NULL REFERENCES user_profiles(id),
    requested_by_name VARCHAR(150) NOT NULL,
    requested_by_phone VARCHAR(20) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Draft', 'Submitted', 'Approved', 'Rejected', 'Query')),
    approval_comment TEXT,
    reviewed_by VARCHAR(150),
    reviewed_at TIMESTAMPTZ,
    advance_required BOOLEAN DEFAULT false,
    po_id VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Purchase Orders (PO)
CREATE TABLE IF NOT EXISTS purchase_orders (
    id VARCHAR(50) PRIMARY KEY, -- e.g. PO-2026-0042
    requirement_id VARCHAR(50) REFERENCES site_requirements(id) ON DELETE RESTRICT,
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
    site_address TEXT NOT NULL,
    site_incharge_name VARCHAR(150) NOT NULL,
    site_incharge_mobile VARCHAR(20) NOT NULL,
    vendor_id UUID NOT NULL REFERENCES vendors_master(id) ON DELETE RESTRICT,
    vendor_name VARCHAR(255) NOT NULL,
    vendor_gstin VARCHAR(20) NOT NULL,
    vendor_phone VARCHAR(20) NOT NULL,
    vendor_address TEXT NOT NULL,
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_base_amount NUMERIC(15, 2) NOT NULL DEFAULT 0,
    total_tax_amount NUMERIC(15, 2) NOT NULL DEFAULT 0,
    total_freight NUMERIC(15, 2) NOT NULL DEFAULT 0,
    grand_total NUMERIC(15, 2) NOT NULL DEFAULT 0,
    advance_amount_paid NUMERIC(15, 2) NOT NULL DEFAULT 0,
    balance_payable NUMERIC(15, 2) NOT NULL DEFAULT 0,
    delivery_date DATE NOT NULL,
    terms_and_conditions TEXT NOT NULL,
    remarks TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'Issued' CHECK (status IN ('Issued', 'Partially Received', 'Received', 'Cancelled')),
    pdf_url TEXT,
    created_by_id UUID NOT NULL REFERENCES user_profiles(id),
    created_by_name VARCHAR(150) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Goods Receipt Notes (GRN)
CREATE TABLE IF NOT EXISTS goods_receipt_notes (
    id VARCHAR(50) PRIMARY KEY, -- e.g. GRN-2026-0105
    po_id VARCHAR(50) NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    requirement_id VARCHAR(50) REFERENCES site_requirements(id) ON DELETE SET NULL,
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
    lot_number INT NOT NULL DEFAULT 1,
    vehicle_number VARCHAR(30) NOT NULL,
    qty_ordered NUMERIC(12, 3) NOT NULL,
    qty_received NUMERIC(12, 3) NOT NULL,
    unit VARCHAR(30) NOT NULL,
    cumulative_received_so_far NUMERIC(12, 3) NOT NULL,
    balance_remaining NUMERIC(12, 3) NOT NULL,
    discrepancy_flag VARCHAR(20) NOT NULL CHECK (discrepancy_flag IN ('exact', 'short', 'excess')),
    discrepancy_notes TEXT,
    kata_weight_gross NUMERIC(12, 3),
    kata_weight_tare NUMERIC(12, 3),
    kata_weight_net NUMERIC(12, 3),
    attachments JSONB NOT NULL DEFAULT '{}'::jsonb, -- { site_slip, bill, vehicle_photo_front, vehicle_photo_back, weighbridge_parchi, receipt_register }
    attachment_timestamps JSONB NOT NULL DEFAULT '{}'::jsonb,
    remarks TEXT,
    received_by_id UUID NOT NULL REFERENCES user_profiles(id),
    received_by_name VARCHAR(150) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Advance Payment Records
CREATE TABLE IF NOT EXISTS advance_payments (
    id VARCHAR(50) PRIMARY KEY,
    requirement_id VARCHAR(50) NOT NULL REFERENCES site_requirements(id) ON DELETE RESTRICT,
    po_id VARCHAR(50) REFERENCES purchase_orders(id) ON DELETE SET NULL,
    site_id UUID NOT NULL REFERENCES sites(id),
    amount NUMERIC(15, 2) NOT NULL,
    payment_mode VARCHAR(30) NOT NULL CHECK (payment_mode IN ('NEFT/RTGS', 'UPI', 'Cheque', 'Cash')),
    utr_reference VARCHAR(100) NOT NULL,
    proof_url TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Paid')),
    paid_at TIMESTAMPTZ,
    paid_by VARCHAR(150),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Payments (and 3-Way Match)
CREATE TABLE IF NOT EXISTS payments (
    id VARCHAR(50) PRIMARY KEY, -- e.g. PAY-2026-0089
    po_id VARCHAR(50) NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    grn_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
    vendor_id UUID NOT NULL REFERENCES vendors_master(id) ON DELETE RESTRICT,
    po_value NUMERIC(15, 2) NOT NULL,
    advance_adjusted NUMERIC(15, 2) NOT NULL DEFAULT 0,
    net_payable NUMERIC(15, 2) NOT NULL,
    grn_quantity_verified NUMERIC(12, 3) NOT NULL,
    bill_number VARCHAR(100) NOT NULL,
    bill_amount NUMERIC(15, 2) NOT NULL,
    bill_photo_url TEXT,
    three_way_match JSONB NOT NULL, -- { po_amount, grn_calculated_value, bill_amount, is_matched, variance_percentage, warnings }
    status VARCHAR(30) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Not Due', 'Pending', 'Approved', 'Paid')),
    approval_requested_at TIMESTAMPTZ,
    approved_by VARCHAR(150),
    approved_at TIMESTAMPTZ,
    amount_to_pay NUMERIC(15, 2) NOT NULL,
    amount_paid NUMERIC(15, 2) NOT NULL DEFAULT 0,
    payment_mode VARCHAR(30) CHECK (payment_mode IN ('NEFT/RTGS', 'UPI', 'Cheque', 'Cash')),
    utr_number VARCHAR(100),
    payment_proof_url TEXT,
    is_partial BOOLEAN NOT NULL DEFAULT false,
    payment_date DATE,
    paid_by VARCHAR(150),
    remarks TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Immutable Audit Trail
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    entity_type VARCHAR(50) NOT NULL,
    entity_id VARCHAR(100) NOT NULL,
    action VARCHAR(100) NOT NULL,
    from_status VARCHAR(50),
    to_status VARCHAR(50),
    actor_id UUID NOT NULL,
    actor_name VARCHAR(150) NOT NULL,
    actor_role VARCHAR(50) NOT NULL,
    comment TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Stock Ledger
CREATE TABLE IF NOT EXISTS stock_ledger (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    item_category VARCHAR(100) NOT NULL,
    item_name VARCHAR(255) NOT NULL,
    unit VARCHAR(30) NOT NULL,
    opening_stock NUMERIC(12, 3) NOT NULL DEFAULT 0,
    received_qty NUMERIC(12, 3) NOT NULL DEFAULT 0,
    issued_qty NUMERIC(12, 3) NOT NULL DEFAULT 0,
    closing_stock NUMERIC(12, 3) GENERATED ALWAYS AS (opening_stock + received_qty - issued_qty) STORED,
    minimum_threshold NUMERIC(12, 3) NOT NULL DEFAULT 10,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Diesel & Fuel Consumption
CREATE TABLE IF NOT EXISTS diesel_consumption (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    vehicle_or_machine_id VARCHAR(100) NOT NULL,
    vehicle_name VARCHAR(150) NOT NULL,
    vehicle_type VARCHAR(50) NOT NULL,
    hours_run_or_km NUMERIC(10, 2) NOT NULL,
    litres_filled NUMERIC(10, 2) NOT NULL,
    date DATE NOT NULL,
    driver_operator VARCHAR(150) NOT NULL,
    slip_no VARCHAR(50) NOT NULL,
    kmpl_or_lph NUMERIC(10, 2) NOT NULL,
    fuel_type VARCHAR(20) NOT NULL DEFAULT 'Diesel',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_req_site ON site_requirements(site_id);
CREATE INDEX IF NOT EXISTS idx_req_status ON site_requirements(status);
CREATE INDEX IF NOT EXISTS idx_po_site ON purchase_orders(site_id);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_grn_po ON goods_receipt_notes(po_id);
CREATE INDEX IF NOT EXISTS idx_payments_po ON payments(po_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);

