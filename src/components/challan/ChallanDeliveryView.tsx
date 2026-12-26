'use client';

import { defaultSiteNeeds, extraForStore, requirementOutstanding, sentToSiteBefore, tdChallanFigures } from '@/lib/td-challan';
import { HEAD_OFFICE_FROM, INHOUSE_STORE_NAME, HEAD_OFFICE_SITE_ID, headOfficeSiteIds, inHandOf, overIssueMessage, overIssued } from '@/lib/head-office-stock';
import { mayIssueFromStock, storeOfAccount } from '@/lib/transport-dept';
import { issuableStock, withStores, wrongStoreLine } from '@/lib/stock-rights';
import { StoreItemsSection, type StoreLine } from './StoreItemsSection';
import React, { useState } from 'react';
import { useDiscardGuard } from '@/lib/modal-stack';
import { PurchaseOrder, ChallanLine, Challan } from '@/types';
import { dbStore } from '@/lib/db-store';
import { sortAZ } from '@/lib/sort-az';
import {
  isSiteVisibleToUser,
  isPOVisibleToUser,
  isChallanVisibleToUser,
  isRequirementVisibleToUser,
} from '@/lib/access-scope';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { offlineSyncManager } from '@/lib/offline-sync';
import { isInHouseStoreCategory } from '@/lib/inhouse-store';
import { defaultChallanLines } from '@/lib/finance';
import {
  vehicleNumberProblem,
  formatVehicleNumber,
  formatDate,
  todayDateKey,
} from '@/lib/utils';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';
import {
  Truck,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileDown,
} from 'lucide-react';
import { MAX_PERSON_NAME } from '@/lib/utils';
import { nextChallanNumber } from '@/lib/challan-group';
import { downloadDeliveryChallanPDF } from '@/lib/pdf-generator';
import { MergedChallanForm } from './MergedChallanForm';
import { ExtraToStore } from './ExtraToStore';
import { SameAsPO, SameAsPOQty, fillSameAsPO, sameAsPOPairs } from './SameAsPO';
import confetti from 'canvas-confetti';
import { dateColumn, sortRows } from '@/lib/list-sort';
import { formatQty, roundQty, subtractQty, sumQty } from '@/lib/amounts';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { requirementSubject } from '@/lib/purchase-person';

/** The challans already recorded on the PO, newest first: the challan's date, then the moment it was entered. */
const CHALLAN_DATE_COLUMN = dateColumn<Challan>('date', 'Date', (c) => `${c.date || c.created_at} ${c.created_at ?? ''}`);

interface ChallanDeliveryViewProps {
  /** Opens on one challan for several POs (Sunny, 22 Dec), not on one PO. */
  startMerged?: boolean;
  preselectedPO?: PurchaseOrder | null;
  onSuccess?: () => void;
  onCancel?: () => void;
}

/** A challan's lines with nothing typed yet: the boxes start empty and the person enters what goes on the vehicle. */
const emptyQuantities = <T extends { qty_received_shop: number; qty_sent_site: number }>(lines: T[]): T[] =>
  lines.map((l) => ({ ...l, qty_received_shop: 0, qty_sent_site: 0 }));

/** The same PO's lines worked out again, with what was typed on each kept. */
export const keepTyped = <T extends { po_line_id: string; qty_received_shop: number; qty_sent_site: number }>(fresh: T[], held: readonly T[]): T[] =>
  fresh.map((l) => {
    const typed = held.find((h) => h.po_line_id === l.po_line_id);
    return typed ? { ...l, qty_received_shop: typed.qty_received_shop, qty_sent_site: typed.qty_sent_site } : l;
  });

export function ChallanDeliveryView({ preselectedPO, startMerged = false, onSuccess, onCancel }: ChallanDeliveryViewProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const allUsers = dbStore.getUsers();
  // Only T.D accounts the Director allowed, and the Director, send out of Head Office stock (T.D note, decision C)
  const canIssueFromStock = mayIssueFromStock(allUsers.find((u) => u.id === currentUser.id) ?? currentUser);
  // Its own store's stock only (Sunny, 23 Dec); the Director's comes from whichever store has it
  const ownStore = storeOfAccount(allUsers.find((u) => u.id === currentUser.id) ?? currentUser);
  const headOfficeInHand = (itemName: string) => inHandOf(dbStore.getHeadOfficeStock(), itemName, dbStore.stockAliases(), ownStore);
  const sites = dbStore.getSites().filter((s) => isSiteVisibleToUser(s.id, currentUser));
  const allPOs = dbStore
    .getPOs()
    .filter(
      (p) =>
        p.status !== 'Pending Approval' &&
        p.status !== 'Received' &&
        p.status !== 'Cancelled' &&
        p.challan_required !== false &&
        !dbStore.isDirectBill(p) &&
        isPOVisibleToUser(p, currentUser, allUsers)
    );
  const allChallans = dbStore
    .getChallans()
    .filter((c) => isChallanVisibleToUser(c, currentUser));

  // PO Reference selection
  const [selectedPOId, setSelectedPOId] = useState<string>(
    preselectedPO?.id || (allPOs[0]?.id || '')
  );

  const isInHouseReqSelection = selectedPOId.startsWith('req:');
  const approvedInHouseReqs = dbStore
    .getRequirements()
    .filter(
      (r) =>
        r.status === 'Approved' &&
        !r.po_id &&
        isInHouseStoreCategory(r.item_category) &&
        isRequirementVisibleToUser(r, currentUser, allUsers)
    );
  const activeInHouseReq = isInHouseReqSelection
    ? approvedInHouseReqs.find((r) => r.id === selectedPOId.slice(4))
    : undefined;
  const activePO =
    selectedPOId && !isInHouseReqSelection
      ? allPOs.find((p) => p.id === selectedPOId) ||
        (preselectedPO?.id === selectedPOId ? preselectedPO : undefined)
      : undefined;
  const linkedRequirement =
    activeInHouseReq ||
    (activePO?.requirement_id ? dbStore.getRequirementById(activePO.requirement_id) : undefined);

  // Approved Shop / Vendor options filtered by the item(s) for which the PO/Requirement is issued
  const allVendors = dbStore.getVendors();
  const poVendorOptions = (() => {
    if (activeInHouseReq) {
      return [
        {
          id: 'inhouse-central-store',
          name: INHOUSE_STORE_NAME,
          category: activeInHouseReq.item_category,
          assigned_owner: 'Central Store',
          gstin: '',
          contact_person: 'Store Incharge',
          phone: '',
          email: '',
          address: '',
          bank_name: '',
          account_number: '',
          ifsc: '',
          last_rates: [],
        },
        ...dbStore.getVendorsForCategory(activeInHouseReq.item_category),
      ];
    }
    if (!activePO) return allVendors;
    const queries = [
      ...(linkedRequirement?.item_category ? [linkedRequirement.item_category] : []),
      ...(activePO.items || []).map((it) => it.item_name),
    ];
    const matchedMap = new Map<string, (typeof allVendors)[number]>();
    queries.forEach((q) => {
      dbStore.getVendorsForCategory(q).forEach((v) => {
        matchedMap.set(v.id, v);
      });
    });
    const list = matchedMap.size > 0 ? Array.from(matchedMap.values()) : [...allVendors];
    if (
      activePO.vendor_name &&
      !list.some((v) => v.name.toLowerCase() === activePO.vendor_name.toLowerCase())
    ) {
      const exact = allVendors.find((v) => v.id === activePO.vendor_id);
      if (exact) list.unshift(exact);
    }
    return list;
  })();
  // The In-House Central Store stays first; the parties follow A to Z (Changes.pdf point 6)
  const shownVendorOptions = [
    ...poVendorOptions.filter((v) => v.id === 'inhouse-central-store'),
    ...sortAZ(poVendorOptions.filter((v) => v.id !== 'inhouse-central-store'), (v) => v.name),
  ];

  // Site From and Site To (Destination locked to requirement/PO site when linked)
  const lockedSiteId = linkedRequirement?.site_id || activePO?.site_id || '';
  const [siteFrom, setSiteFrom] = useState<string>(
    activePO?.vendor_name || poVendorOptions[0]?.name || ''
  );
  const [siteToId, setSiteToId] = useState<string>(lockedSiteId || (sites[0]?.id || ''));
  const effectiveSiteToId = lockedSiteId || siteToId;
  const [deliveryDate, setDeliveryDate] = useState<string>(todayDateKey());

  // Vehicle, Particular & Actual Qty
  const [particular, setParticular] = useState<string>(
    activePO?.items?.map((it) => it.item_name).join(', ') || ''
  );
  const [remarks, setRemarks] = useState<string>('');
  // Who took the goods away (Sunny, 22 Dec)
  const [takenBy, setTakenBy] = useState<string>('');
  const [vehicleNumber, setVehicleNumber] = useState<string>('');
  const [vehicleError, setVehicleError] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // The challan just saved: the screen then offers its PDF before going back (Changes.pdf 4.2)
  const [savedChallan, setSavedChallan] = useState<Challan | null>(null);
  // With store items the saved challan is several records: the PO's, and the store's
  const [savedMembers, setSavedMembers] = useState<Challan[]>([]);
  // "Issue from store" on this challan (Karan, 24 Dec evening)
  const [storeLines, setStoreLines] = useState<StoreLine[]>([]);
  // Nothing is typed for the PO's items, and the store's items alone would go: he says so first
  const [askStoreOnly, setAskStoreOnly] = useState(false);
  // One challan for several POs to one site (client 15 Dec, item 1)
  const [merging, setMerging] = useState(startMerged);

  // Existing chronological challans for this PO
  const existingChallansForPO = allChallans.filter((c) => c.po_id === activePO?.id);

  // One delivery matrix per PO drives every "already sent" figure on this form
  const deliveryMatrix = activePO ? dbStore.getPODeliveryMatrix(activePO.id) : [];
  // What our own store can add to this PO's challan; not to a store's own site, nor when the PO's goods leave from it
  const storeStock =
    activePO && canIssueFromStock && siteFrom !== HEAD_OFFICE_FROM && !headOfficeSiteIds(dbStore.getSites()).has(activePO.site_id)
      ? issuableStock(dbStore.getHeadOfficeStock(), allUsers.find((u) => u.id === currentUser.id) ?? currentUser)
      : [];
  const storeSends = storeStock.length > 0 ? storeLines : [];
  const sentKey = deliveryMatrix.map((row) => `${row.lineId}:${row.sent}`).join('|');
  // Earlier challans' totals for a line: by its PO line, so two lines of the same material keep their own counts
  const previousTotals = (line: { po_line_id?: string; item_name: string }) => {
    const sameLine = (l: { po_line_id?: string; item_name: string }) =>
      line.po_line_id && l.po_line_id ? l.po_line_id === line.po_line_id : l.item_name.toLowerCase().includes(line.item_name.toLowerCase());
    const row = deliveryMatrix.find((r) => (line.po_line_id ? r.lineId === line.po_line_id : r.itemName === line.item_name));
    return {
      prevSent: row?.sent ?? 0,
      prevLeftShop: row?.leftShop ?? 0,
      row,
      closedShort: row?.closedShort ?? 0,
      prevReceived: sumQty(
        existingChallansForPO
          .filter((c) => c.status !== 'Rejected')
          .flatMap((c) => c.lines)
          .filter(sameLine)
          .map((l) => l.qty_received_shop)
      ),
    };
  };
  // A T.D PO's challan (client 15 Dec, item 9): each line says what the site needs, which can be less than the PO
  // bought. Outstanding is then what the site still needs; what came beyond it is kept at Head Office.
  const tdChallan = Boolean(activePO && dbStore.isTDPO(activePO)) && siteFrom !== HEAD_OFFICE_FROM;
  const extraToStore =
    Boolean(activePO) &&
    dbStore.sendsExtraToStore(activePO!, {
      site_from_id: siteFrom === HEAD_OFFICE_FROM ? HEAD_OFFICE_SITE_ID : 'shop-vendor',
      site_from_name: siteFrom,
      vendor_id: activePO!.vendor_id,
      site_to_id: effectiveSiteToId,
    });
  // What was typed per PO line (null: cleared); a line not typed starts at defaultSiteNeeds
  const [typedNeeds, setTypedNeeds] = useState<Record<string, number | null>>({});
  const siteNeedsOf = (line: { po_line_id?: string; item_name: string }): number | undefined => {
    const key = line.po_line_id ?? line.item_name;
    if (key in typedNeeds) return typedNeeds[key] ?? undefined;
    return activePO ? defaultSiteNeeds({ po_line_id: line.po_line_id ?? '', item_name: line.item_name }, allChallans, activePO.id, linkedRequirement, dbStore.stockAliases()) : undefined;
  };

  const setNeeds = (line: { po_line_id?: string; item_name: string }, needs: number | null) => {
    setErrorMsg('');
    setTypedNeeds((prev) => ({ ...prev, [line.po_line_id ?? line.item_name]: needs }));
  };

  const siteNeedsBox = (line: { po_line_id?: string; item_name: string }, size: string) => {
    const needs = siteNeedsOf(line);
    return (
      <NumberField
        decimals={3}
        value={needs ?? (tdChallan ? 0 : null)}
        onValueChange={(v) => setNeeds(line, v ?? null)}
        placeholder="Requirement"
        aria-label={`${line.item_name} requirement`}
        aria-invalid={needs === undefined && Boolean(errorMsg) ? true : undefined}
        className={`${size} rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-amber-700 dark:text-amber-300`}
      />
    );
  };

  const sameAsPOBox = (line: { po_line_id?: string; item_name: string; qty_required_po: number }) => (
    <SameAsPO
      label="Same as PO"
      ariaLabel={`Same as PO: ${line.item_name}`}
      pairs={[{ value: siteNeedsOf(line), target: line.qty_required_po }]}
      onFill={(same) => setNeeds(line, same ? line.qty_required_po : null)}
    />
  );

  // What the PO still has to send, per line: what "Same as PO" fills in the two quantity boxes
  const receivedBefore = (line: { po_line_id: string; item_name: string }) => previousTotals(line).prevReceived;
  const leftOfPO = activePO ? defaultChallanLines(activePO, deliveryMatrix, receivedBefore) : [];
  const leftOf = (line: { po_line_id?: string }): number => leftOfPO.find((l) => l.po_line_id === line.po_line_id)?.qty_sent_site ?? 0;
  const toTakeOf = (line: { po_line_id?: string }): number => leftOfPO.find((l) => l.po_line_id === line.po_line_id)?.qty_received_shop ?? 0;

  const sameAsPOQtyBox = (line: (typeof currentLines)[number], idx: number, field: 'qty_received_shop' | 'qty_sent_site') => (
    <SameAsPOQty
      box={field === 'qty_received_shop' ? 'Rec. From Shop' : 'Sent to Site'}
      itemName={line.item_name}
      value={line[field]}
      left={field === 'qty_received_shop' ? toTakeOf(line) : leftOf(line)}
      ordered={line.qty_required_po}
      inStock={field === 'qty_received_shop' ? subtractQty(leftOf(line), toTakeOf(line)) : 0}
      onFill={(qty) => handleLineChange(idx, field, qty)}
    />
  );

  /** A line's running totals with this challan: exact to 3 decimals, so 111.72 of 111.72 leaves 0 outstanding. */
  const runningTotals = (line: { po_line_id?: string; item_name: string; qty_required_po: number; qty_sent_site: number; qty_received_shop: number }) => {
    if (tdChallan && activePO) {
      const needs = siteNeedsOf(line);
      const figures = tdChallanFigures({
        siteNeeds: needs ?? 0,
        receivedShop: line.qty_received_shop,
        sentSite: line.qty_sent_site,
        sentToSiteBefore: sentToSiteBefore(allChallans, activePO.id, { po_line_id: line.po_line_id ?? '', item_name: line.item_name }),
      });
      return { cumulativeSent: 0, cumulativeRec: 0, outstanding: figures.outstanding, stock: figures.keptAtHeadOffice, extra: 0, needsMissing: needs === undefined };
    }
    const { prevSent, prevLeftShop, closedShort, prevReceived, row } = previousTotals(line);
    const cumulativeSent = sumQty([prevSent, line.qty_sent_site]);
    const cumulativeRec = sumQty([prevReceived, line.qty_received_shop]);
    // A Requirement typed (Karan, 21 Dec evening): outstanding is what it still needs sent; else against the PO
    const requirement = activePO ? siteNeedsOf(line) : undefined;
    // What the site said will not come is not outstanding, as on the PO itself
    const settled = sumQty([cumulativeSent, closedShort]);
    // Bought over the requirement: into the store's stock once saved (Sunny, 24 Dec)
    const extra =
      extraToStore && row && requirement !== undefined
        ? extraForStore({ requirement, row, receivedBefore: prevReceived, receivedShop: line.qty_received_shop, sentSite: line.qty_sent_site })
        : 0;
    return {
      cumulativeSent,
      cumulativeRec,
      outstanding:
        requirement !== undefined ? requirementOutstanding(requirement, subtractQty(settled, row?.keptInStore ?? 0)) : Math.max(0, subtractQty(line.qty_required_po, settled)),
      // Goods that left on a vehicle are not in stock, even where the site received them short (Karan, 23 Dec)
      stock: Math.max(0, subtractQty(cumulativeRec, sumQty([prevLeftShop, line.qty_sent_site]))),
      extra,
      needsMissing: false,
    };
  };

  // Editable Lot Inputs for this current Challan. They start empty (client 11 Dec, item 5): a pre-filled figure was
  // saved unread. "Fill Remaining Qty" still puts in what is left to send.
  const initialLineState = activePO ? emptyQuantities(defaultChallanLines(activePO, deliveryMatrix)) : [];

  const [currentLines, setCurrentLines] = useState(initialLineState);
  // Escape, Back and Cancel ask before throwing away a typed challan (client 15 Dec, item 5)
  const typedSomething =
    !savedChallan &&
    Boolean(vehicleNumber.trim() || storeSends.length > 0 || takenBy.trim() || remarks.trim() || currentLines.some((l) => (Number(l.qty_sent_site) || 0) > 0 || (Number(l.qty_received_shop) || 0) > 0));
  // The merged challan form says whether it holds anything typed (client 15 Dec, item 1)
  const [mergedTyped, setMergedTyped] = useState(false);
  const askThenClose = useDiscardGuard('create-grn-subview', (merging ? mergedTyped : typedSomething) ? 'Discard this challan?' : null);

  // The PO the lines on screen belong to
  const linesOf = React.useRef<string | undefined>(undefined);
  const poId = activePO?.id;
  const poLinesKey = JSON.stringify(activePO?.items.map((i) => [i.id, i.item_name, i.quantity]) ?? []);
  // Recalculate lines when PO or In-House Store Requirement changes
  React.useEffect(() => {
    if (activeInHouseReq) {
      const t = setTimeout(() => {
        setSiteToId(activeInHouseReq.site_id);
        setSiteFrom('In-House Central Store');
        const itemLabel = activeInHouseReq.item_details?.item_name || activeInHouseReq.item_category;
        const qty = activeInHouseReq.item_details?.quantity || 1;
        setParticular(itemLabel);
        setCurrentLines([
          {
            po_line_id: `req-${activeInHouseReq.id}`,
            item_name: itemLabel,
            qty_required_po: qty,
            qty_received_shop: 0,
            qty_sent_site: 0,
          },
        ]);
      }, 0);
      return () => clearTimeout(t);
    }
    const po = dbStore.getPOs().find((p) => p.id === poId);
    if (!po) return;
    const t = setTimeout(() => {
      const samePO = linesOf.current === po.id;
      linesOf.current = po.id;
      if (!samePO) {
        setSiteToId(po.site_id);
        setSiteFrom(po.vendor_name || '');
        setParticular(po.items?.map((it) => it.item_name).join(', ') || '');
      }
      const fresh = emptyQuantities(defaultChallanLines(po, dbStore.getPODeliveryMatrix(po.id)));
      setCurrentLines((held) => (samePO ? keepTyped(fresh, held) : fresh));
    }, 0);
    return () => clearTimeout(t);
  // By what the PO says, never by the record itself: every sync brings a new copy of it, and that emptied the boxes
  // while a challan was being typed. The PO's items then went missing from a challan that also had store items
  // (Karan, 26 Dec evening). What was typed stays when the PO's lines or what was sent change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poId, poLinesKey, activeInHouseReq?.id, sentKey]);

  const handleLineChange = (index: number, field: 'qty_received_shop' | 'qty_sent_site', val: number) => {
    setCurrentLines((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: val };
      return copy;
    });
  };

  const handleVehicleChange = (val: string) => {
    setVehicleNumber(val);
    // Any vehicle with its number will do (Sunny, 21 Dec): the problem shows once enough is typed
    setVehicleError(val.trim().length > 4 ? vehicleNumberProblem(val) ?? '' : '');
  };

  const handleSubmit = (e: React.SyntheticEvent, storeOnly = false) => {
    e.preventDefault();
    setErrorMsg('');
    setAskStoreOnly(false);

    if (!siteFrom.trim()) {
      setErrorMsg('Please enter From (Source / Shop / Vendor).');
      return;
    }

    if (!siteToId.trim()) {
      setErrorMsg('Please select To (Destination Site).');
      return;
    }

    const vehicleProblem = vehicleNumberProblem(vehicleNumber);
    if (vehicleProblem) {
      setErrorMsg(vehicleProblem);
      return;
    }

    if (!particular.trim()) {
      setErrorMsg('Please enter Particular (material / item description).');
      return;
    }
    const emptyStoreLine = storeSends.find((l) => !(l.qty > 0));
    if (emptyStoreLine) {
      setErrorMsg(`${emptyStoreLine.itemName}: enter the quantity sent from store, or take it off.`);
      return;
    }
    // The boxes start empty: a challan with nothing typed is refused, naming what to fill (client 11 Dec, item 5).
    // With items from store alone, none of the PO is on this vehicle
    const nothingOfPO = currentLines.length > 0 && currentLines.every((l) => !(l.qty_sent_site > 0) && !(l.qty_received_shop > 0));
    if (nothingOfPO && storeSends.length === 0) {
      setErrorMsg('Enter the quantity sent to site on at least one line, or tap "Fill Remaining Qty".');
      return;
    }
    // The PO's items are never left off without a word: he may have meant to fill them (Karan, 26 Dec evening)
    if (nothingOfPO && !storeOnly) {
      setAskStoreOnly(true);
      return;
    }
    // From Head Office: never more than is in hand (T.D note), checked here before the store and the server
    if (siteFrom === HEAD_OFFICE_FROM) {
      const wrong = wrongStoreLine(dbStore.getHeadOfficeStock(), currentLines, allUsers.find((u) => u.id === currentUser.id) ?? currentUser, dbStore.stockAliases());
      if (wrong) {
        setErrorMsg(wrong);
        return;
      }
      const over = overIssued(
        dbStore.getHeadOfficeStock(),
        withStores(dbStore.getHeadOfficeStock(), currentLines, allUsers.find((u) => u.id === currentUser.id) ?? currentUser, dbStore.stockAliases()),
        dbStore.stockAliases()
      );
      if (over) {
        setErrorMsg(overIssueMessage(over, formatQty));
        return;
      }
    }
    // A T.D PO's challan: what the site needs is compulsory on every line that moves something (15 Dec, item 9)
    if (tdChallan) {
      const noNeeds = currentLines.find((l) => (l.qty_sent_site > 0 || l.qty_received_shop > 0) && siteNeedsOf(l) === undefined);
      if (noNeeds) {
        setErrorMsg(`${noNeeds.item_name}: enter the requirement (it can be less than the PO bought).`);
        return;
      }
    }
    // Quantities are kept to 3 decimals: a 4th is refused with a message, never rounded away
    const tooPrecise = currentLines.find((l) => roundQty(l.qty_received_shop) !== l.qty_received_shop || roundQty(l.qty_sent_site) !== l.qty_sent_site);
    if (tooPrecise) {
      setErrorMsg(`${tooPrecise.item_name}: quantities can have up to 3 decimals.`);
      return;
    }

    setIsSubmitting(true);

    try {
      const targetSite = sites.find((s) => s.id === effectiveSiteToId);
      const poRefCode = activePO ? activePO.po_number.replace('PO-', '') : 'DIRECT';
      const challanNumber = nextChallanNumber(allChallans.map((c) => c.challan_number), activePO?.po_number ?? 'DIRECT');

      // Calculate Running Totals per PO line, or fallback to Particular line if standalone
      const challanLines: ChallanLine[] =
        currentLines.length > 0
          ? currentLines.map((line, idx) => {
              const { outstanding, stock } = runningTotals(line);

              return {
                id: `cl-${Date.now()}-${idx}`,
                challan_id: '',
                po_line_id: line.po_line_id,
                item_name: line.item_name,
                qty_received_shop: line.qty_received_shop,
                qty_required_po: line.qty_required_po,
                qty_sent_site: line.qty_sent_site,
                outstanding_qty: outstanding,
                stock_qty: stock,
                ...(activePO && siteNeedsOf(line) !== undefined ? (tdChallan ? { qty_site_needs: siteNeedsOf(line) } : { qty_requirement: siteNeedsOf(line) }) : {}),
              };
            })
          : [
              {
                id: `cl-direct-${poRefCode}-${existingChallansForPO.length + 1}`,
                challan_id: '',
                po_line_id: 'direct-1',
                item_name: particular.trim(),
                qty_received_shop: 1,
                qty_required_po: 1,
                qty_sent_site: 1,
                outstanding_qty: 0,
                stock_qty: 0,
              },
            ];

      const dispatchedSum = sumQty(challanLines.map((l) => l.qty_sent_site));

      const challanPayload = {
        challan_number: challanNumber,
        po_id: activePO?.id || '',
        po_number: activePO?.po_number || (activeInHouseReq ? 'IN-HOUSE-STORE' : 'STANDALONE'),
        requirement_id: activeInHouseReq?.id || activePO?.requirement_id,
        vendor_id: activePO?.vendor_id || (activeInHouseReq ? 'inhouse-central-store' : 'direct'),
        vendor_name: activePO?.vendor_name || siteFrom.trim(),
        // From Head Office: a transfer out of its stock, which falls when the challan is sent (4.1, meaning (b))
        site_from_id: siteFrom === HEAD_OFFICE_FROM ? [...headOfficeSiteIds(sites)].find((id) => sites.some((s) => s.id === id)) ?? HEAD_OFFICE_SITE_ID : 'shop-vendor',
        site_from_name: siteFrom.trim(),
        site_to_id: effectiveSiteToId,
        site_to_name: targetSite ? targetSite.name : linkedRequirement?.site_name || activePO?.site_name || 'Site',
        date: deliveryDate || todayDateKey(),
        vehicle_number: formatVehicleNumber(vehicleNumber),
        ...(takenBy.trim() ? { taken_by_name: takenBy.trim() } : {}),
        actual_qty: dispatchedSum,
        lines: challanLines,
        attachments: {},
        // Only what was typed: the item names are on the lines already (Karan, 22 Dec)
        remarks: remarks.trim(),
        created_by_id: currentUser.id,
        created_by_name: currentUser.name,
      };

      if (activePO && storeSends.length > 0) {
        const saved = dbStore.addChallanWithStock(
          nothingOfPO ? null : { ...challanPayload, lines: challanLines.filter((l) => l.qty_sent_site > 0 || l.qty_received_shop > 0) },
          activePO.id,
          {
            lines: storeSends.map((l) => ({ itemName: l.itemName, unit: l.unit, qty: l.qty, store: l.store, ...(l.requirement ? { requirement: l.requirement } : {}) })),
            vehicleNumber,
            takenByName: takenBy,
            date: challanPayload.date,
            remarks,
          },
          currentUser
        );
        setIsSubmitting(false);
        setSavedMembers(saved);
        setSavedChallan(saved[0]);
        return;
      }

      // Save first: if the dispatch is rejected (e.g. more than outstanding) nothing must be queued for sync
      const saved = dbStore.addChallan(
        challanPayload,
        currentUser.name,
        currentUser.role
      );
      if (!offlineSyncManager.isOnline()) {
        offlineSyncManager.enqueue('CREATE_CHALLAN', challanPayload);
      }

      try {
        confetti({ particleCount: 50, spread: 60, origin: { y: 0.8 } });
      } catch {}

      setIsSubmitting(false);
      setSavedChallan(saved);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record Delivery Challan.');
      setIsSubmitting(false);
    }
  };

  if (savedChallan) {
    const savedPO = dbStore.getPOs().find((p) => p.id === savedChallan.po_id);
    return (
      <div className="space-y-4 max-w-4xl mx-auto">
        <WorkflowStepper currentStep="challan" />
        <section
          data-testid="challan-saved"
          aria-labelledby="challan-saved-heading"
          className="bg-surface border border-line rounded-2xl p-5 sm:p-6 shadow-sm space-y-4 text-slate-800 dark:text-slate-100"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h3 id="challan-saved-heading" className="text-base font-bold text-slate-900 dark:text-slate-100">
                Challan {savedChallan.challan_number} saved
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {(savedMembers.length > 0 ? savedMembers : [savedChallan])
                  .flatMap((c) => c.lines.map((l) => `${l.item_name} ${formatQty(l.qty_sent_site)}${c.stock_issue ? ' from store' : ''}`))
                  .join(', ')}{' '}
                to {savedChallan.site_to_name},
                vehicle {savedChallan.vehicle_number}.
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => downloadDeliveryChallanPDF(savedChallan, savedPO, savedMembers.length > 1 ? savedMembers.map((c) => ({ challan: c, po: c.po_id ? savedPO : undefined })) : undefined)}
              className="h-11 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-bold flex items-center justify-center gap-2 active:scale-95"
            >
              <FileDown className="w-4 h-4" /> Download challan (PDF)
            </button>
            <button
              type="button"
              onClick={() => onSuccess?.()}
              className="h-11 px-4 rounded-xl border border-line bg-surface hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-bold text-slate-700 dark:text-slate-200"
            >
              Done
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      {/* Workflow Stepper */}
      <WorkflowStepper currentStep="challan" />

      {merging ? (
        <MergedChallanForm
          openPOs={allPOs}
          firstPO={startMerged ? undefined : activePO}
          backLabel={startMerged ? 'Back to challans' : undefined}
          onBack={() => {
            setMergedTyped(false);
            if (startMerged && onCancel) return onCancel();
            setMerging(false);
          }}
          onDone={onSuccess ?? (() => setMerging(false))}
          askThenClose={askThenClose}
          onTypedChange={setMergedTyped}
        />
      ) : (

      <form onSubmit={handleSubmit} className="bg-surface border border-line rounded-2xl p-4 sm:p-6 shadow-sm space-y-5 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-400">
              <Truck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold flex flex-wrap items-center gap-2">
                <span>{t('challan_entry_title')}</span>
                {activePO && (
                  <span className="text-xs px-2 py-0.5 rounded bg-teal-500/20 text-teal-700 dark:text-teal-300 font-mono">
                    PO: {activePO.po_number}
                  </span>
                )}
                {(activeInHouseReq?.id || activePO?.requirement_id) && (
                  <span className="text-xs px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-mono">
                    Req: {activeInHouseReq?.id || activePO?.requirement_id}
                  </span>
                )}
                {activeInHouseReq && (
                  <span className="text-xs px-2 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 font-bold">
                    In-House Store (REQ → Challan → GRN)
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('challan_entry_subtitle')}
              </p>
            </div>
          </div>
          {onCancel && (
            <button
              type="button"
              onClick={() => askThenClose(onCancel)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white"
            >
              Cancel
            </button>
          )}
        </div>

        {/* Several POs to one site on one vehicle: one challan (client 15 Dec, item 1) */}
        {allPOs.length > 1 && !activeInHouseReq && (
          <button
            type="button"
            onClick={() => setMerging(true)}
            className="w-full sm:w-auto px-3 py-2 rounded-xl border border-teal-500/40 text-teal-700 dark:text-teal-300 text-xs font-bold hover:bg-teal-500/10"
            data-testid="challan-merge-pos"
          >
            Merge several POs into one challan
          </button>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Section 1: Header - PO Reference, From & To, Date, Vehicle */}
        <div className="p-3.5 rounded-xl bg-surface-muted border border-line space-y-3">
          <span className="text-xs font-bold text-slate-500 block">
            1. Challan Header, Route &amp; Vehicle
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Target PO / In-House Requirement
              </label>
              <select
                value={selectedPOId}
                onChange={(e) => setSelectedPOId(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
              >
                <option value="">Standalone / No PO</option>
                {approvedInHouseReqs.length > 0 && (
                  <optgroup label="In-House Store Requirements (REQ → Challan → GRN)">
                    {sortAZ(approvedInHouseReqs, (r) => r.id).map((r) => (
                      <option key={`req:${r.id}`} value={`req:${r.id}`}>
                        {r.id} • {requirementSubject(r)} ({r.site_name})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Approved Purchase Orders">
                  {sortAZ(allPOs, (p) => p.po_number).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.po_number}
                      {p.requirement_id ? ` • ${p.requirement_id}` : ''} ({p.vendor_name})
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                From (Head Office / Shop / Vendor) *
              </label>
              <select
                value={siteFrom}
                onChange={(e) => setSiteFrom(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                required
              >
                {/* Head Office first (Changes.pdf 4.1): sent out of Head Office stock, by T.D only (T.D note, decision C) */}
                {canIssueFromStock && <option value={HEAD_OFFICE_FROM}>{HEAD_OFFICE_FROM}</option>}
                {shownVendorOptions.map((v) => (
                  <option key={v.id} value={v.name}>
                    {v.name}
                    {v.assigned_owner && v.assigned_owner !== 'General' ? ` (${v.assigned_owner})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 truncate">
                To (Destination Site) *
              </label>
              {lockedSiteId ? (
                <div className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 font-semibold flex items-center truncate cursor-not-allowed">
                  {(() => {
                    const lockedSite = sites.find((s) => s.id === lockedSiteId);
                    return lockedSite
                      ? `${lockedSite.code} - ${lockedSite.name}`
                      : linkedRequirement?.site_name || activePO?.site_name || lockedSiteId;
                  })()}
                </div>
              ) : (
                <select
                  value={effectiveSiteToId}
                  onChange={(e) => setSiteToId(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  required
                >
                  {sortAZ(sites, (s) => `${s.code} - ${s.name}`).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} - {s.name}
                    </option>
                  ))}
                </select>
              )}
              {lockedSiteId && (
                <p className="mt-1 text-xs font-bold text-teal-600 dark:text-teal-400">Fixed from Requirement</p>
              )}
            </div>

            {/* With a PO or requirement the lines name the items; only a challan without one needs them typed */}
            {!activePO && !activeInHouseReq && <div>
              <label htmlFor="challan-particular" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Particular *
              </label>
              <input
                id="challan-particular"
                type="text"
                value={particular}
                onChange={(e) => setParticular(e.target.value)}
                placeholder="e.g. TMT Steel 12mm / Cement 500 Bags"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                required
              />
            </div>}

            <div>
              <label htmlFor="challan-date" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Challan Delivery Date (Optional)
              </label>
              <DateField
                id="challan-date"
                value={deliveryDate}
                onChange={setDeliveryDate}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              />
            </div>

            <div>
              <label htmlFor="challan-vehicle" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Vehicle Number *
              </label>
              <input
                id="challan-vehicle"
                type="text"
                value={vehicleNumber}
                onChange={(e) => handleVehicleChange(e.target.value)}
                placeholder="e.g. CG07LY4441 or Auto - 1234"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold"
                required
              />
              {vehicleError && <p className="text-xs text-rose-500 mt-1">{vehicleError}</p>}
            </div>

            <div>
              <label htmlFor="challan-taken-by" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Taken by (Optional)
              </label>
              <input
                id="challan-taken-by"
                type="text"
                value={takenBy}
                onChange={(e) => setTakenBy(e.target.value)}
                maxLength={MAX_PERSON_NAME}
                placeholder="Name of who took the goods"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              />
            </div>

            <div>
              <label htmlFor="challan-remarks" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Remarks (Optional)
              </label>
              <input
                id="challan-remarks"
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
              />
            </div>
          </div>

          {activePO && (
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900/80 border border-teal-500/30 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <span className="text-xs font-bold text-slate-400 block">
                  Purchase Order
                </span>
                <span className="font-mono font-bold text-teal-600 dark:text-teal-400">
                  {activePO.po_number}
                </span>
                <span className="text-slate-500 dark:text-slate-400 block text-xs truncate">
                  Vendor: {activePO.vendor_name} • Due: {formatDate(activePO.delivery_date)}
                </span>
                {activePO.vehicle_number && (
                  <span className="text-slate-600 dark:text-slate-300 block text-xs">
                    Vehicle on the PO: <span className="font-mono font-bold">{activePO.vehicle_number}</span>
                  </span>
                )}
              </div>

              <div>
                <span className="text-xs font-bold text-slate-400 block">
                  Linked Requirement
                </span>
                {activePO.requirement_id ? (
                  <>
                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                      {activePO.requirement_id}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 block text-xs truncate">
                      {linkedRequirement
                        ? `${requirementSubject(linkedRequirement)} • Requested by ${linkedRequirement.requested_by_name}`
                        : `Site: ${activePO.site_name}`}
                    </span>
                  </>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400 text-xs italic">
                    Direct / Unlinked PO
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Section 2: Lot Table (One row per lot, chronological running totals) */}
        <div className="space-y-2" data-testid="challan-lines">
          {existingChallansForPO.length > 0 && (
            <div className="p-3 rounded-xl bg-teal-500/10 border border-teal-500/30 text-xs space-y-2">
              <div className="flex items-center justify-between font-bold text-teal-700 dark:text-teal-400">
                <div className="flex items-center gap-1.5">
                  <Truck className="w-4 h-4 shrink-0" />
                  <span>Previous Deliveries on this PO: {existingChallansForPO.length} Challan(s) Already Recorded</span>
                </div>
                <span className="font-mono text-xs px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-800 dark:text-teal-300 font-bold">
                  Now Recording Lot #{existingChallansForPO.length + 1}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                {sortRows(existingChallansForPO, CHALLAN_DATE_COLUMN, 'desc').map((c, cIdx) => (
                  <div key={c.id || cIdx} className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{c.challan_number}</span>
                      <span className="text-xs font-semibold text-teal-600 dark:text-teal-400">{c.actual_qty} MT</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center justify-between">
                      <span>Veh: {c.vehicle_number}</span>
                      <span>{formatDate(c.date)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
              2. Lot Table (Chronological Running Totals)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (activeInHouseReq) {
                    setCurrentLines((prev) => prev.map((l) => ({ ...l, qty_received_shop: l.qty_required_po, qty_sent_site: l.qty_required_po })));
                    return;
                  }
                  if (!activePO) return;
                  setCurrentLines(leftOfPO);
                }}
                className="px-2.5 py-1 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/20 text-xs font-bold transition-colors"
              >
                Fill Remaining Qty
              </button>
              <span className="hidden sm:inline text-xs text-teal-600 dark:text-teal-400 font-mono">
                {tdChallan ? 'Outstanding = Requirement - Σ Sent to site • Kept at H.O. = Rec - Sent' : 'Outstanding = Requirement (or PO) - Σ Sent • Stock = Σ Rec - Σ Sent'}
              </span>
            </div>
          </div>

          {activePO && currentLines.length > 0 && (
            <SameAsPO
              label="Same as PO, all items"
              pairs={currentLines.flatMap((l) => sameAsPOPairs(l, siteNeedsOf(l), leftOf(l), toTakeOf(l)))}
              onFill={(same) => {
                currentLines.forEach((l) => setNeeds(l, same ? l.qty_required_po : null));
                setCurrentLines((prev) => prev.map((l) => fillSameAsPO(l, leftOf(l), same, toTakeOf(l))));
              }}
              testId="same-as-po-all"
            />
          )}

          {/* Mobile Friendly Lot Cards */}
          <div className="sm:hidden space-y-2.5">
            {currentLines.map((line, idx) => {
              const { outstanding, stock, extra, needsMissing } = runningTotals(line);

              return (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-surface-muted border border-line space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-slate-100">{line.item_name}</span>
                    <span className="font-mono text-xs font-bold text-slate-500 dark:text-slate-300">
                      PO: {formatQty(line.qty_required_po)}
                    </span>
                  </div>
                  <div className={`grid ${activePO ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
                    {activePO && (
                      <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Requirement{tdChallan ? ' *' : ''}</label>
                        {siteNeedsBox(line, 'w-full h-9 px-2.5')}
                        {sameAsPOBox(line)}
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1">Rec. From Shop</label>
                      <NumberField
                        decimals={3}
                        value={line.qty_received_shop}
                        onValueChange={(v) => handleLineChange(idx, 'qty_received_shop', v ?? 0)}
                        placeholder="Enter qty"
                        aria-label={`${line.item_name} received from shop`}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-teal-600 dark:text-teal-400"
                      />
                      {sameAsPOQtyBox(line, idx, 'qty_received_shop')}
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1">Sent to Site</label>
                      <NumberField
                        decimals={3}
                        value={line.qty_sent_site}
                        onValueChange={(v) => handleLineChange(idx, 'qty_sent_site', v ?? 0)}
                        placeholder="Enter qty"
                        aria-label={`${line.item_name} sent to site`}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-blue-600 dark:text-blue-400"
                      />
                      {sameAsPOQtyBox(line, idx, 'qty_sent_site')}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs font-mono pt-1 border-t border-slate-200 dark:border-slate-800">
                    <span className={outstanding > 0 ? 'text-amber-500 font-bold' : 'text-emerald-500 font-bold'} data-testid="challan-line-outstanding">
                      Outstanding: {needsMissing ? '—' : formatQty(outstanding)}
                    </span>
                    <span className="text-teal-500 font-bold" data-testid="challan-line-stock">
                      {siteFrom === HEAD_OFFICE_FROM
                        ? `In hand at Head Office: ${formatQty(headOfficeInHand(line.item_name))}`
                        : tdChallan
                          ? `Kept at H.O.: ${formatQty(stock)}`
                          : `Stock: ${formatQty(stock)}`}
                    </span>
                  </div>
                  <ExtraToStore qty={extra} />
                </div>
              );
            })}
          </div>

          <div className="hidden sm:block overflow-x-auto border border-line rounded-xl shadow-sm">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 dark:bg-elevated text-slate-600 dark:text-slate-300 border-b border-line">
                <tr>
                  <th className="p-2.5 font-bold">Item Description</th>
                  {activePO && <th className="p-2.5 font-bold text-right">Requirement{tdChallan ? ' *' : ''}</th>}
                  <th className="p-2.5 font-bold text-right">PO</th>
                  <th className="p-2.5 font-bold text-right">Rec. From Shop</th>
                  <th className="p-2.5 font-bold text-right">Sent to Site</th>
                  <th className="p-2.5 font-bold text-right">Outstanding</th>
                  <th className="p-2.5 font-bold text-right">{tdChallan ? 'Kept at H.O.' : 'Stock'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {currentLines.map((line, idx) => {
                  const { outstanding, stock, extra, needsMissing } = runningTotals(line);

                  return (
                    <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="p-2.5 font-semibold text-slate-900 dark:text-slate-100">
                        {line.item_name}
                      </td>
                      {activePO && (
                        <td className="p-2.5 text-right">
                          {siteNeedsBox(line, 'w-24 h-8 px-2 text-right')}
                          <div className="flex justify-end">{sameAsPOBox(line)}</div>
                        </td>
                      )}
                      <td className="p-2.5 text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                        {formatQty(line.qty_required_po)}
                      </td>
                      <td className="p-2.5 text-right">
                        <NumberField
                          decimals={3}
                          value={line.qty_received_shop}
                          onValueChange={(v) => handleLineChange(idx, 'qty_received_shop', v ?? 0)}
                        placeholder="Enter qty"
                          aria-label={`${line.item_name} received from shop`}
                          className="w-24 h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-right text-teal-600 dark:text-teal-400"
                        />
                        <div className="flex justify-end">{sameAsPOQtyBox(line, idx, 'qty_received_shop')}</div>
                      </td>
                      <td className="p-2.5 text-right">
                        <NumberField
                          decimals={3}
                          value={line.qty_sent_site}
                          onValueChange={(v) => handleLineChange(idx, 'qty_sent_site', v ?? 0)}
                        placeholder="Enter qty"
                          aria-label={`${line.item_name} sent to site`}
                          className="w-24 h-8 px-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold text-right text-blue-600 dark:text-blue-400"
                        />
                        <div className="flex justify-end">{sameAsPOQtyBox(line, idx, 'qty_sent_site')}</div>
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold">
                        <span className={outstanding > 0 ? 'text-amber-500' : 'text-emerald-500'}>
                          {needsMissing ? '—' : formatQty(outstanding)}
                        </span>
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold text-teal-500">
                        {formatQty(stock)}
                        <ExtraToStore qty={extra} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {storeStock.length > 0 && <StoreItemsSection stock={storeStock} lines={storeLines} onChange={(next) => { setErrorMsg(''); setAskStoreOnly(false); setStoreLines(next); }} />}

        {askStoreOnly && (
          <div role="alert" data-testid="challan-store-only" className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-2">
            <p className="font-semibold text-fg">
              No quantity is entered for the PO&apos;s {currentLines.length === 1 ? 'item' : 'items'} ({currentLines.map((l) => l.item_name).join(', ')}), so only the store&apos;s items would go on this challan.
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setAskStoreOnly(false); document.querySelector('[data-testid="challan-lines"]')?.scrollIntoView({ block: 'center' }); }} className="min-h-10 px-3 rounded-lg bg-teal-600 text-white font-bold" data-testid="challan-enter-po">
                Enter the PO quantity
              </button>
              <button type="button" onClick={(e) => handleSubmit(e, true)} disabled={isSubmitting} className="min-h-10 px-3 rounded-lg border border-line bg-surface font-bold" data-testid="challan-store-only-yes">
                Send only the store items
              </button>
            </div>
          </div>
        )}

        {/* Submit Button */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 shadow-md transition-all active:scale-95 flex items-center gap-1.5"
          >
            <span>{t('save_challan')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
      )}
    </div>
  );
}

