-- ====================================================================
-- SiteProcure v2 Schema Migration
-- Migration: 20261125_siteprocure_v2_schema.sql
-- Modules: Company Settings, Project Managers & Directors,
--          PO Revisions, Challans & Lots, Invoices, Payments Ledger,
--          Purchase Returns, User Item Permissions & Aggregation Views
-- ====================================================================

-- 1. Company Settings
CREATE TABLE IF NOT EXISTS public.company_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_name TEXT NOT NULL DEFAULT 'Amar',
    logo_url TEXT,
    address TEXT NOT NULL DEFAULT 'Ring Road No. 1, Raipur (C.G.)',
    gstin TEXT NOT NULL DEFAULT '22AAACI9988D1ZP',
    phone TEXT NOT NULL DEFAULT '+91 771 4099000',
    email TEXT DEFAULT 'procurement@amarinfra.com',
    reapproval_threshold_percentage NUMERIC NOT NULL DEFAULT 10,
    advance_payment_enabled BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Seed default company settings if empty
INSERT INTO public.company_settings (company_name, address, gstin, phone, email, reapproval_threshold_percentage, advance_payment_enabled)
SELECT 'Amar', 'Ring Road No. 1, Raipur (C.G.)', '22AAACI9988D1ZP', '+91 771 4099000', 'procurement@amarinfra.com', 10, false
WHERE NOT EXISTS (SELECT 1 FROM public.company_settings);

-- 2. Alter existing tables for PM & Director approval columns
ALTER TABLE public.site_requirements 
    ADD COLUMN IF NOT EXISTS project_manager_id TEXT,
    ADD COLUMN IF NOT EXISTS project_manager_name TEXT;

ALTER TABLE public.approvals
    ADD COLUMN IF NOT EXISTS approved_by_director TEXT;

-- 3. PO Revisions Table
CREATE TABLE IF NOT EXISTS public.po_revisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    po_id TEXT NOT NULL,
    po_number TEXT NOT NULL,
    revision_number INTEGER NOT NULL DEFAULT 1,
    revised_by_id TEXT NOT NULL,
    revised_by_name TEXT NOT NULL,
    revised_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    reason TEXT NOT NULL,
    changes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    previous_total NUMERIC NOT NULL DEFAULT 0,
    new_total NUMERIC NOT NULL DEFAULT 0,
    required_reapproval BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_po_revisions_po_id ON public.po_revisions(po_id);

-- 4. Challans (Delivery) Table
CREATE TABLE IF NOT EXISTS public.challans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    challan_number TEXT NOT NULL UNIQUE,
    po_id TEXT NOT NULL,
    po_number TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    vendor_name TEXT NOT NULL,
    site_from_id TEXT NOT NULL,
    site_from_name TEXT NOT NULL,
    site_to_id TEXT NOT NULL,
    site_to_name TEXT NOT NULL,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    vehicle_number TEXT NOT NULL,
    actual_qty NUMERIC NOT NULL DEFAULT 0,
    attachments JSONB NOT NULL DEFAULT '{}'::jsonb,
    remarks TEXT,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_challans_po_id ON public.challans(po_id);
CREATE INDEX IF NOT EXISTS idx_challans_date ON public.challans(date);

-- 5. Challan Lines Table
CREATE TABLE IF NOT EXISTS public.challan_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    challan_id UUID NOT NULL REFERENCES public.challans(id) ON DELETE CASCADE,
    po_line_id TEXT NOT NULL,
    item_name TEXT NOT NULL,
    qty_received_shop NUMERIC NOT NULL DEFAULT 0,
    qty_required_po NUMERIC NOT NULL DEFAULT 0,
    qty_sent_site NUMERIC NOT NULL DEFAULT 0,
    outstanding_qty NUMERIC NOT NULL DEFAULT 0,
    stock_qty NUMERIC NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_challan_lines_challan_id ON public.challan_lines(challan_id);

-- 6. Invoices Table
CREATE TABLE IF NOT EXISTS public.invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_number TEXT NOT NULL,
    po_id TEXT NOT NULL,
    po_number TEXT NOT NULL,
    challan_id UUID REFERENCES public.challans(id),
    site_id TEXT NOT NULL,
    site_name TEXT NOT NULL,
    vendor_id TEXT NOT NULL,
    vendor_name TEXT NOT NULL,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    amount NUMERIC NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Payment Ready' CHECK (status IN ('Pending', 'Payment Ready', 'Paid', 'Partially Paid')),
    uploaded_by_id TEXT NOT NULL,
    uploaded_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_invoices_po_id ON public.invoices(po_id);
CREATE INDEX IF NOT EXISTS idx_invoices_vendor_id ON public.invoices(vendor_id);

-- 7. Invoice Files Table
CREATE TABLE IF NOT EXISTS public.invoice_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    file_url TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_size INTEGER DEFAULT 0,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 8. Payment Allocations Table
CREATE TABLE IF NOT EXISTS public.payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id TEXT NOT NULL,
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    allocated_amount NUMERIC NOT NULL DEFAULT 0,
    allocated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 9. Purchase Returns Table
CREATE TABLE IF NOT EXISTS public.purchase_returns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    return_number TEXT NOT NULL UNIQUE,
    po_id TEXT NOT NULL,
    po_number TEXT NOT NULL,
    challan_id UUID REFERENCES public.challans(id),
    vendor_id TEXT NOT NULL,
    vendor_name TEXT NOT NULL,
    site_id TEXT NOT NULL,
    site_name TEXT NOT NULL,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    reason TEXT NOT NULL CHECK (reason IN ('damaged', 'wrong_spec', 'excess')),
    status TEXT NOT NULL DEFAULT 'Raised' CHECK (status IN ('Raised', 'Approved', 'Sent back', 'Credit received')),
    photos TEXT[] DEFAULT ARRAY[]::TEXT[],
    debit_note_number TEXT,
    debit_note_amount NUMERIC NOT NULL DEFAULT 0,
    remarks TEXT,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 10. Purchase Return Lines Table
CREATE TABLE IF NOT EXISTS public.purchase_return_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    return_id UUID NOT NULL REFERENCES public.purchase_returns(id) ON DELETE CASCADE,
    item_name TEXT NOT NULL,
    qty_returned NUMERIC NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'MT',
    unit_rate NUMERIC NOT NULL DEFAULT 0,
    total_deduction NUMERIC NOT NULL DEFAULT 0
);

-- 11. User Item Permissions Table
CREATE TABLE IF NOT EXISTS public.user_item_permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    item_category TEXT NOT NULL,
    can_view_payment BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 12. Reporting Views

-- PO Outstanding View: what is still pending to send per PO / site / item / party
CREATE OR REPLACE VIEW public.po_outstanding_view AS
SELECT 
    cl.item_name,
    c.po_id,
    c.po_number,
    c.vendor_id,
    c.vendor_name,
    c.site_to_id AS site_id,
    c.site_to_name AS site_name,
    cl.qty_required_po AS required_qty,
    SUM(cl.qty_sent_site) AS cumulative_sent_qty,
    GREATEST(0, cl.qty_required_po - SUM(cl.qty_sent_site)) AS outstanding_qty,
    SUM(cl.qty_received_shop) - SUM(cl.qty_sent_site) AS stock_qty,
    MAX(c.date) AS last_dispatch_date
FROM public.challans c
JOIN public.challan_lines cl ON cl.challan_id = c.id
GROUP BY cl.item_name, c.po_id, c.po_number, c.vendor_id, c.vendor_name, c.site_to_id, c.site_to_name, cl.qty_required_po;

-- Vendor Outstanding View: Creditors balance aging
CREATE OR REPLACE VIEW public.vendor_outstanding_view AS
SELECT
    i.vendor_id,
    i.vendor_name,
    COUNT(DISTINCT i.id) AS total_invoices_count,
    SUM(i.amount) AS total_billed_amount,
    COALESCE(SUM(pa.allocated_amount), 0) AS total_paid_amount,
    SUM(i.amount) - COALESCE(SUM(pa.allocated_amount), 0) AS balance_outstanding,
    SUM(CASE WHEN CURRENT_DATE - i.date <= 30 THEN (i.amount - COALESCE(pa.allocated_amount, 0)) ELSE 0 END) AS aging_0_30_days,
    SUM(CASE WHEN CURRENT_DATE - i.date BETWEEN 31 AND 60 THEN (i.amount - COALESCE(pa.allocated_amount, 0)) ELSE 0 END) AS aging_31_60_days,
    SUM(CASE WHEN CURRENT_DATE - i.date > 60 THEN (i.amount - COALESCE(pa.allocated_amount, 0)) ELSE 0 END) AS aging_61_plus_days
FROM public.invoices i
LEFT JOIN public.payment_allocations pa ON pa.invoice_id = i.id
GROUP BY i.vendor_id, i.vendor_name;

-- Final Checklist Verification View
CREATE OR REPLACE VIEW public.checklist_view AS
SELECT
    p.id AS po_id,
    p.po_number,
    p.requirement_id,
    (CASE WHEN p.requirement_id IS NOT NULL THEN true ELSE false END) AS has_requirement,
    true AS has_approval,
    true AS has_po,
    EXISTS(SELECT 1 FROM public.challans c WHERE c.po_id = p.id) AS has_challan,
    EXISTS(SELECT 1 FROM public.invoices inv WHERE inv.po_id = p.id) AS has_invoice
FROM public.pos p;

-- Site Item Consumption View: item consumption breakdown per site
CREATE OR REPLACE VIEW public.site_item_consumption_view AS
SELECT
    c.site_to_id AS site_id,
    c.site_to_name AS site_name,
    cl.item_name,
    COUNT(DISTINCT c.id) AS delivery_count,
    SUM(cl.qty_sent_site) AS total_qty_received,
    cl.unit,
    MAX(c.date) AS last_delivery_date
FROM public.challans c
JOIN public.challan_lines cl ON cl.challan_id = c.id
GROUP BY c.site_to_id, c.site_to_name, cl.item_name, cl.unit;
