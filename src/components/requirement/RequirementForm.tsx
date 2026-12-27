'use client';

import type { RequirementPrefill } from '@/lib/restock';
import React, { useState, useEffect } from 'react';
import { dbStore } from '@/lib/db-store';
import { isSiteVisibleToUser } from '@/lib/access-scope';
import { useAuth } from '@/context/AuthContext';
import { mayBackDate } from '@/lib/step-dates';
import { useLanguage } from '@/context/LanguageContext';
import { useLightbox } from '@/context/LightboxContext';
import { compressAndWatermarkImage, formatDate, playChime, todayDateKey } from '@/lib/utils';
import { REQUIRED_BY_DAYS, addDaysToDateKey, requirementDateProblem, requirementDateWindow } from '@/lib/requirement-date';
import { uploadDocumentToCloud } from '@/lib/upload-helper';
import { offlineSyncManager } from '@/lib/offline-sync';
import { PriorityLevel, InputMode, SteelQuantities } from '@/types';
import { DEMO_USERS } from '@/lib/seed-data';
import { MATERIAL_TYPES, materialTypeFor } from '@/lib/material-types';
import { itemNameSuggestions, itemSuggestionsFor, startingUnit, withItemUnit } from '@/lib/po-units';
import { sortAZ } from '@/lib/sort-az';
import { WorkflowStepper } from '@/components/workflow/WorkflowStepper';

function findMatchingPMForSite(
  sites: ReturnType<typeof dbStore.getSites>,
  projectManagers: typeof DEMO_USERS,
  targetSiteId: string
): string {
  const targetSite = sites.find((s) => s.id === targetSiteId);
  if (!targetSite) return projectManagers[0]?.id || '';

  const bySiteId = projectManagers.find((pm) => pm.site_id === targetSite.id);
  if (bySiteId) return bySiteId.id;

  if (targetSite.incharge_name) {
    const cleanName = targetSite.incharge_name.toLowerCase().trim();
    const byName = projectManagers.find(
      (pm) =>
        pm.name.toLowerCase().includes(cleanName) ||
        cleanName.includes(pm.name.toLowerCase().replace(/\s*\(.*\)/, ''))
    );
    if (byName) return byName.id;
  }

  if (targetSite.incharge_phone) {
    const cleanPhone = targetSite.incharge_phone.replace(/\D/g, '').slice(-8);
    const byPhone = projectManagers.find(
      (pm) => pm.phone && pm.phone.replace(/\D/g, '').endsWith(cleanPhone)
    );
    if (byPhone) return byPhone.id;
  }

  return projectManagers[0]?.id || '';
}

function createTempLineId(): string {
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}
import {
  HardHat,
  Camera,
  Mic,
  AlertCircle,
  CheckCircle2,
  Upload,
  Square,
  Volume2,
  Loader2,
  Plus,
  Building2,
  X,
  Info,
  Trash2,
  ShieldCheck,
  Table as TableIcon,
  Boxes,
  Maximize2,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { NumberField } from '@/components/common/NumberField';
import { DateField } from '@/components/common/DateField';
import { TD_PERSON_ID, isTransportSite } from '@/lib/transport-dept';
import { VehiclePicker } from '@/components/stock/VehiclePicker';

interface RequirementFormProps {
  onSuccess?: () => void;
  preselectedSiteId?: string;
  /** A requirement started from a low stock item (enhancement 4): its site and line, typed in for checking. */
  prefill?: RequirementPrefill;
}

export interface FormLineItem {
  id: string;
  category: string;
  item_name: string;
  quantity: number;
  unit: string;
  specs_or_description?: string;
  steel_details?: SteelQuantities;
  /** A T.D line's vehicle from the fleet (client 15 Dec, item 3), and what is typed in its box. */
  for_vehicle_id?: string;
  for_vehicle_number?: string;
  vehicleText?: string;
  /** The unit was typed, or came from the item master (see withItemUnit). */
  unitTyped?: boolean;
  unitFromItem?: boolean;
}

export const STANDARD_STEEL_SIZES = ['10mm', '12mm', '16mm', '20mm'];

export const clean10DigitPhone = (p?: string) => (p ? p.replace(/\D/g, '').slice(-10) : '');

/** The material dropdowns list the materials A to Z by the name shown (Changes.pdf point 6). */
const MATERIAL_TYPES_AZ = sortAZ(MATERIAL_TYPES, (type) => type.label);

export function RequirementForm({ onSuccess, preselectedSiteId: givenSiteId, prefill }: RequirementFormProps) {
  const preselectedSiteId = prefill?.siteId ?? givenSiteId;
  const { currentUser } = useAuth();
  const { t } = useLanguage();
  const [, setTick] = useState(0);

  useEffect(() => {
    return dbStore.subscribe(() => setTick((v) => v + 1));
  }, []);

  const sites = dbStore.getSites(true).filter((s) => isSiteVisibleToUser(s.id, currentUser));
  const itemsMaster = dbStore.getItems();

  // Dynamically ensure every site's designated incharge/contact person is registered as a Project Manager
  const projectManagers = React.useMemo(() => {
    const demoPMs = DEMO_USERS.filter((u) => u.role === 'site_engineer');
    const allPMs = [...demoPMs];
    sites.forEach((s) => {
      if (s.incharge_name) {
        const cleanName = s.incharge_name.toLowerCase().trim();
        const exists = allPMs.some(
          (pm) =>
            pm.site_id === s.id ||
            pm.name.toLowerCase().includes(cleanName) ||
            cleanName.includes(pm.name.toLowerCase().replace(/\s*\(.*\)/, ''))
        );
        if (!exists) {
          allPMs.push({
            id: `pm-site-${s.id}`,
            name: `${s.incharge_name} (${s.code} Incharge)`,
            phone: s.incharge_phone ? clean10DigitPhone(s.incharge_phone) : '9826100000',
            role: 'site_engineer',
            site_id: s.id,
            site_name: s.name,
          });
        }
      }
    });
    return allPMs;
  }, [sites]);

  // A site the list holds, or none picked: the header's "All sites" is not a site, and the Director starts with none
  // rather than on "+ Add a new site" (QA 1312 minor 8)
  const [siteId, setSiteId] = useState<string>(() => {
    const wanted = [preselectedSiteId, currentUser.site_id].find((id) => id && sites.some((s) => s.id === id));
    return wanted ?? (currentUser.role === 'director' ? '' : sites[0]?.id || '');
  });
  const siteIsPicked = sites.some((s) => s.id === siteId);

  // Non-blocking Inline Add New Site State
  const [isNewSiteMode, setIsNewSiteMode] = useState<boolean>(false);
  const [newSiteName, setNewSiteName] = useState<string>('');
  const [newSiteCode, setNewSiteCode] = useState<string>('');
  const [newSiteState, setNewSiteState] = useState<string>('Chhattisgarh');
  const [newSiteAddress, setNewSiteAddress] = useState<string>('');
  const [newSiteBudget] = useState<number>(150000000);

  const [selectedPMId, setSelectedPMId] = useState<string>(() => {
    const initialSite = preselectedSiteId || currentUser.site_id || (sites[0]?.id || '');
    return findMatchingPMForSite(sites, projectManagers, initialSite);
  });

  // Automatically reflect selected site's contact person as Project Manager
  useEffect(() => {
    if (!siteId || isNewSiteMode) return;
    const targetPMId = findMatchingPMForSite(sites, projectManagers, siteId);
    if (targetPMId) {
      const t = setTimeout(() => {
        setSelectedPMId(targetPMId);
      }, 0);
      return () => clearTimeout(t);
    }
  }, [siteId, sites, projectManagers, isNewSiteMode]);

  // Most sites send a photo of the handwritten slip, so that is where the form opens.
  const [inputMode, setInputMode] = useState<InputMode>(prefill ? 'typed' : 'photo');
  // Site Engineers raise a requirement with the purchase person and a photo of the slip, nothing typed: typing
  // mistakes on site sent requirements to the wrong Purchase Head. Other roles keep the Indent Sheet.
  const photoOnly = currentUser.role === 'site_engineer';
  // The purchase person the requirement goes to (Changes.pdf 1.1): the site names a person, not a material. The
  // material is picked on the PO.
  const persons = dbStore.getPurchasePersons();
  const [pickedPersonId, setPurchasePersonId] = useState<string>('');
  // T.D's own requirement, at Transport Dept (case 4), always goes to the Transport Department
  const forTransportDept = isTransportSite(siteId, sites);
  const purchasePersonId = forTransportDept ? TD_PERSON_ID : pickedPersonId;
  const hasFleet = dbStore.getVehicles({ activeOnly: true }).length > 0;
  const purchasePerson = persons.find((p) => p.id === purchasePersonId);

  // Multi-Category & Multi-Item Requisition State:
  // Starts with 1 clean item ready for the user's requirement (no dummy preloaded data)
  const [lineItems, setLineItems] = useState<FormLineItem[]>(() => [
    prefill
      ? {
          id: 'item-1',
          category: prefill.category,
          item_name: prefill.itemName,
          quantity: prefill.quantity,
          unit: prefill.unit,
          unitTyped: true,
          specs_or_description: prefill.note,
        }
      : {
          id: 'item-1',
          category: 'Cement',
          item_name: 'OPC 53 Grade UltraTech',
          quantity: 0,
          unit: 'Bags',
          specs_or_description: '',
        },
  ]);

  // Success overlay custom text
  const [customSuccessTitle, setCustomSuccessTitle] = useState<string>('');
  const [customSuccessDesc, setCustomSuccessDesc] = useState<string>('');

  // Standalone Site Proposal Modal State (optional alternative)
  const [showProposeModal, setShowProposeModal] = useState(false);
  const [propSiteName, setPropSiteName] = useState('');
  const [propSiteCode, setPropSiteCode] = useState('');
  const [propSiteState, setPropSiteState] = useState('Chhattisgarh');
  const [propAddress, setPropAddress] = useState('');
  const [propBudget, setPropBudget] = useState(150000000);
  const [propSuccessMsg, setPropSuccessMsg] = useState('');
  const [propErrorMsg, setPropErrorMsg] = useState('');

  const handleProposeSiteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPropErrorMsg('');

    if (!propSiteName.trim() || !propSiteCode.trim()) {
      setPropErrorMsg('Project name and 3-4 letter site code are required.');
      return;
    }

    const cleanCode = propSiteCode.trim().toUpperCase();
    if (cleanCode.length > 5) {
      setPropErrorMsg('Site code should be 3-4 letters (e.g. BHP, JGD).');
      return;
    }

    dbStore.addSite(
      {
        name: propSiteName.trim(),
        code: cleanCode,
        state: propSiteState,
        address: propAddress.trim() || `${propSiteName.trim()}, ${propSiteState}`,
        incharge_name: currentUser.name,
        incharge_phone: currentUser.phone,
        allocated_budget: propBudget,
        spent_amount: 0,
        active: false,
      },
      currentUser.name,
      currentUser.role,
      false // queues for Director approval
    );

    playChime('notification');
    setPropSuccessMsg(
      `Site proposal for "${propSiteName}" (${cleanCode}) submitted for Director Amar Agarwal's approval! It will appear here once approved.`
    );
    setPropSiteName('');
    setPropSiteCode('');
    setPropAddress('');

    setTimeout(() => {
      setPropSuccessMsg('');
      setShowProposeModal(false);
    }, 3500);
  };

  // Helper to add a distinct steel diameter entry (each mm size is its own line entry)
  const handleAddSteelSize = (size: string) => {
    const newId = createTempLineId();
    const newItem: FormLineItem = {
      id: newId,
      category: 'Steel',
      item_name: `TMT ${size}`,
      quantity: 0,
      unit: 'MT',
      specs_or_description: '',
    };
    setLineItems((prev) => {
      // If the only item is an untouched initial empty row, replace it cleanly
      if (prev.length === 1 && prev[0].quantity === 0 && !prev[0].specs_or_description) {
        return [newItem];
      }
      return [...prev, newItem];
    });
  };

  // Helper functions to manage multiple line items across categories
  const handleAddLineItem = (category: string = 'Cement') => {
    const isSteel = category === 'Steel';
    const newId = createTempLineId();
    const newItem: FormLineItem = {
      id: newId,
      category,
      item_name: isSteel
        ? 'TMT 16mm'
        : category === 'Cement'
        ? 'OPC 53 Grade UltraTech'
        : category === 'Diesel'
        ? 'High Speed Diesel (HSD)'
        : category === 'Gitti'
        ? 'Crushed Granite Aggregate 20mm'
        : category === 'Sand'
        ? 'River Sand Zone II'
        : `${category} Material`,
      quantity: 0,
      unit: isSteel ? 'MT' : startingUnit(category, itemsMaster),
      specs_or_description: '',
    };
    setLineItems((prev) => {
      // If the only item is an untouched initial empty row, replace it cleanly
      if (prev.length === 1 && prev[0].quantity === 0 && !prev[0].specs_or_description) {
        return [newItem];
      }
      return [...prev, newItem];
    });
  };

  const handleRemoveLineItem = (id: string) => {
    if (lineItems.length <= 1) {
      // Reset the single remaining row to empty rather than leaving it undeletable with old values
      setLineItems([
        {
          id: `item-${Date.now()}`,
          category: 'Cement',
          item_name: 'OPC 53 Grade UltraTech',
          quantity: 0,
          unit: 'Bags',
          specs_or_description: '',
        },
      ]);
      return;
    }
    setLineItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleUpdateLineItem = (id: string, updates: Partial<FormLineItem>) => {
    setLineItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const updated = { ...item, ...updates };
        if (updates.category && updates.category !== item.category) {
          updated.unitTyped = false;
          updated.unitFromItem = false;
          if (updates.category === 'Steel') {
            updated.unit = 'MT';
            updated.item_name = 'TMT 16mm';
            // Retain existing quantity or 0, do not force dummy values
            updated.quantity = updated.quantity || 0;
          } else {
            updated.unit = startingUnit(updates.category, itemsMaster);
            if (updates.category === 'Cement') updated.item_name = 'OPC 53 Grade UltraTech';
            else if (updates.category === 'Diesel') updated.item_name = 'High Speed Diesel (HSD)';
            else if (updates.category === 'Gitti') updated.item_name = 'Crushed Aggregate 20mm';
            else if (updates.category === 'Sand') updated.item_name = 'River Sand Zone II';
            else updated.item_name = `${updates.category} Material`;
          }
        } else if (updates.item_name !== undefined && item.category !== 'Steel') {
          return withItemUnit(updated, itemsMaster);
        }
        return updated;
      })
    );
  };

  // Quick Package Templates (Culvert Pour, Fuel, Concrete Deck)
  const handleLoadPackageTemplate = (type: 'culvert' | 'fuel' | 'concrete') => {
    if (type === 'culvert') {
      setLineItems([
        {
          id: `item-${Date.now()}-1`,
          category: 'Steel',
          item_name: 'TMT 10mm',
          quantity: 5,
          unit: 'MT',
          specs_or_description: 'Box culvert raft bottom mesh',
        },
        {
          id: `item-${Date.now()}-2`,
          category: 'Steel',
          item_name: 'TMT 12mm',
          quantity: 10,
          unit: 'MT',
          specs_or_description: 'Box culvert vertical walls reinforcement',
        },
        {
          id: `item-${Date.now()}-3`,
          category: 'Steel',
          item_name: 'TMT 16mm',
          quantity: 15,
          unit: 'MT',
          specs_or_description: 'Top slab main tension bars',
        },
        {
          id: `item-${Date.now()}-4`,
          category: 'Steel',
          item_name: 'TMT 20mm',
          quantity: 5,
          unit: 'MT',
          specs_or_description: 'Haunch corner reinforcement',
        },
        {
          id: `item-${Date.now()}-5`,
          category: 'Cement',
          item_name: 'OPC 53 Grade UltraTech',
          quantity: 300,
          unit: 'Bags',
          specs_or_description: 'Culvert base & wing walls M30 pour',
        },
        {
          id: `item-${Date.now()}-6`,
          category: 'Gitti',
          item_name: 'Crushed Granite Aggregate 20mm',
          quantity: 120,
          unit: 'MT',
          specs_or_description: 'Blue metal machine crushed',
        },
        {
          id: `item-${Date.now()}-7`,
          category: 'Sand',
          item_name: 'Washed River Sand Zone II',
          quantity: 60,
          unit: 'MT',
          specs_or_description: 'Mahanadi river coarse sand',
        },
      ]);
    } else if (type === 'fuel') {
      setLineItems([
        {
          id: `item-${Date.now()}-1`,
          category: 'Diesel',
          item_name: 'High Speed Diesel (HSD)',
          quantity: 3500,
          unit: 'Litres',
          specs_or_description: 'Fuel for Volvo excavators & dumpers',
        },
        {
          id: `item-${Date.now()}-2`,
          category: 'Plant Maintenance',
          item_name: 'Hydraulic Oil 68 / LDO',
          quantity: 210,
          unit: 'Litres',
          specs_or_description: 'Excavator hydraulic fluid replacement',
        },
        {
          id: `item-${Date.now()}-3`,
          category: 'Miscellaneous',
          item_name: 'Heavy Grease & Filter Kits',
          quantity: 2,
          unit: 'Lot',
          specs_or_description: 'Weekly machinery lubrication kit',
        },
      ]);
    } else if (type === 'concrete') {
      setLineItems([
        {
          id: `item-${Date.now()}-1`,
          category: 'Steel',
          item_name: 'TMT 16mm',
          quantity: 25,
          unit: 'MT',
          specs_or_description: 'Deck slab structural mesh',
        },
        {
          id: `item-${Date.now()}-2`,
          category: 'Steel',
          item_name: 'TMT 20mm',
          quantity: 20,
          unit: 'MT',
          specs_or_description: 'Main longitudinal girder reinforcement',
        },
        {
          id: `item-${Date.now()}-3`,
          category: 'Cement',
          item_name: 'OPC 53 Grade UltraTech',
          quantity: 600,
          unit: 'Bags',
          specs_or_description: 'ROB deck slab casting batch',
        },
        {
          id: `item-${Date.now()}-4`,
          category: 'Gitti',
          item_name: 'Coarse Aggregate 10mm & 20mm Mix',
          quantity: 180,
          unit: 'MT',
          specs_or_description: 'Graded aggregate for pumpable mix',
        },
        {
          id: `item-${Date.now()}-5`,
          category: 'Sand',
          item_name: 'Clean Silt-Free River Sand',
          quantity: 90,
          unit: 'MT',
          specs_or_description: 'Zone II grading for structural concrete',
        },
        {
          id: `item-${Date.now()}-6`,
          category: 'Miscellaneous',
          item_name: 'Sika ViscoCrete Superplasticizer',
          quantity: 250,
          unit: 'Litres',
          specs_or_description: 'Retarding superplasticizer for hot weather pour',
        },
      ]);
    }
    playChime('notification');
  };

  // Media & Voice
  const [mediaUrl, setMediaUrl] = useState<string>('');
  // The photo opens full screen, with zoom, to check it came out right before sending (client 11 Dec, item 4)
  const { openLightbox } = useLightbox();
  const previewPhoto = () => mediaUrl && openLightbox({ url: mediaUrl, title: 'Requirement photo', subtitle: 'Check it reads clearly before you send the requirement.' });
  const [isCompressing, setIsCompressing] = useState<boolean>(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState<boolean>(false);
  const [voiceSeconds, setVoiceSeconds] = useState<number>(0);
  const [voiceTranscript, setVoiceTranscript] = useState<string>('');

  // Priority & Date
  // Normal unless the person says it is urgent (QA 1312 minor 8)
  const [priority, setPriority] = useState<PriorityLevel>('normal');
  // The day the requirement is for: today, or an earlier day within what the Director allows
  const [requirementDate, setRequirementDate] = useState<string>(() => todayDateKey());
  // Past dates are the Director's (or a full-rights account's), even with the switch on (Karan, 7 Dec video)
  const allowPastDates = mayBackDate(dbStore.getUsers().find((u) => u.id === currentUser.id) ?? currentUser, dbStore.getAppSettings());
  const dateWindow = requirementDateWindow(allowPastDates);
  // "Required By" is off the form (Changes.pdf 1.2): it is saved as a week after the requirement date, so the screens
  // and records that read it keep working. REQUIRED_BY_DAYS is where to change that.
  const requiredByDate = requirementDate ? addDaysToDateKey(requirementDate, REQUIRED_BY_DAYS) : '';

  // State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Photo upload with client compression & timestamp watermark
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsCompressing(true);
      const selectedSite = sites.find((s) => s.id === siteId);
      const compressedDataUrl = await compressAndWatermarkImage(
        file,
        selectedSite?.code || 'Amar Infra'
      );
      const cloudOrLocalUrl = await uploadDocumentToCloud(compressedDataUrl, {
        fileName: `indent-${selectedSite?.code || 'site'}.jpg`,
        folder: 'indent-slips',
      });
      setMediaUrl(cloudOrLocalUrl);
      setInputMode('photo');
      setErrorMsg('');
    } catch (err) {
      console.error('Image compression failed:', err);
      setErrorMsg('Failed to process image. Please try another image.');
    } finally {
      setIsCompressing(false);
    }
  };

  // Voice recording simulation
  const toggleVoiceRecording = () => {
    if (isRecordingVoice) {
      setIsRecordingVoice(false);
      const catSummary = Array.from(new Set(lineItems.map((i) => i.category))).join(', ');
      setVoiceTranscript(
        `Voice note recorded (${voiceSeconds}s): Requisition package for ${catSummary} needed at site urgently.`
      );
      setInputMode('voice');
    } else {
      setIsRecordingVoice(true);
      setVoiceSeconds(0);
      const interval = setInterval(() => {
        setVoiceSeconds((prev) => {
          if (prev >= 15) {
            clearInterval(interval);
            setIsRecordingVoice(false);
            const catSummary = Array.from(new Set(lineItems.map((i) => i.category))).join(', ');
            setVoiceTranscript(
              `Voice note recorded (15s): Requisition package for ${catSummary} confirmed for site delivery.`
            );
            return 15;
          }
          return prev + 1;
        });
      }, 1000);
    }
  };

  // The box that stopped the save turns red and takes the focus (Karan, 15 Dec: as on Create PO)
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const fail = (message: string, field?: string) => {
    setErrorMsg(message);
    setInvalidField(field ?? null);
    setWatched([]);
    if (field && typeof document !== 'undefined') {
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-field="${field}"]`);
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el?.focus({ preventScroll: true });
      });
    }
  };
  // Editing takes the red off again
  const [watched, setWatched] = useState<unknown[]>([]);
  const now = [lineItems, siteId, requirementDate, purchasePersonId];
  if (invalidField && now.some((v, i) => v !== watched[i])) {
    if (watched.length) setInvalidField(null);
    setWatched(now);
  }
  const invalidProps = (field: string) => ({ 'data-field': field, 'aria-invalid': invalidField === field ? true : undefined });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInvalidField(null);

    const hasPhoto = Boolean(mediaUrl);
    const populatedItems = photoOnly
      ? []
      : lineItems.filter((it) => it.item_name.trim().length > 0 && it.quantity > 0);
    const effectiveItems = hasPhoto ? populatedItems : lineItems;

    if (!purchasePerson) {
      fail(persons.length === 0 ? 'No purchase person has an account yet: ask the Director to add the Purchase Heads.' : 'Please select the purchase person.', 'person');
      return;
    }

    if (photoOnly && !hasPhoto) {
      setErrorMsg('Please attach a photo of the requirement slip.');
      return;
    }

    const dateIssue = requirementDateProblem(requirementDate, allowPastDates);
    if (dateIssue) {
      fail(dateIssue, 'date');
      return;
    }

    if (!hasPhoto && inputMode === 'photo' && populatedItems.length === 0) {
      setErrorMsg('Please upload the slip photo, or fill in the Indent Sheet.');
      return;
    }

    if (!hasPhoto) {
      if (lineItems.length === 0) {
        setErrorMsg('Please add at least one material item or upload a slip photo.');
        return;
      }

      // Validate that each item has name and positive quantity
      for (let i = 0; i < lineItems.length; i++) {
        const it = lineItems[i];
        if (!it.item_name.trim()) {
          fail(`Please specify a material name / grade for item #${i + 1}.`, `name-${it.id}`);
          return;
        }
        const qty = it.quantity;
        if (qty <= 0) {
          fail(`Please specify a valid quantity for item #${i + 1} (${it.item_name}).`, `qty-${it.id}`);
          return;
        }
      }
    }

    // Anything else the boxes themselves refuse (a half-typed date, an empty unit): the first one turns red and says why
    const form = e.currentTarget as HTMLFormElement;
    const badBox = Array.from(form.elements).find(
      (el): el is HTMLInputElement => el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? !el.checkValidity() : false
    );
    if (badBox) {
      badBox.setAttribute('aria-invalid', 'true');
      badBox.addEventListener('input', () => badBox.removeAttribute('aria-invalid'), { once: true });
      setErrorMsg(badBox.validationMessage || 'Fill in the box marked red.');
      badBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
      badBox.focus({ preventScroll: true });
      return;
    }

    let finalSiteId = siteId;
    let finalSiteName = '';

    if (isNewSiteMode) {
      if (!newSiteName.trim() || !newSiteCode.trim()) {
        setErrorMsg('Please specify the new project name and short 3-4 letter code.');
        return;
      }

      const cleanCode = newSiteCode.trim().toUpperCase();
      if (cleanCode.length > 5) {
        setErrorMsg('Site code should be 3-4 letters (e.g. BHP, JGD).');
        return;
      }

      // Add the new site immediately with approval_status: 'Pending' (autoApprove: false)
      const createdSite = dbStore.addSite(
        {
          name: newSiteName.trim(),
          code: cleanCode,
          state: newSiteState,
          address: newSiteAddress.trim() || `${newSiteName.trim()}, ${newSiteState}`,
          incharge_name: currentUser.name,
          incharge_phone: currentUser.phone,
          allocated_budget: newSiteBudget,
          spent_amount: 0,
          active: false,
        },
        currentUser.name,
        currentUser.role,
        false // Quarantined until Director approval
      );

      finalSiteId = createdSite.id;
      finalSiteName = `${createdSite.name} (Pending Site Approval)`;
      setCustomSuccessTitle('Requirement & New Site Registered!');
      setCustomSuccessDesc(
        `Requirement package with ${lineItems.length} items created against new site "${createdSite.name}". Director Amar Agarwal has received a priority notification to approve & activate the site.`
      );
    } else {
      if (!siteId) {
        fail('Please select a site.', 'site');
        return;
      }

      const selectedSite = sites.find((s) => s.id === siteId);
      if (!selectedSite) {
        setErrorMsg('Please select a valid site.');
        return;
      }
      finalSiteName = selectedSite.name;
      setCustomSuccessTitle('');
      setCustomSuccessDesc('');
    }

    setIsSubmitting(true);

    // A slip photo with no typed lines has no material: it is picked on the PO
    const uniqueCategories = Array.from(new Set(effectiveItems.map((i) => i.category)));
    const summaryCategory = uniqueCategories.join(', ');
    const steelItems = effectiveItems.filter((i) => i.category === 'Steel');
    const primaryNonSteel = effectiveItems.find((i) => i.category !== 'Steel');
    const selectedPM = projectManagers.find((pm) => pm.id === selectedPMId);

    // Compute aggregated steel_details for backwards compatibility with any component checking it
    const aggregatedSteel: SteelQuantities | undefined =
      steelItems.length > 0
        ? {
            tmt_10mm: steelItems.filter((i) => i.item_name.includes('10mm')).reduce((s, i) => s + i.quantity, 0),
            tmt_12mm: steelItems.filter((i) => i.item_name.includes('12mm')).reduce((s, i) => s + i.quantity, 0),
            tmt_16mm: steelItems.filter((i) => i.item_name.includes('16mm')).reduce((s, i) => s + i.quantity, 0),
            tmt_20mm: steelItems.filter((i) => i.item_name.includes('20mm')).reduce((s, i) => s + i.quantity, 0),
            total_ton: steelItems.reduce((s, i) => s + i.quantity, 0),
          }
        : undefined;

    const payload = {
      site_id: finalSiteId,
      site_name: finalSiteName,
      project_manager_id: selectedPMId,
      project_manager_name: selectedPM?.name || 'Assigned Project Manager',
      item_category: summaryCategory,
      categories: uniqueCategories,
      purchase_person_id: purchasePerson.id,
      purchase_person_name: purchasePerson.name,
      items: effectiveItems.map((it) => ({
        id: it.id,
        category: it.category,
        item_name: it.item_name || `${it.category} Material`,
        quantity: it.quantity,
        unit: it.unit,
        specs_or_description: it.specs_or_description,
        ...(purchasePersonId === TD_PERSON_ID && it.for_vehicle_id ? { for_vehicle_id: it.for_vehicle_id, for_vehicle_number: it.for_vehicle_number } : {}),
      })),
      input_mode: photoOnly ? 'photo' : inputMode,
      steel_details: aggregatedSteel,
      item_details: primaryNonSteel
        ? {
            item_name: primaryNonSteel.item_name,
            quantity: primaryNonSteel.quantity,
            unit: primaryNonSteel.unit,
            description: primaryNonSteel.specs_or_description,
          }
        : undefined,
      media_url: mediaUrl || undefined,
      voice_transcript: voiceTranscript || undefined,
      priority,
      required_by_date: requiredByDate,
      requirement_date: requirementDate,
      requested_by_id: currentUser.id,
      requested_by_name: currentUser.name,
      requested_by_phone: currentUser.phone,
      status: 'Submitted' as const,
    };

    try {
      if (!offlineSyncManager.isOnline()) {
        // Create the requirement locally right away and queue only the remote sync.
        dbStore.createRequirement({ ...payload, is_offline_pending: true }, currentUser.role);
        offlineSyncManager.enqueue('CREATE_REQUIREMENT', payload);
        playChime('success');
        setIsSuccess(true);
      } else {
        dbStore.createRequirement(payload, currentUser.role);
        playChime('success');
        try {
          confetti({
            particleCount: 60,
            spread: 70,
            origin: { y: 0.7 },
          });
        } catch {
          // ignore
        }
        setIsSuccess(true);
      }

      setTimeout(() => {
        setIsSuccess(false);
        if (onSuccess) onSuccess();
      }, 1800);
    } catch (err) {
      console.error(err);
      setErrorMsg('Error submitting requirement.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const purchasePersonField = (
    <div>
      <label
        htmlFor="requirement-purchase-person"
        className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 mb-1"
      >
        <Boxes className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
        <span>Purchase person *</span>
      </label>
      <select
        id="requirement-purchase-person"
        {...invalidProps('person')}
        value={purchasePersonId}
        disabled={forTransportDept}
        title={forTransportDept ? 'A requirement at Transport Dept goes to the Transport Department' : undefined}
        onChange={(e) => {
          setPurchasePersonId(e.target.value);
          setErrorMsg('');
        }}
        className={`w-full h-9 rounded-xl bg-white dark:bg-slate-900 border px-2.5 text-xs font-semibold focus:outline-none focus:border-teal-500 ${
          purchasePersonId
            ? 'border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
            : 'border-amber-400 dark:border-amber-500/60 text-slate-500 dark:text-slate-400'
        }`}
        required
      >
        <option value="" disabled>
          Select person
        </option>
        {persons.map((person) => (
          <option key={person.id} value={person.id} className="text-slate-900 dark:text-slate-100">
            {person.name}
          </option>
        ))}
      </select>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        {persons.length === 0 ? 'No purchase person has an account yet.' : 'Who buys it. The material is picked on the PO.'}
      </p>
    </div>
  );

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 sm:p-6 pb-6 sm:pb-8 shadow-xl relative overflow-hidden transition-colors mb-12 sm:mb-16">
      {/* Success Micro-animation Overlay */}
      {isSuccess && (
        <div className="absolute inset-0 bg-white/95 dark:bg-slate-950/95 z-30 flex flex-col items-center justify-center p-6 text-center animate-in fade-in zoom-in duration-300">
          <div className="w-16 h-16 rounded-full bg-emerald-500/20 border-2 border-emerald-500 flex items-center justify-center text-emerald-600 dark:text-emerald-400 mb-3 animate-bounce">
            <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
          </div>
          <h3 className="text-xl font-black text-slate-900 dark:text-slate-100">
            {customSuccessTitle || t('req_success_title')}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mt-1.5 leading-relaxed">
            {customSuccessDesc || t('req_success_desc')}
          </p>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-600/10 border border-teal-600/20 flex items-center justify-center text-teal-600 dark:text-teal-400">
            <HardHat className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
              New Material Requisition
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Material request for a site
            </p>
          </div>
        </div>

        {/* Priority Toggle */}
        <div className="flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => setPriority('normal')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
              priority === 'normal'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            {t('normal')}
          </button>
          <button
            type="button"
            onClick={() => setPriority('urgent')}
            className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
              priority === 'urgent'
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25 shadow-xs'
                : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            {t('urgent')}
          </button>
        </div>
      </div>

      {/* Persistent 6-Step Workflow Stepper (Compact) */}
      <div className="my-3">
        <WorkflowStepper currentStep="requirement" compact={true} />
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Unified Project Context Strip */}
        {isNewSiteMode ? (
          /* NON-BLOCKING INLINE NEW SITE BUILDER */
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/40 space-y-3.5 animate-in fade-in duration-200">
            <div className="flex items-center justify-between border-b border-amber-500/20 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center font-bold">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-black text-xs text-amber-700 dark:text-amber-300">
                      Adding a new site and its request
                    </h4>
                    <span className="text-xs font-black px-1.5 py-0.5 rounded bg-amber-500 text-slate-950">
                      Non-Blocking Flow
                    </span>
                  </div>
                  <p className="text-xs text-amber-600/90 dark:text-amber-400/80">
                    Requirement will be recorded immediately. Real-time notification sent to Director Amar Agarwal.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsNewSiteMode(false)}
                className="text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white px-2.5 py-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
              >
                ✕ Cancel & Select Existing
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  New Project / Site Name *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Bastar Highway Package 4, Bhilai Factory"
                  value={newSiteName}
                  onChange={(e) => setNewSiteName(e.target.value)}
                  className="w-full h-10 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500 font-semibold placeholder-slate-400"
                  required={isNewSiteMode}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Site Code (3-4 Letters) *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. BHP"
                    maxLength={5}
                    value={newSiteCode}
                    onChange={(e) => setNewSiteCode(e.target.value.toUpperCase())}
                    className="w-full h-10 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 text-xs font-mono font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500 placeholder-slate-400"
                    required={isNewSiteMode}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    State *
                  </label>
                  <select
                    value={newSiteState}
                    onChange={(e) => setNewSiteState(e.target.value)}
                    className="w-full h-10 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500 font-semibold"
                  >
                    <option value="Chhattisgarh">Chhattisgarh</option>
                    <option value="Jharkhand">Jharkhand</option>
                    <option value="Madhya Pradesh">Madhya Pradesh</option>
                    <option value="Maharashtra">Maharashtra</option>
                    <option value="Odisha">Odisha</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {purchasePersonField}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                Location / Landmark
              </label>
              <input
                type="text"
                placeholder="e.g. NH-30 KM 114 to 148, Near Jagdalpur Toll Plaza"
                value={newSiteAddress}
                onChange={(e) => setNewSiteAddress(e.target.value)}
                className="w-full h-10 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500 placeholder-slate-400"
              />
            </div>
            </div>
          </div>
        ) : (
          /* COMPACT 3-COLUMN METADATA BAR */
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Site Selector */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>{t('select_site')} *</span>
                </label>
                {currentUser.role === 'director' && (
                  <button
                    type="button"
                    onClick={() => setIsNewSiteMode(true)}
                    className="text-xs font-bold text-teal-600 dark:text-teal-400 hover:underline flex items-center gap-0.5"
                    title="Add a new site (Director only)"
                  >
                    <Plus className="w-3 h-3" />
                    <span>New Site</span>
                  </button>
                )}
              </div>
              <select
                value={siteIsPicked ? siteId : ''}
                onChange={(e) => {
                  if (e.target.value === '__NEW_SITE__') {
                    setIsNewSiteMode(true);
                  } else {
                    const newId = e.target.value;
                    setSiteId(newId);
                    const matchingPMId = findMatchingPMForSite(sites, projectManagers, newId);
                    if (matchingPMId) {
                      setSelectedPMId(matchingPMId);
                    }
                  }
                }}
                className="w-full h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:border-teal-500"
                required={!isNewSiteMode}
                data-testid="requirement-site-select"
                {...invalidProps('site')}
              >
                {!siteIsPicked && (
                  <option value="" disabled>
                    Select site…
                  </option>
                )}
                {/* "+ Add" comes first (Changes.pdf point 6). Only the Director creates a site: dbStore.addSite refuses anyone else */}
                {currentUser.role === 'director' && (
                  <option value="__NEW_SITE__" className="text-amber-600 font-bold">
                    + Add a new site...
                  </option>
                )}
                {sortAZ(sites, (s) => `${s.code} - ${s.name}`).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} - {s.name} ({s.state})
                  </option>
                ))}
              </select>
            </div>

            {purchasePersonField}

            {/* Project Manager Selector */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <HardHat className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>Project Manager *</span>
                </label>
                <span className="text-xs font-bold text-teal-600 dark:text-teal-400 bg-teal-500/10 px-1.5 py-0.2 rounded">
                  Required
                </span>
              </div>
              <select
                value={selectedPMId}
                onChange={(e) => setSelectedPMId(e.target.value)}
                className="w-full h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500 font-semibold"
                required
              >
                {sortAZ(projectManagers, (pm) => pm.name).map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.name} {pm.phone ? `(${clean10DigitPhone(pm.phone)})` : ''}
                  </option>
                ))}
              </select>
              {(() => {
                const curSite = sites.find((s) => s.id === siteId);
                if (curSite && curSite.incharge_name) {
                  return (
                    <div className="flex items-center gap-1 mt-1 text-xs text-teal-700 dark:text-teal-300 font-semibold bg-teal-500/10 px-2 py-0.5 rounded-lg border border-teal-500/20">
                      <CheckCircle2 className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" />
                      <span className="truncate">
                        Contact Person: <strong>{curSite.incharge_name}</strong> {curSite.incharge_phone ? `(${clean10DigitPhone(curSite.incharge_phone)})` : ''}
                      </span>
                    </div>
                  );
                }
                return null;
              })()}
            </div>

            {/* Requirement date: within the current month, or any past day when the Director allows it */}
            <div>
              <label htmlFor="requirement-date" className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">
                {t('requirement_date')} *
              </label>
              <DateField
                id="requirement-date"
                {...invalidProps('date')}
                value={requirementDate}
                min={dateWindow.min}
                max={dateWindow.max}
                onChange={setRequirementDate}
                className="w-full h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500 font-semibold"
                required
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {dateWindow.min ? `${formatDate(dateWindow.min)} to today` : 'Any day up to today'}
              </p>
            </div>

          </div>
        )}

        {/* WORKSPACE MODE TABS (Slip Photo / Indent Sheet / Voice Note); Site Engineers only attach the slip */}
        {!photoOnly && (
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setInputMode('photo')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all min-h-[36px] ${
              inputMode === 'photo'
                ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm border border-slate-200 dark:border-slate-800'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Camera className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>Slip Photo {mediaUrl ? '✓' : ''}</span>
          </button>

          <button
            type="button"
            onClick={() => setInputMode('typed')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all min-h-[36px] ${
              inputMode === 'typed'
                ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm border border-slate-200 dark:border-slate-800'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <TableIcon className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>Indent Sheet ({lineItems.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setInputMode('voice')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all min-h-[36px] ${
              inputMode === 'voice'
                ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-sm border border-slate-200 dark:border-slate-800'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Mic className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>Voice Note {voiceTranscript ? '✓' : ''}</span>
          </button>
        </div>
        )}

        {/* WORKSPACE VIEW: TABULAR INDENT SHEET */}
        {!photoOnly && inputMode === 'typed' && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Line Items ({lineItems.length})
              </span>
              <span className="text-slate-400 text-xs">•</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Specify material and quantities
              </span>
            </div>

            {/* Quick 1-Click Package Templates */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-bold text-slate-400">
                Templates:
              </span>
              <button
                type="button"
                onClick={() => handleLoadPackageTemplate('culvert')}
                className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg px-2.5 py-1 transition-colors"
                title="Loads Steel + Cement + Gitti + Sand for Box Culvert"
              >
                Culvert Pour
              </button>
              <button
                type="button"
                onClick={() => handleLoadPackageTemplate('concrete')}
                className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg px-2.5 py-1 transition-colors"
                title="Loads Cement + Gitti + Superplasticizer for Deck Slab"
              >
                Concrete Deck
              </button>
              <button
                type="button"
                onClick={() => handleLoadPackageTemplate('fuel')}
                className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg px-2.5 py-1 transition-colors"
                title="Loads Diesel + Hydraulic Oil + Maintenance Spares"
              >
                Fuel &amp; Spares
              </button>
            </div>
          </div>

          {/* TABLE CONTAINER */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs min-w-[820px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 text-slate-600 dark:text-slate-300 font-bold text-xs">
                    <th className="py-3 px-3 text-center w-10">#</th>
                    <th className="py-3 px-3 min-w-[190px]">Material Category *</th>
                    <th className="py-3 px-3 min-w-[210px]">Item Description / Grade *</th>
                    <th className="py-3 px-3 min-w-[140px]">Quantity *</th>
                    <th className="py-3 px-3 min-w-[90px]">Unit *</th>
                    <th className="py-3 px-3 min-w-[190px]">Application / Remarks</th>
                    <th className="py-3 px-3 min-w-[160px]">Designated Purchaser</th>
                    <th className="py-3 px-3 text-center w-12">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {lineItems.map((item, index) => {
                    const isSteelItem = item.category === 'Steel';
                    const lead = dbStore.getResponsiblePurchaseHead(item.category) || 'Procurement Team';

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors group">
                        {/* S.No */}
                        <td className="py-2.5 px-3 text-center align-middle">
                          <span className="w-6 h-6 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold flex items-center justify-center text-xs mx-auto">
                            {index + 1}
                          </span>
                        </td>

                        {/* Material Category */}
                        <td className="py-2.5 px-3 align-middle">
                          <select
                            value={item.category}
                            onChange={(e) => handleUpdateLineItem(item.id, { category: e.target.value })}
                            className="w-full h-9 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2.5 text-xs font-bold text-teal-600 dark:text-teal-400 focus:outline-none focus:border-teal-500 transition-colors"
                          >
                            {!materialTypeFor(item.category) && (
                              <option value={item.category} className="text-slate-900 dark:text-slate-100 font-medium">
                                {item.category}
                              </option>
                            )}
                            {MATERIAL_TYPES_AZ.map((type) => (
                              <option key={type.category} value={type.category} className="text-slate-900 dark:text-slate-100 font-medium">
                                {type.unitVaries ? type.label : `${type.label} (${type.unit})`}
                              </option>
                            ))}
                          </select>
                        </td>

                        {/* Item Description / Grade (Size of steel comes here, with separate line entry for each mm) */}
                        <td className="py-2.5 px-3 align-middle">
                          {isSteelItem ? (
                            <div className="space-y-1">
                              <input
                                type="text"
                                value={item.item_name}
                                onChange={(e) => handleUpdateLineItem(item.id, { item_name: e.target.value })}
                                placeholder="e.g. TMT 16mm, TMT 12mm"
                                {...invalidProps(`name-${item.id}`)}
                                list={`steel-sizes-${item.id}`}
                                className="w-full h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2 text-xs text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:border-teal-500 transition-colors"
                                required
                              />
                              <datalist id={`steel-sizes-${item.id}`}>
                                {STANDARD_STEEL_SIZES.map((sz) => (
                                  <option key={sz} value={`TMT ${sz}`} />
                                ))}
                              </datalist>
                              {/* 1-Click Diameter Chips for this row */}
                              <div className="flex items-center gap-1 flex-wrap">
                                {STANDARD_STEEL_SIZES.map((sz) => (
                                  <button
                                    key={sz}
                                    type="button"
                                    onClick={() => handleUpdateLineItem(item.id, { item_name: `TMT ${sz}` })}
                                    className={`px-1.5 py-0.2 rounded text-xs font-bold transition-all ${
                                      item.item_name.includes(sz)
                                        ? 'bg-teal-600 text-white'
                                        : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {sz}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <>
                              <input
                                type="text"
                                value={item.item_name}
                                onChange={(e) => handleUpdateLineItem(item.id, { item_name: e.target.value })}
                                list={`item-names-${item.id}`}
                                placeholder="e.g. OPC 53 Grade, Aggregate 20mm"
                                {...invalidProps(`name-${item.id}`)}
                                className="w-full h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2 text-xs text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:border-teal-500 placeholder-slate-400 dark:placeholder-slate-500 transition-colors"
                                required
                              />
                              {/* The item list's names, so a line joins that item's stock and starts with its unit */}
                              <datalist id={`item-names-${item.id}`}>
                                {itemSuggestionsFor(item.item_name, itemNameSuggestions(item.category, itemsMaster, [])).map((name) => (
                                  <option key={name} value={name} />
                                ))}
                              </datalist>
                            </>
                          )}
                        </td>

                        {/* Quantity */}
                        <td className="py-2.5 px-3 align-middle">
                          <NumberField
                            decimals={3}
                            value={item.quantity}
                            onValueChange={(v) => handleUpdateLineItem(item.id, { quantity: v ?? 0 })}
                            aria-label={`${item.item_name || 'Item'} quantity`}
                            {...invalidProps(`qty-${item.id}`)}
                            placeholder="0.00"
                            className="w-full h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2 text-xs font-bold text-slate-900 dark:text-slate-100 text-right focus:outline-none focus:border-teal-500 placeholder-slate-400 dark:placeholder-slate-600 transition-colors"
                            required
                          />
                        </td>

                        {/* Unit */}
                        <td className="py-2.5 px-3 align-middle">
                          <input
                            type="text"
                            value={item.unit}
                            onChange={(e) => handleUpdateLineItem(item.id, { unit: e.target.value, unitTyped: e.target.value.trim() !== '', unitFromItem: false })}
                            placeholder="Unit"
                            className="w-full h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2 text-xs font-medium text-slate-900 dark:text-slate-100 text-center focus:outline-none focus:border-teal-500 transition-colors"
                            required
                          />
                        </td>

                        {/* Application / Remarks */}
                        <td className="py-2.5 px-3 align-middle">
                          <input
                            type="text"
                            value={item.specs_or_description || ''}
                            onChange={(e) => handleUpdateLineItem(item.id, { specs_or_description: e.target.value })}
                            placeholder="Where it is used, purpose..."
                            className="w-full h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-teal-500 transition-colors"
                          />
                          {/* A T.D line names the vehicle it is for, from the fleet (client 15 Dec, item 3) */}
                          {purchasePersonId === TD_PERSON_ID && hasFleet && (
                            <div className="mt-1" data-testid="req-line-vehicle">
                              <VehiclePicker
                                value={item.vehicleText ?? item.for_vehicle_number ?? ''}
                                onType={(t) => handleUpdateLineItem(item.id, { vehicleText: t, for_vehicle_id: undefined, for_vehicle_number: undefined })}
                                onPick={(v) => handleUpdateLineItem(item.id, { vehicleText: v.number, for_vehicle_id: v.id, for_vehicle_number: v.number })}
                                actor={currentUser}
                                ariaLabel={`Vehicle ${item.item_name || 'this line'} is for`}
                                inputClassName="w-full h-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 px-2.5 text-xs font-mono uppercase"
                              />
                            </div>
                          )}
                        </td>

                        {/* Purchase Lead */}
                        <td className="py-2.5 px-3 align-middle">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/25 whitespace-nowrap">
                            <ShieldCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                            <span className="truncate max-w-[130px]">{lead}</span>
                          </span>
                        </td>

                        {/* Action */}
                        <td className="py-2.5 px-3 text-center align-middle">
                          <button
                            type="button"
                            onClick={() => handleRemoveLineItem(item.id)}
                            className="p-2 rounded-xl transition-colors text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10"
                            title={lineItems.length <= 1 ? 'Reset row' : 'Remove row'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Table Footer Controls */}
            <div className="p-3 bg-slate-50/80 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleAddLineItem()}
                  className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1 transition-all active:scale-95 shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Line</span>
                </button>

                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 hidden sm:block" />

                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                    + Steel TMT:
                  </span>
                  {STANDARD_STEEL_SIZES.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => handleAddSteelSize(sz)}
                      className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 hover:bg-teal-50 dark:hover:bg-slate-800 text-teal-700 dark:text-teal-300 border border-slate-200 dark:border-slate-800 text-xs font-semibold transition-all active:scale-95"
                    >
                      +{sz}
                    </button>
                  ))}
                </div>

                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 hidden sm:block" />

                <div className="flex items-center gap-1 flex-wrap">
                  {['Cement', 'Diesel', 'Gitti', 'Sand'].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleAddLineItem(cat)}
                      className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 text-xs font-medium transition-colors"
                    >
                      +{cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-400 font-medium ml-auto">
                Total: <strong className="text-slate-900 dark:text-slate-100">{lineItems.length}</strong> items
              </div>
            </div>
          </div>
        </div>
        )}

        {/* WORKSPACE VIEW: PHOTO SLIP CAPTURE & UPLOAD */}
        {(photoOnly || inputMode === 'photo') && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3 animate-in fade-in duration-200">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span>Physical Site Slip / Handwritten Indent Photo{photoOnly ? ' *' : ''}</span>
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {photoOnly
                    ? 'Photograph the requirement slip. It goes to the purchase person picked above.'
                    : `${t('photo_hint')} Table entry is optional when a slip photo is uploaded.`}
                </p>
              </div>
              {mediaUrl && (
                <button
                  type="button"
                  onClick={() => setMediaUrl('')}
                  className="text-xs text-rose-500 hover:text-rose-600 font-bold"
                >
                  Remove Slip ✕
                </button>
              )}
            </div>

            <label className="block cursor-pointer">
              <div className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 dark:hover:border-teal-400 rounded-2xl p-6 text-center transition-all bg-white dark:bg-slate-900 flex flex-col items-center justify-center gap-2 text-xs text-slate-700 dark:text-slate-300 min-h-[140px]">
                {isCompressing ? (
                  <Loader2 className="w-8 h-8 animate-spin text-teal-600" />
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center">
                    <Upload className="w-6 h-6" />
                  </div>
                )}
                <span className="font-bold text-slate-800 dark:text-slate-200 text-sm">
                  {isCompressing ? 'Compressing & stamping GPS metadata...' : 'Take Camera Photo or Select Site Slip'}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Accepts JPG, PNG, WEBP (auto-scaled for low-bandwidth sites)
                </span>
              </div>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoUpload}
                className="hidden"
              />
            </label>

            {mediaUrl && (
              <div className="mt-2 space-y-1.5">
                {/* The whole photo, not cropped at the box's height; a tap or "Preview" opens it full screen with zoom
                    before the requirement is sent (client 11 Dec, item 4) */}
                <button
                  type="button"
                  onClick={previewPhoto}
                  aria-label="Preview the photo full screen"
                  className="block w-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-black/40"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={mediaUrl} alt="Site Slip Preview" className="w-full max-h-72 object-contain mx-auto" />
                </button>
                <button
                  type="button"
                  onClick={previewPhoto}
                  data-testid="requirement-photo-preview"
                  className="px-3 py-1.5 rounded-lg text-xs font-bold text-teal-700 dark:text-teal-300 bg-teal-500/10 border border-teal-500/30 hover:bg-teal-500/20 flex items-center gap-1.5"
                >
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Preview full screen
                </button>
              </div>
            )}
          </div>
        )}

        {/* WORKSPACE VIEW: VOICE RECORDING NOTE */}
        {!photoOnly && inputMode === 'voice' && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3 animate-in fade-in duration-200">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Mic className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span>Spoken Indent Voice Memo</span>
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('voice_hint')} (e.g. &quot;Send 60 tons 16mm rebar to Kodwa bridge urgently by Friday&quot;)
                </p>
              </div>
              {isRecordingVoice && (
                <span className="text-xs text-rose-600 dark:text-rose-400 font-mono font-bold animate-pulse flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping" />
                  REC: {voiceSeconds}s
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={toggleVoiceRecording}
              className={`w-full py-4 px-4 rounded-2xl text-xs font-black flex items-center justify-center gap-2.5 transition-all min-h-[50px] shadow-sm ${
                isRecordingVoice
                  ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse'
                  : 'bg-teal-600 hover:bg-teal-500 text-white'
              }`}
            >
              {isRecordingVoice ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  <span>{t('voice_stop')} ({voiceSeconds}s)</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>{voiceTranscript ? 'Re-record Spoken Memo' : t('voice_start')}</span>
                </>
              )}
            </button>

            {voiceTranscript && (
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-300 flex items-start gap-2">
                <Volume2 className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="text-xs font-bold text-slate-400 block">
                    Recorded Audio Transcript:
                  </span>
                  <span className="italic font-medium">&quot;{voiceTranscript}&quot;</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Clean Executive Bottom Action Bar */}
        <div className="mt-4 bg-slate-50/90 dark:bg-slate-950/70 p-3.5 sm:p-4 -mx-4 sm:-mx-6 -mb-6 sm:-mb-8 px-4 sm:px-6 border-t border-slate-200 dark:border-slate-800 rounded-b-3xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="w-2 h-2 rounded-full bg-teal-500" />
            <span>
              Requester: <strong className="text-slate-900 dark:text-slate-100">{currentUser.name}</strong> ({currentUser.role})
            </span>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || isCompressing}
            className="w-full sm:w-auto px-6 py-3 rounded-xl bg-teal-600 hover:bg-teal-500 active:scale-[0.98] text-white font-black text-xs shadow-md shadow-teal-600/20 transition-all flex items-center justify-center gap-2 min-h-[44px]"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{t('submitting')}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 stroke-[2.5]" />
                <span>
                  {photoOnly
                    ? 'Submit Requirement →'
                    : mediaUrl && !lineItems.some((it) => it.quantity > 0)
                    ? 'Submit Requirement with Slip Photo →'
                    : `Submit Requisition Package (${lineItems.length} ${lineItems.length === 1 ? 'Line' : 'Lines'}) →`}
                </span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Propose a new site */}
      {showProposeModal && (
        <div className="fixed inset-0 z-60 bg-black/60 dark:bg-black/85 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 sm:p-5 overflow-y-auto max-h-[92vh] space-y-4 text-slate-900 dark:text-slate-100 text-xs">
            {/* Mobile Drag Bar */}
            <div className="w-12 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-1 mb-1 sm:hidden shrink-0" />

            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    Propose a new site
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Submit a new package/location to Admin (Director Amar Agarwal)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowProposeModal(false)}
                className="p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Success message */}
            {propSuccessMsg && (
              <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-start gap-2 font-semibold animate-pulse">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{propSuccessMsg}</span>
              </div>
            )}

            {/* Error message */}
            {propErrorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center gap-2 font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{propErrorMsg}</span>
              </div>
            )}

            {/* Emergency Guidance Banner */}
            <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-400">
                <Info className="w-4 h-4 shrink-0" />
                <span>What happens when you propose a new site?</span>
              </div>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                A new site needs a cost centre and the Director&apos;s sign-off. Your proposal goes straight to <strong>Director Amar Agarwal&apos;s</strong> pending approvals queue.
              </p>
              <div className="pt-1.5 border-t border-amber-500/20 text-amber-800 dark:text-amber-300/90 text-xs">
                <strong className="text-amber-700 dark:text-amber-400">🚨 Critical Site Breakdown / Emergency?</strong> If material is needed urgently before admin setup, select the nearest active site, mark the requirement as <strong>Urgent 🔥</strong>, and say where the material is needed in your description or voice note.
              </div>
            </div>

            {/* Form */}
            <form onSubmit={handleProposeSiteSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Project / Site Name *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Jharsuguda Bypass, Bhilai Factory"
                  value={propSiteName}
                  onChange={(e) => setPropSiteName(e.target.value)}
                  className="w-full h-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500 placeholder-slate-400"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Site Code (3-4 Letters) *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. BHP, JGD"
                    value={propSiteCode}
                    onChange={(e) => setPropSiteCode(e.target.value.toUpperCase())}
                    maxLength={5}
                    className="w-full h-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500 font-bold placeholder-slate-400"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    State *
                  </label>
                  <select
                    value={propSiteState}
                    onChange={(e) => setPropSiteState(e.target.value)}
                    className="w-full h-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value="Chhattisgarh">Chhattisgarh</option>
                    <option value="Jharkhand">Jharkhand</option>
                    <option value="Madhya Pradesh">Madhya Pradesh</option>
                    <option value="Maharashtra">Maharashtra</option>
                    <option value="Odisha">Odisha</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Location / Landmark
                </label>
                <input
                  type="text"
                  placeholder="e.g. NH-30 KM 114 to 148, Near Jagdalpur Toll Plaza"
                  value={propAddress}
                  onChange={(e) => setPropAddress(e.target.value)}
                  className="w-full h-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500 placeholder-slate-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Site Incharge (You)
                  </label>
                  <input
                    type="text"
                    value={currentUser.name}
                    disabled
                    className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3 text-xs text-slate-500 dark:text-slate-400 font-semibold cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Estimated Budget (₹)
                  </label>
                  <NumberField
                    decimals={2}
                    value={propBudget}
                    onValueChange={(v) => setPropBudget(v ?? 0)}
                    aria-label="Estimated budget in rupees"
                    className="w-full h-10 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowProposeModal(false)}
                  className="px-4 py-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white font-bold text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-all shadow flex items-center gap-1.5"
                >
                  <Building2 className="w-4 h-4" />
                  <span>Submit Proposal to Director</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
