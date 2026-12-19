# Amar Infra SiteProcure — End-to-End Operational Workflow Guide

Comprehensive guide to the business operations, user roles, approval gates, financial checks, and inventory lifecycles powering **SiteProcure** for **Amar Infrastructure & Logistics**.

---

## 1. Executive Summary & Company Context

**Amar Infrastructure & Logistics** manages heavy civil engineering, highway infrastructure, and logistics projects across multiple remote sites in Central and Eastern India (including Odisha Mega Highway Package 4, Raipur Ring Road, Rajnandgaon Bypass, Kodwa Quarry, and Narayanpur Slag Base). 

The procurement system bridges remote field execution with head-office commercial purchasing, banking accounts, and executive command to eliminate:
- **Billing Discrepancies**: Vendor invoices claiming more than was weighed at the site weighbridge (*Kata*).
- **Double Payments**: Failing to deduct trailer booking mobilization advances from final bills.
- **Delivery Delays**: Critical site halts from diesel stockouts or delayed steel rebar shipments.
- **Unauthorized Orders**: Purchasing without competitive rates or Director approval.

---

## 2. Core User Roles & Operational Responsibilities

```mermaid
flowchart TD
    subgraph SITES["Remote Construction Sites"]
        SE["Site Engineer / Incharge<br/>(Ramesh Mohanty)"]
    end

    subgraph HO["Head Office / Procurement Desk"]
        DIR["Director / Owner<br/>(Amar Agarwal)"]
        PUR["Authorised Purchaser<br/>(Alok Khandelwal)"]
        ACC["Store & Accounts<br/>(Pooja Sharma)"]
    end

    SE -- "1. Requisition" --> DIR
    DIR -- "2. Approves" --> PUR
    PUR -- "3. Records Advance (if req.)" --> ACC
    PUR -- "4. Issues Official PO" --> SE
    PUR -- "4. Sends PO to Vendor" --> VENDOR["Vendor / Mill<br/>(JSPL / UltraTech / IOCL)"]
    VENDOR -- "Delivers Material" --> SE
    SE -- "5. Kata Slip & GRN" --> ACC
    ACC -- "6. 3-Way Match & Disbursal" --> DIR
    DIR -- "Authorises Payment" --> ACC
    SE -- "7. Diesel & Stock Log" --> ACC
```

### Role Breakdown

| Role | Operational Scope | Visible Navigation Tabs |
|:---|:---|:---|
| **Director / Owner**<br/>*(Amar Agarwal)* | **Executive Command & Financial Authority**<br/>Monitors multi-site health, signs off on high-value requisitions and final invoice payouts, reviews AI procurement anomaly insights (rate arbitrage, diesel spikes), and configures sites, vendors, and SLAs. | **Dashboard** &rarr; **Requirements** &rarr; **POs** &rarr; **GRN** &rarr; **Payments** &rarr; **Consumption** *(All 6 Tabs)* |
| **Site Incharge / Field Engineer**<br/>*(Ramesh Mohanty)* | **Field Execution & Gate Inspection**<br/>Raises material requisitions directly from highway sites (typed, voice notes, photo slips), inspects incoming delivery trucks at the weighbridge (*Kata*), captures mandatory 6-proof delivery photos, and records daily heavy machinery diesel logs. | **Requirements** &rarr; **GRN** &rarr; **Consumption** *(3 Tabs)* |
| **Authorised Purchaser**<br/>*(Alok Khandelwal)* | **Commercial Procurement & Vendor Negotiation**<br/>Reviews approved site requisitions, compares historical mill rates, issues mobilization advance payments, generates multi-item Purchase Orders with legal terms, and monitors trailer dispatches. | **Requirements** &rarr; **POs** &rarr; **GRN** &rarr; **Payments** *(4 Tabs)* |
| **Store & Accounts**<br/>*(Pooja Sharma)* | **Audit, 3-Way Match & Banking Disbursals**<br/>Reconciles Purchase Orders against site GRN Kata slips and vendor tax invoices, ensures advances are deducted, records bank UTR numbers with payment slips, and audits inventory ledgers. | **POs** &rarr; **GRN** &rarr; **Payments** &rarr; **Consumption** *(4 Tabs)* |

---

## 3. End-to-End Operational Lifecycle

### Step 1: Material Requisition (Field Site to Cloud)
- **Actor**: Site Engineer (Field Incharge).
- **Trigger**: Construction milestone requirement (e.g. 68 MT TMT 550D Steel for culvert piers, or 12,000 Litres HSD for Volvo excavators).
- **Multi-Modal Data Capture**:
  - **Typed Input**: Structured item category breakdowns (e.g. Steel rebar grid across 10mm, 12mm, 16mm, 20mm).
  - **Site Slip Photo**: Snaps physical handwritten indent book. Image is automatically compressed and watermarked on the device with GPS site location and UTC timestamp.
  - **Voice Notes**: Tap-to-record voice note in Hindi or English with live speech-to-text transcript.
- **Priority**: Marked as `Normal` or `Urgent` with a target "Required By" date.
- **Status Outcome**: Initial state set to `Submitted` (Pending Director Approval).

### Step 2: Purchase Head Approval (confirmed with a Director)
- **Actor**: the **Purchase Head** responsible for the requested material.
- **Trigger**: a requirement is submitted. Only the Purchase Head who owns that material is notified, and sees it in the Requirements tab (the tab badge counts requirements awaiting their decision).
- **Scope**: a Purchase Head sees and can act on requirements for their own materials only. The rule is enforced when the decision is saved, not only in the screen.
- **Decision**:
  - **Approved**: the Purchase Head must **name the director who confirmed** the approval. The director is recorded on the requirement (it is a record, not a second approval step). The Purchase Associates working under that head are notified, and the requesting Site Engineer is told it was approved.
  - **Query / Send Back**: returns to the Site Engineer with instructions.
  - **Rejected**: closes the request with documented reasons.
- **Director**: may approve or reject any requirement directly, without naming another director.

### Step 3: Mobilization Advance Disbursal (Optional / Prerequisite)
- **Actor**: Authorised Purchaser or Store/Accounts.
- **Trigger**: Certain materials or vendors require upfront payment before loading or dispatching (e.g. JSPL requires 20% advance booking before releasing 40-ton trailers; IOCL requires advance payment for HSD tankers).
- **Action**:
  - Can be recorded directly from the **Advance Payments Registry** for *any* material requirement, or from the requirement card.
  - Captures: Vendor, Advance Amount (₹), Payment Mode (`NEFT/RTGS`), Bank UTR number, and transfer slip upload.
  - **Status**: Recorded as `Paid` and linked to the requirement ID (`REQ-...`).
  - **Escrow Indicator**: Displays as `Awaiting PO Issuance` until the official PO is generated.

### Step 4: Purchase Order (PO) Creation & Auto-Adjustment
- **Actor**: Authorised Purchaser.
- **Trigger**: Requirement status is `Approved` (or selected from active requisitions).
- **Core Policy**: **Every Purchase Order must always be issued against a site material requirement.** The system strictly prohibits unlinked or orphan POs.
- **Action**:
  - The form provides a mandatory **Target Material Requirement** selector at the top that auto-populates the project site, site incharge, item specifications, and previous advance payments.
  - Purchaser selects the approved vendor (JSPL, UltraTech, IOCL, Bharat Bitumen, etc.), reviewing recent supplier rates.
  - Prepares multi-item purchase cart: specifications, quantities, unit rates, GST (18% for steel/cement, 0% for diesel), and freight allowances.
  - **Automatic Advance Adjustment**: The PO creation engine looks up any advance previously paid for this requirement (`REQ-...`). It automatically displays:
    $$\text{Balance Payable} = \text{Grand Total (Base + Tax + Freight)} - \text{Advance Paid}$$
  - **Outputs**:
    - Official PO Number generated (e.g. `PO-2026-0042`) permanently stamped with `Against: REQ-...`.
    - Standard legal terms and delivery deadline embedded.
    - Exportable high-resolution PO PDF and one-click WhatsApp vendor dispatch link.

### Step 5: Challan Dispatch and Receipt at Site (GRN)
- **Dispatch** - Purchase Associate, *Challan tab*:
  - The Challan tab lists issued POs. Each PO shows its **delivery matrix** per line: ordered, sent, in transit, received and outstanding to send. One PO is fulfilled by several challans.
  - A challan cannot send more than is outstanding on its PO (the Director may override). Dispatching changes nothing at site yet: no stock, no PO status change.
  - The Site Engineers of the destination site are alerted.
- **Receipt** - Site Engineer, *GRN tab*, "Challans awaiting receipt at site":
  - The Site Engineer assigned to the destination site, a Purchase Head (for now, except at Transport Dept) or the Director can receive a challan.
  - For each line the engineer checks the sent quantity and enters the quantity actually received. A difference is flagged as short or excess.
  - **Three photos are mandatory**: GRN site slip, vendor bill / challan, and vehicle front with the number plate. Three more are optional (vehicle back, weighbridge slip, receipt register). Photos can be taken or uploaded from the gallery.
  - **Mark as received** creates one GRN per line, adds the quantity to the site stock ledger, updates the PO status line by line (Partially Received until every line has arrived in full) and raises the payment tasks. A quantity difference marks the challan *Received - Discrepancy*.
  - **Reject challan**: the engineer can refuse a delivery with a reason (wrong material, damaged lot). Nothing is received and the quantity becomes outstanding again.
  - The Purchase Head and Purchase Associate are notified of every receipt or rejection.

### Step 6: Invoices, 3-Way Match and Settlement
- **Actors**: Purchase Head and Purchase Associate (invoices), Store & Accounts and Director (payments).
- **Invoices are logged after goods are received**: only POs with a received GRN can be invoiced. An invoice can be tied to a specific received challan.
- **The 3-Way Match**: PO <-> delivered value (GRN) <-> vendor bill. A payment task is *not matched* until its invoice is logged; then the variance is computed against a 2% tolerance and flagged above it.
- **Settlement**: each invoice shows what has been settled (cash, TDS, retention and advance adjusted) and its balance, and moves from *Payment Ready* to *Partially Paid* to *Paid* as payments are made. The invoice screen also shows, per PO, what is invoiced, settled, owed and still to invoice.
- **Payment**: the Director approves, Accounts disburses (RTGS/NEFT/UPI), enters the UTR and attaches the bank slip.

### Lifecycle stages
A requirement and its PO show one stage that follows the work: *Awaiting Purchase Head*, *Query Raised*, *Rejected*, *Approved - PO Pending*, *PO Awaiting Approval*, *PO Issued*, *In Transit*, *Partially Received*, *Received*, *Invoiced*, *Settled*, *Cancelled*.

### Step 7: Consumption & Equipment Fuel Ledger
- **Actor**: Site Engineer & Store Manager.
- **Action**:
  - Tracks diesel issues to heavy equipment (e.g., CAT 320D Excavator #04, Vögele Asphalt Paver #01, Tata Tipper Fleet).
  - Logs machine hour-meter reading, fuel dip level, and specific road chainage/structure where material was consumed.
  - Compares physical inventory against project BOM budgets to prevent site pilferage.

---

## 4. Tab Visibility & Master Sequence Standard

The system enforces a **Master Lifecycle Sequence** across all roles to ensure universal muscle memory:

$$\text{1. Dashboard} \longrightarrow \text{2. Requirements} \longrightarrow \text{3. POs} \longrightarrow \text{4. GRN} \longrightarrow \text{5. Payments} \longrightarrow \text{6. Consumption}$$

### Role Visibility Matrix

```
Director:      [Dashboard] -> [Requirements] -> [POs] -> [GRN] -> [Payments] -> [Consumption]
Purchaser:                    [Requirements] -> [POs] -> [GRN] -> [Payments]
Store/Accounts:                                 [POs] -> [GRN] -> [Payments] -> [Consumption]
Site Engineer:                [Requirements] ----------> [GRN] -------------> [Consumption]
```

- Whenever any persona views their tabs, the tabs **always** appear in that chronological sequence.
- Site engineers never see commercial PO margins or banking screens.
- Purchasers and Accounts focus strictly on procurement, matching, and disbursal stages.

---

## 5. Expandable Construction Sites & Admin Approval Lifecycle

Amar Infrastructure & Logistics projects expand dynamically as new highway corridors, bypass packages, quarry sites, and bridge projects are awarded across states (Chhattisgarh, Odisha, Jharkhand, Madhya Pradesh, and Maharashtra).

```mermaid
flowchart LR
    A["Site Proposal<br/>(Engineer / Purchaser / Admin)"] --> B{"Submitted By Admin?"}
    B -- Yes (Auto-Approve checked) --> D["Active & Operational"]
    B -- No / Queued --> C["Pending Admin Approval<br/>(approval_status: 'Pending')"]
    C --> E["Director / Admin Review<br/>(Budget, Location, Incharge)"]
    E -- "Approve & Activate" --> D
    E -- "Decline" --> F["Rejected Proposal<br/>(Audit Reason Logged)"]
    D --> G["Available in SiteSwitcherBar,<br/>Requirements & Purchase Orders"]
```

### Architectural & Security Guarantees
1. **Unapproved Sites are Strictly Quarantined**:
   - `dbStore.getSites(onlyApproved = true)` enforces that pending sites are hidden from requisition forms, PO creation forms, and operational selectors.
   - Field engineers cannot mistakenly order materials to an unapproved site.
2. **Prominent Executive Alerts**:
   - The Director's dashboard surfaces pending site proposals directly in the **Site Switcher Bar** with an alert badge (`1 Site Pending - APPROVAL`) and within the **Pending Approvals Widget** (`New Construction Site Proposal - Admin Sign-off Required`).
3. **One-Click Decisioning & Audit Trail**:
   - The Admin can review site code (e.g. `BIL`), allocated budget (e.g. `₹16.00 Cr`), state/location, and assigned incharge.
   - Upon clicking **Approve & Activate Site**, the system records an immutable audit log (`SITE_APPROVED`), sets `approval_status: 'Approved'`, activates the site immediately across all dropdowns, and triggers celebratory confirmation chimes.

### Field Guidance: Non-Blocking New Site Creation with Simultaneous Material Requisition

If a Site Incharge arrives at an unlisted road package, bridge pier, or quarry, **they are never blocked from creating their material requirement**:

1. **Inline Non-Blocking Site Builder**:
   - Inside the [RequirementForm](file:///Users/keshavmaheshwari/Documents/WebDev/amar-infra-logistics/src/components/requirement/RequirementForm.tsx), click **`+ Add Unlisted Site & Create`** (or select `➕ + Add New Construction Site (Unlisted)...` from the dropdown).
   - Enter the **Project Name** (e.g. *Bastar Highway Package 4*), **Site Code** (e.g. *BHP*), **State**, and **Highway Chainage/Location**.
   - Right below in the same form, select the material (Steel, Cement, Diesel, etc.), quantities, input mode (Typed, Photo, or Voice), and required-by date.
2. **Instant Submission (Zero Downtime)**:
   - When the user clicks **Submit Requirement**, the system:
     1. Automatically registers the new site in `approval_status: 'Pending'`.
     2. Immediately records the material requisition linked to this new site.
     3. Broadcasts real-time priority alerts to **Owner/Director Amar Agarwal**:
        - `SITE APPROVAL: New Construction Site Added: [Site Name] ([Site Code])`
        - `NEW REQUIREMENT: [Category] at [Site Name]`
     4. Displays a celebratory confirmation: *"Requirement & New Site Registered! Requirement created against new site without blocking."*
3. **Owner / Admin Approval Workflow**:
   - The Owner / Admin receives the notification in their Notification Center bell.
   - On the Owner Dashboard, the `SiteSwitcherBar` shows `1 Site Pending (APPROVAL)` and the `PendingApprovalsWidget` displays the pending site with 1-click **Approve & Activate Site** button.
   - Upon Director approval, the site is activated across all master registries, enabling commercial PO issuance and payment workflows.

---

## 6. Security, Auditing & Offline Protection

1. **Immutable Audit Trails**: Every state change (Requirement created &rarr; Approved &rarr; Advance Disbursed &rarr; PO Issued &rarr; GRN Recorded &rarr; Invoice Paid &rarr; Site Approved) is permanently logged with timestamp, user ID, user role, and reason comments.
2. **Offline-First Highway Resilience**: Remote road locations frequently lose connectivity. If the site engineer is offline, submissions are encrypted and queued in local IndexedDB/localStorage, automatically synchronizing with the central database the moment 4G or Wi-Fi reconnects.
3. **Data Loss & Anti-Double Billing Prevention**: Advance payments cannot be created without valid requirement links; PO balances cannot ignore paid advances; and 3-way match variances require explicit executive sign-offs before accounts can mark them paid.

---

## 7. Multi-Category & Multi-Item Material Requisition Packages

In heavy infrastructure execution, construction milestones rarely require a single isolated material. A single bridge pier, box culvert, or pavement stretch requires an integrated package of structural materials, aggregates, binders, and machine fuels.

```mermaid
flowchart TD
    subgraph REQ["Single Requisition Package (e.g. REQ-2026-0045)"]
        L1["Item 1: Steel TMT Fe 550D (35 MT with 10/12/16/20mm breakdown)"]
        L2["Item 2: Cement OPC 53 Grade (300 Bags)"]
        L3["Item 3: Gitti / Crushed Basalt Aggregate 20mm (120 MT)"]
        L4["Item 4: Washed River Sand Zone II (60 MT)"]
        L5["Item 5: High Speed Diesel Fuel (3,500 Litres)"]
    end

    REQ --> DIR["Director / Owner 1-Click Approval<br/>(Reviews full itemized package)"]
    DIR --> PO["PO Generation Engine<br/>(Auto-maps all 5 items to vendor PO line items)"]
    PO --> GRN["Site Weighbridge GRN<br/>(Kata verification per material lot)"]
```

### Key Capabilities

1. **Unlimited Line Items Across Multiple Categories**:
   - Site engineers can add any number of items across **Steel**, **Cement**, **Aggregates (Gitti)**, **River Sand**, **Bitumen**, **Diesel / Fuels**, **LDO / Oils**, **Shuttering Plates**, **Admixtures**, and **Machine Spares** within a single requirement.
   - Each line item maintains independent quantities, units (Tons, Bags, MT, Litres, Brass, Nos), specifications, and notes.

2. **Steel TMT Rebar Diameter Breakdown**:
   - When **Steel** is selected, the item card displays the dynamic 4-diameter breakdown grid (`10mm`, `12mm`, `16mm`, `20mm`).
   - Automatically computes total metric tons and validates structural consistency.

3. **1-Click Field Package Templates**:
   - **⚡ Culvert Pour Package (4 Materials)**: Instant load of Rebar (35 MT) + UltraTech OPC 53 Cement (300 Bags) + Granite Aggregate (120 MT) + River Sand (60 MT).
   - **⚡ Concrete Deck Package (3 Materials)**: Instant load of OPC 53 Cement (600 Bags) + Graded Aggregate (180 MT) + Superplasticizer Admixture (250 Litres).
   - **⚡ Site Fuel & Spares (3 Materials)**: Instant load of High Speed Diesel (3,500 L) + Hydraulic Fluid (210 L) + Heavy Machine Filter Kits (2 Lots).

4. **1-Click Quick Add Chips**:
   - Bottom bar chips (`+ Cement`, `+ Gitti`, `+ Sand`, `+ Diesel`, `+ Steel TMT`, `+ Spares/Misc`) allow adding new materials with a single tap.

5. **Downstream Integration**:
   - **Director Approval**: Displays item count badges and full scrollable breakdown inside the executive approval popup and pending approvals widget.
   - **Purchase Orders**: The PO creation engine detects multi-item packages and automatically converts every line item into individual PO line items with specific category pricing, taxes, and freight allowances.
   - **Weighbridge GRN**: Allows gate clerks to log multi-truck or multi-lot arrivals against the package.

