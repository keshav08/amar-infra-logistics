# SiteProcure 🏗️

> **Production-Quality, Mobile-First Construction Site Procurement & Approval System with Executive Owner Dashboard**
>
> 📖 **Comprehensive Operational Architecture & Role Workflows**: See [OPERATIONAL_WORKFLOW.md](./OPERATIONAL_WORKFLOW.md) for the complete 7-stage procurement guide, Mermaid flowcharts, role-to-tab visibility matrices, and anti-double billing rules.

SiteProcure streamlines the end-to-end material supply chain for multi-site construction infrastructure projects: from field engineers raising material requisitions with camera compression and voice notes, to authorized purchasers issuing purchase orders (POs), site in-charges recording lot deliveries with Goods Receipt Notes (GRNs) and weighbridge kata slips, to 3-way match payment verification and live executive monitoring across all project sites.

---

## 🌟 Key Highlights & Architecture

- **Mobile-First & PWA Installable**: Large 44px+ touch targets, bottom thumb navigation, camera snap with automatic client-side JPEG compression and location/timestamp watermarking, voice note recording.
- **Offline Resilient**: Local IndexedDB / localStorage offline queue; operations automatically queue when cell connectivity drops on remote highway/hill cuts and sync seamlessly once reconnected.
- **Bilingual (English / हिन्दी)**: Instant one-click toggle with native typography support via `Noto Sans Devanagari`.
- **Industrial Safety Styling**: Modern deep slate/charcoal base (`#0f172a`, `#020617`), safety-amber accent (`#f59e0b`), dark and light mode, 60fps micro-animations (Framer Motion).
- **Sound & Haptics**: Synthesized acoustic chimes via Web Audio API for real-time approvals, swiping gestures, and success states (no external media dependencies).
- **Executive Owner Dashboard**: Live site switcher tiles (ODI, RJN, CG3, Kodwa, Narayanpur), count-up animated KPIs, interactive Recharts visualizations, consumption stock ledger, fleet diesel logging, and CSV/PDF export.

---

## 👥 Roles & Row-Level Security (RLS)

SiteProcure enforces role-based access control (RBAC) backed by PostgreSQL Row-Level Security policies:

| Role                               | Permissions & Workflows                                                                                                                               | Demo User                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| **Site Engineer / Incharge** | Raises material requirements, records site GRN lots, captures weighbridge kata slips & delivery photos. Bound to assigned site.                       | **Ramesh Mohanty** (`+91 98765 43210`)  |
| **Purchaser (Authorised)**   | Receives approved requests, creates and issues Purchase Orders (POs) with multi-item carts, manages vendor terms, disburses advance & final payments. | **Alok Khandelwal** (`+91 98261 44556`) |
| **Director / Owner**         | Full executive view across all sites. Approves requisitions and payments (with mobile swipe-to-approve), tracks consumption, budgets, and lead times. | **Amar Singhania** (`+91 98261 00001`)  |
| **Store / Accounts**         | Read access across site records, verifies 3-way matches (PO vs GRN vs Bill), logs bank UTRs and disbursements.                                        | **Pradeep Tiwari** (`+91 98261 77889`)  |

> 💡 **Demo Role Switcher**: A quick role selector is provided directly in the top Navbar so you can instantly switch between roles during evaluation without logging out.

---

## 🔄 End-to-End Workflow & Statuses

```
Site Engineer raises a requirement (photo or typed, own sites only)
   │  └──► Notifies the Purchase Head responsible for the material
   ▼
Purchase Head decides (Approved / Query / Rejected) - own materials only
   │  └──► Approval names the director who confirmed it
   │  └──► Notifies the Purchase Associates under that head
   ▼
Purchase Associate raises the PO (from the Requirements tab or the PO tab)
   ▼
Challans against the PO (several per PO; sent / in transit / received / outstanding matrix)
   │  └──► A challan cannot send more than is outstanding
   ▼
Site Engineer receives the challan at site (GRN tab)
   │  └──► Quantity tally per line, 3 mandatory photos, Mark received / Reject
   │  └──► Updates stock ledger, PO status per line, and raises payment tasks
   ▼
Purchase Head / Associate log the vendor invoices (after receipt)
   │  └──► 3-way match: PO vs delivered value vs bill
   ▼
Settlement (Partially Paid / Paid per invoice), Director approval, disbursal with UTR
   ▼
Settled (Immutable audit log entry recorded at each stage)
```

---

## 📱 Modules & Features Walkthrough

### 1. Site Material Requirement (Requisition)

- **Item Master Catalog**: Steel (TMT Rebars Fe 550D), Cement (OPC 53 / PPC), Gitti (Crushed Aggregate), Sand (River / M-Sand), Bitumen (Grade VG-30 Bulk), High Speed Diesel (HSD), Light Diesel Oil (LDO), Shuttering Plates, Plant Maintenance, Maintenance General, Miscellaneous, Services.
- **Dynamic Quantity Form**:
  - **Steel**: Dedicated TMT size breakdown grid (`10mm`, `12mm`, `16mm`, `20mm`) with live total ton calculation.
  - **Generic Materials**: Quantity + Unit (Bags, Brass, MT, Litres, Nos).
  - **Misc & Services**: Free-text description + quantity.
- **Multi-modal Input**:
  - **Typed**: Manual number entry.
  - **Photo Capture**: Automatic client-side image compression with location/timestamp watermark band.
  - **Voice Note**: Audio note recording with live seconds indicator and transcribed note preview.
- **Priority**: Normal / Urgent. Required-by date picker. Auto-filled requested-by metadata.
- **Success Micro-animation**: Smooth checkmark draw and confetti burst.

### 2. Real-Time Approval Pop-up (Director & Purchaser)

- Spring slide-in modal with ambient glow when any new request or payment arrives.
- Shows Site, Item, Quantity / Steel Grid, Requester, SLA time indicator, and attached evidence photo with tap-to-zoom.
- **Actions**: Approve, Reject, Query / Send back with comments.
- **Mobile Swipe**: Swipe right to approve, swipe left to reject, accompanied by harmonic acoustic chimes.
- Auto-dismisses when a PO is issued or actioned.

### 3. Advance Payment (Optional Pre-PO Step)

- Linkable to approved requisitions before or alongside PO generation.
- Capture Advance Amount, Payment Mode (NEFT/RTGS, UPI, Cheque, Cash), Bank UTR, and transfer proof receipt.
- Automatically credited and deducted from the PO balance and final payment verification.

### 4. Purchase Order (PO) Management

- Auto PO numbering (`PO-2026-0042`) and auto-filled site destination and site incharge contact details.
- Vendor master selector with inline **+ Add New Vendor** modal (GSTIN, contact, bank account, IFSC, and past rate history).
- Multi-item cart with base rate, GST% (0%, 5%, 12%, 18%, 28%), freight charges, and calculated totals.
- **PDF Generation**: Generates clean, industrial-format PDF purchase orders on demand via `jspdf`.
- **WhatsApp Share**: One-click sharing via formatted WhatsApp message link.

### 5. Goods Receipt Note (GRN) & Lot Tracking

- Cross-reference picker linking directly to open POs. Auto-fills ordered quantity and previous lots received.
- **Vehicle Number Validation**: Strict regex verification for Indian registration plates (e.g. `CG-04-AB-1234`, `OD-15-B-9988`).
- **Lot Tracking**: Multi-lot delivery support. Displays ordered vs received so far vs balance remaining, and automatically flags `Exact`, `Short Delivery`, or `Excess Material`.
- **Weighbridge / Kata Calculation**: Gross MT - Tare MT = Net MT.
- **6 Attachment Slots** with live timestamp capture:
  1. GRN Site Slip
  2. Vendor Challan / Bill
  3. Vehicle Front (with number plate)
  4. Vehicle Back (loaded tipper/trailer)
  5. Kata / Weighbridge Parchi
  6. Site Receipt Register Page

### 6. Payments & 3-Way Match Verification

- Automatically generates a "Payment Due" task for the Purchaser upon GRN entry.
- **Visual 3-Way Match**:
  - 1. Purchase Order Value (PO)
  - 2. Delivered Value (based on verified GRN quantity)
  - 3. Vendor Invoice / Bill Amount
- Discrepancy warnings flagged if variance exceeds tolerance.
- Multi-stage payment flow:
  1. Request Director Approval
  2. Director Authorisation
  3. Purchaser / Accounts payment recording (Mode, UTR number, bank transfer slip upload, partial payment checkbox)
  4. Payment marked Paid & Closed with budget update.

### 7. Executive Owner Dashboard

- **Site Switcher Bar**: Site tiles (`All Sites`, `ODI`, `RJN`, `CG3`, `Kodwa`, `Narayanpur`, `+ Add Site`) with live requirement and payment count badges.
- **Animated KPIs**: Pending Approvals, Active POs in Transit, Material Value Received, Payables Due, Today's Fleet Diesel Consumption.
- **Inline Approvals Widget**: Allows the Director to make one-click decisions directly from the executive summary without navigating away.
- **Interactive Recharts**:
  - Spend Allocation by Site (BarChart with Actual Spend vs Allocated Budget)
  - Spend Distribution by Item Category (Donut Chart)
  - Material Price Trend History (LineChart tracking Steel ₹/MT and Cement ₹/Bag over 6 months)
  - Payables Ageing Buckets (0-15d, 16-30d, 31-60d, 60d+ overdue)
  - Procurement Milestone Velocity (Cycle time in days from Request -> PO -> GRN -> Paid)
- **Consumption & Stock Module**:
  - Stock Ledger: `Opening + Received - Issued = Closing Stock` with low stock warnings.
  - Equipment Diesel Tracker: Hours run/KM, Litres filled, Operator name, fuel efficiency (L/hr or km/L) for Excavators, Tippers, Batching Plants, DG Sets, and Rollers.
  - Budget vs Actual spend realization progress bars.
- **Export Capabilities**: One-click export to CSV / Excel and executive PDF summary.

### 8. Immutable Audit Trail

- Complete tamper-proof timeline drawer recording `Who`, `When`, `From Status`, `To Status`, and `Comments` for every entity (Requirements, POs, GRNs, Payments, Sites).

---

## 🗄️ Database Schema & Supabase Setup

The database schema, RLS policies, and seed data are located in the `/supabase` folder:

1. **`supabase/schema.sql`**: Full PostgreSQL schema for `sites`, `items_master`, `vendors_master`, `user_profiles`, `site_requirements`, `purchase_orders`, `goods_receipt_notes`, `advance_payments`, `payments`, `audit_logs`, `stock_ledger`, and `diesel_consumption`.
2. **`supabase/rls.sql`**: Security definer functions and Row Level Security policies enforcing permissions for `site_engineer`, `purchaser`, `director`, and `store_accounts`.
3. **`supabase/seed.sql`**: Realistic seed dataset pre-populating the 5 active sites, item masters, vendors with past rates, sample requirements across all statuses, POs, GRNs, and payments.

### Running with Supabase

Create a Supabase project and execute the SQL files in order:

```bash
# In the Supabase SQL Editor:
1. Run supabase/schema.sql
2. Run supabase/rls.sql
3. Run supabase/seed.sql
```

Then add your project keys to `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

**Demo sign-in (optional):** the Sign-In screen opens blank. For local demos, add `NEXT_PUBLIC_SHOW_DEMO_LOGIN=true` to `.env.local` to prefill the director account and show the "Quick Fill Approved Account" list (PIN `1234`). Leave it unset in any shared or production deployment so demo credentials are never advertised. Signing in never changes a person's saved sites or materials; those are set at registration or by the Director.

> **Zero Setup Blocker**: If Supabase environment variables are omitted, SiteProcure transparently operates using a rich in-browser local storage database pre-populated with identical seed data, allowing immediate live evaluation out of the box!

---

## 🚀 Running Locally

```bash
# 1. Install dependencies
pnpm install

# 2. Build production assets
pnpm build

# 3. Start production server
pnpm start -p 3005
```

Open `http://localhost:3005` in your browser.

---

## ☁️ Deployment Guide (Vercel)

1. Push this repository to GitHub or GitLab.
2. Log into [Vercel](https://vercel.com) and click **Add New Project**.
3. Import this repository.
4. Set Environment Variables (optional, for live Supabase connection):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
5. Click **Deploy**. Vercel will build and deploy the Next.js App Router application automatically.

---

© 2026 SiteProcure Construction Management Systems. Industrial Quality.
