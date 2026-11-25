-- =========================================================
-- SiteProcure: Seed Data for Construction Operations
-- Sites: ODI, RJN, CG3, Kodwa, Narayanpur
-- =========================================================

-- 1. Insert Sites
INSERT INTO sites (id, code, name, state, address, incharge_name, incharge_phone, allocated_budget, spent_amount, active)
VALUES
  ('a1111111-1111-1111-1111-111111111111', 'ODI', 'Odisha Mega Highway (Package 4)', 'Odisha', 'NH-53 Chainage 142 to 198 km, Sambalpur, Odisha', 'Ramesh Mohanty', '+91 98765 43210', 250000000.00, 142500000.00, true),
  ('a2222222-2222-2222-2222-222222222222', 'RJN', 'Rajnandgaon Bypass & ROB', 'Chhattisgarh', 'NH-49 Bypass, Sector 3, Rajnandgaon, CG', 'Vikram Singh Verma', '+91 98261 11223', 180000000.00, 94200000.00, true),
  ('a3333333-3333-3333-3333-333333333333', 'CG3', 'Chhattisgarh Phase 3 Bridge & Flyover', 'Chhattisgarh', 'Ring Road 1 Interchange, Raipur, CG', 'Sunil Deshmukh', '+91 94252 88776', 320000000.00, 218000000.00, true),
  ('a4444444-4444-4444-4444-444444444444', 'Kodwa', 'Kodwa Solar Infrastructure Corridor', 'Chhattisgarh', 'Kodwa Industrial Grid Road, Bemetara, CG', 'Amit Sharma', '+91 97555 43219', 120000000.00, 48300000.00, true),
  ('a5555555-5555-5555-5555-555555555555', 'Narayanpur', 'Narayanpur Hill Road Project', 'Chhattisgarh', 'Bastar Division Hill Access Link, Narayanpur, CG', 'Dinesh Sahu', '+91 91112 34567', 150000000.00, 71500000.00, true)
ON CONFLICT (code) DO NOTHING;

-- 2. Insert Items Master
INSERT INTO items_master (id, category, name, default_unit, description, typical_rate, is_active)
VALUES
  ('b1111111-1111-1111-1111-111111111111', 'Steel', 'TMT Rebars Fe 550D (10/12/16/20mm)', 'MT', 'High strength thermo-mechanically treated bar grid', 58500.00, true),
  ('b2222222-2222-2222-2222-222222222222', 'Cement', 'OPC 53 Grade / PPC UltraTech', 'Bags', 'High early strength portland cement in 50kg bags', 385.00, true),
  ('b3333333-3333-3333-3333-333333333333', 'Gitti', 'Crushed Aggregate 20mm & 10mm', 'Brass', 'Machine crushed basalt stone aggregate for concrete', 3200.00, true),
  ('b4444444-4444-4444-4444-444444444444', 'Sand', 'River Sand / Coarse M-Sand', 'Brass', 'Washed grading sand for concrete and plaster work', 4500.00, true),
  ('b5555555-5555-5555-5555-555555555555', 'Bitumen', 'Bitumen Grade VG-30 Bulk', 'MT', 'Viscosity grade paving bitumen for DBM/BC layers', 48500.00, true),
  ('b6666666-6666-6666-6666-666666666666', 'Diesel', 'High Speed Diesel (HSD)', 'Litres', 'Fuel for site generators, batching plants, and heavy fleet', 92.50, true),
  ('b7777777-7777-7777-7777-777777777777', 'LDO', 'Light Diesel Oil (LDO) Fuel', 'Litres', 'Furnace and hot mix plant heating fuel oil', 78.00, true),
  ('b8888888-8888-8888-8888-888888888888', 'Shuttering Plate', 'MS Shuttering Plates (900x600mm)', 'Nos', 'Mild steel formwork plates with angle frame', 650.00, true),
  ('b9999999-9999-9999-9999-999999999999', 'Plant Maintenance', 'Batching Plant Spares & Liner Plates', 'Set', 'Wear resistant liner plates, mixer arms and sensor spares', 45000.00, true),
  ('baaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Maintenance General', 'Hydraulic Oil, Greases, Filters', 'Lot', 'Fleet servicing lubricants and oil filter sets', 18500.00, true),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Miscellaneous', 'Site Hardware, Binding Wire, Safety PPE', 'Lot', 'Site consumables, safety helmets, boots and binding wire', 12000.00, true),
  ('bccccccc-cccc-cccc-cccc-cccccccccccc', 'Services', 'Crane Rental / JCB Hiring / Lab Testing', 'Hours/Days', 'Heavy lifting cranes, earthmoving machinery hiring and cube testing', 25000.00, true)
ON CONFLICT DO NOTHING;

-- 3. Insert Vendors Master
INSERT INTO vendors_master (id, name, gstin, contact_person, phone, email, address, bank_name, account_number, ifsc, last_rates)
VALUES
  ('c1111111-1111-1111-1111-111111111111', 'Jindal Steel & Power Ltd (JSPL)', '22AAACJ1234D1Z8', 'Pravin Agrawal', '+91 98271 22334', 'sales.jspl@jindalsteel.com', 'Plot 14, Industrial Estate, Mandir Hasaud, Raipur, CG', 'HDFC Bank', '50200012345678', 'HDFC0000123', 
   '[{"item_name": "TMT Rebars Fe 550D", "rate": 57800, "unit": "MT", "date": "2026-11-15"}]'::jsonb),
  ('c2222222-2222-2222-2222-222222222222', 'UltraTech Cement Bulk Depot', '22AABCU8899K1ZQ', 'Sanjay Chawla', '+91 99264 45566', 'raipur.depot@adityabirla.com', 'Rawabhata Transport Nagar, Raipur, CG', 'State Bank of India', '38920112445', 'SBIN0004567',
   '[{"item_name": "OPC 53 Grade Cement", "rate": 375, "unit": "Bags", "date": "2026-11-18"}]'::jsonb),
  ('c3333333-3333-3333-3333-333333333333', 'Maa Chandi Stone Crushers & Minerals', '22AALFM4455G1ZX', 'Kailash Soni', '+91 94255 12987', 'chandi.crushers@gmail.com', 'Kachna Quarry Road, Raipur, CG', 'ICICI Bank', '019805001234', 'ICIC0000198',
   '[{"item_name": "Crushed Aggregate 20mm", "rate": 3150, "unit": "Brass", "date": "2026-11-10"}]'::jsonb),
  ('c4444444-4444-4444-4444-444444444444', 'Indian Oil Corporation Depot (IOCL)', '22AAACI1681G1ZL', 'Sunil Kashyap', '+91 94250 87654', 'cdo.raipur@indianoil.in', 'IOCL POL Depot, Mandir Hasaud, Raipur, CG', 'State Bank of India', '10982345129', 'SBIN0000461',
   '[{"item_name": "High Speed Diesel (HSD)", "rate": 92.10, "unit": "Litres", "date": "2026-11-20"}]'::jsonb),
  ('c5555555-5555-5555-5555-555555555555', 'Bharat Bitumen & Emulsions Corp', '22AACFB9012F1ZM', 'Naveen Dewangan', '+91 98930 11998', 'sales@bharatbitumen.in', 'Bhilai Industrial Growth Centre, Durg, CG', 'Axis Bank', '916020054321987', 'UTIB0000451',
   '[{"item_name": "Bitumen Grade VG-30 Bulk", "rate": 48200, "unit": "MT", "date": "2026-11-12"}]'::jsonb)
ON CONFLICT DO NOTHING;

-- 4. Demo User Profiles
INSERT INTO user_profiles (id, name, phone, role, site_id, avatar_url)
VALUES
  ('b1111111-1111-1111-1111-111111111111', 'Ramesh Mohanty (Site Eng.)', '+91 98765 43210', 'site_engineer', 'a1111111-1111-1111-1111-111111111111', 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80'),
  ('b2222222-2222-2222-2222-222222222222', 'Alok Khandelwal (Purchaser)', '+91 98261 44556', 'purchaser', NULL, 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120&auto=format&fit=crop&q=80'),
  ('b3333333-3333-3333-3333-333333333333', 'Amar Singhania (Director / Owner)', '+91 98261 00001', 'director', NULL, 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=120&auto=format&fit=crop&q=80'),
  ('b4444444-4444-4444-4444-444444444444', 'Pradeep Tiwari (Store / Accounts)', '+91 98261 77889', 'store_accounts', NULL, 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=120&auto=format&fit=crop&q=80')
ON CONFLICT (phone) DO NOTHING;

-- 5. Seed Requirements across statuses
INSERT INTO site_requirements (
  id, site_id, item_category, input_mode, steel_details, item_details, priority, required_by_date, 
  requested_by_id, requested_by_name, requested_by_phone, status, approval_comment, reviewed_by, reviewed_at, created_at
)
VALUES
  (
    'REQ-2026-001',
    'a1111111-1111-1111-1111-111111111111',
    'Steel',
    'typed',
    '{"tmt_10mm": 12.5, "tmt_12mm": 18.0, "tmt_16mm": 22.5, "tmt_20mm": 15.0, "total_ton": 68.0}'::jsonb,
    NULL,
    'urgent',
    '2026-11-26',
    'b1111111-1111-1111-1111-111111111111',
    'Ramesh Mohanty',
    '+91 98765 43210',
    'Approved',
    'Approved for pier casting milestone. Proceed with JSPL.',
    'Amar Singhania (Director)',
    NOW() - INTERVAL '4 hours',
    NOW() - INTERVAL '1 day'
  ),
  (
    'REQ-2026-002',
    'a3333333-3333-3333-3333-333333333333',
    'Cement',
    'typed',
    NULL,
    '{"item_name": "OPC 53 Grade UltraTech", "quantity": 1200, "unit": "Bags", "description": "Deck slab concreting batch 4"}'::jsonb,
    'urgent',
    '2026-11-25',
    'b1111111-1111-1111-1111-111111111111',
    'Sunil Deshmukh',
    '+91 94252 88776',
    'Submitted',
    NULL,
    NULL,
    NULL,
    NOW() - INTERVAL '2 hours'
  ),
  (
    'REQ-2026-003',
    'a2222222-2222-2222-2222-222222222222',
    'Diesel',
    'typed',
    NULL,
    '{"item_name": "High Speed Diesel (HSD)", "quantity": 12000, "unit": "Litres", "description": "3 days supply for WMM plant and excavators"}'::jsonb,
    'normal',
    '2026-11-27',
    'b1111111-1111-1111-1111-111111111111',
    'Vikram Singh Verma',
    '+91 98261 11223',
    'Approved',
    'Approved. Coordinate with IOCL tanker delivery.',
    'Amar Singhania (Director)',
    NOW() - INTERVAL '6 hours',
    NOW() - INTERVAL '18 hours'
  ),
  (
    'REQ-2026-004',
    'a4444444-4444-4444-4444-444444444444',
    'Plant Maintenance',
    'photo',
    NULL,
    '{"item_name": "Batching Plant Mixer Liner Plates & Arm Set", "quantity": 1, "unit": "Set", "description": "Liner plates worn out causing mix delay"}'::jsonb,
    'urgent',
    '2026-11-25',
    'b1111111-1111-1111-1111-111111111111',
    'Amit Sharma',
    '+91 97555 43219',
    'Query',
    'Please verify whether SCHWING STETTER or KYB CONMAT model.',
    'Amar Singhania (Director)',
    NOW() - INTERVAL '1 hour',
    NOW() - INTERVAL '5 hours'
  ),
  (
    'REQ-2026-005',
    'a5555555-5555-5555-5555-555555555555',
    'Gitti',
    'voice',
    NULL,
    '{"item_name": "Crushed Basalt 20mm Aggregate", "quantity": 150, "unit": "Brass", "description": "Required for culvert concrete next week"}'::jsonb,
    'normal',
    '2026-11-30',
    'b1111111-1111-1111-1111-111111111111',
    'Dinesh Sahu',
    '+91 91112 34567',
    'Rejected',
    'Current quarry stock at Narayanpur has 180 Brass balance. Verify stock ledger first.',
    'Amar Singhania (Director)',
    NOW() - INTERVAL '12 hours',
    NOW() - INTERVAL '2 days'
  )
ON CONFLICT (id) DO NOTHING;

