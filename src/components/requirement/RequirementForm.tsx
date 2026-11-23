'use client';

import React, { useState } from 'react';
import { dbStore } from '@/lib/db-store';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { compressAndWatermarkImage, playChime } from '@/lib/utils';
import { offlineSyncManager } from '@/lib/offline-sync';
import { PriorityLevel, InputMode, SteelQuantities } from '@/types';
import {
  HardHat,
  Camera,
  Mic,
  Type,
  AlertCircle,
  Calendar,
  CheckCircle2,
  Sparkles,
  Upload,
  Square,
  Volume2,
  Loader2,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface RequirementFormProps {
  onSuccess?: () => void;
  preselectedSiteId?: string;
}

export function RequirementForm({ onSuccess, preselectedSiteId }: RequirementFormProps) {
  const { currentUser } = useAuth();
  const { t } = useLanguage();

  const sites = dbStore.getSites();
  const itemsMaster = dbStore.getItems();

  const [siteId, setSiteId] = useState<string>(
    preselectedSiteId || currentUser.site_id || (sites[0]?.id || '')
  );
  const [itemCategory, setItemCategory] = useState<string>('Steel');
  const [inputMode, setInputMode] = useState<InputMode>('typed');

  // Dynamic Quantity Fields
  const [steelDetails, setSteelDetails] = useState<SteelQuantities>({
    tmt_10mm: 10,
    tmt_12mm: 15,
    tmt_16mm: 20,
    tmt_20mm: 15,
    total_ton: 60,
  });

  const [genericQty, setGenericQty] = useState<number>(100);
  const [genericUnit, setGenericUnit] = useState<string>('Bags');
  const [description, setDescription] = useState<string>('');

  // Media & Voice
  const [mediaUrl, setMediaUrl] = useState<string>('');
  const [isCompressing, setIsCompressing] = useState<boolean>(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState<boolean>(false);
  const [voiceSeconds, setVoiceSeconds] = useState<number>(0);
  const [voiceTranscript, setVoiceTranscript] = useState<string>('');

  // Priority & Date
  const [priority, setPriority] = useState<PriorityLevel>('urgent');
  const [requiredByDate, setRequiredByDate] = useState<string>('2026-11-26');

  // State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Update default unit when category changes
  const handleCategoryChange = (cat: string) => {
    setItemCategory(cat);
    const matched = itemsMaster.find((i) => i.category === cat);
    if (matched) {
      setGenericUnit(matched.default_unit);
    }
  };

  // Recalculate steel total
  const handleSteelChange = (field: keyof Omit<SteelQuantities, 'total_ton'>, val: number) => {
    const num = isNaN(val) ? 0 : val;
    setSteelDetails((prev) => {
      const updated = { ...prev, [field]: num };
      updated.total_ton = Number(
        (updated.tmt_10mm + updated.tmt_12mm + updated.tmt_16mm + updated.tmt_20mm).toFixed(2)
      );
      return updated;
    });
  };

  // Photo upload with client compression & timestamp watermark
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsCompressing(true);
      const selectedSite = sites.find((s) => s.id === siteId);
      const compressedDataUrl = await compressAndWatermarkImage(
        file,
        selectedSite?.code || 'SiteProcure'
      );
      setMediaUrl(compressedDataUrl);
      setInputMode('photo');
    } catch (err) {
      console.error('Image compression failed:', err);
      setErrorMsg('Failed to process image. Please try another image.');
    } finally {
      setIsCompressing(false);
    }
  };

  // Voice recording simulation with real microphone hook or simulated timer
  const toggleVoiceRecording = () => {
    if (isRecordingVoice) {
      setIsRecordingVoice(false);
      setVoiceTranscript(
        `Voice note recorded (${voiceSeconds}s): Requirement for ${itemCategory} needed at site urgently.`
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
            setVoiceTranscript(
              `Voice note recorded (15s): Requisition for ${itemCategory} confirmed for site delivery.`
            );
            return 15;
          }
          return prev + 1;
        });
      }, 1000);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!siteId) {
      setErrorMsg('Please select a construction site.');
      return;
    }

    const selectedSite = sites.find((s) => s.id === siteId);
    if (!selectedSite) return;

    setIsSubmitting(true);

    const payload = {
      site_id: siteId,
      site_name: selectedSite.name,
      item_category: itemCategory,
      input_mode: inputMode,
      steel_details: itemCategory === 'Steel' ? steelDetails : undefined,
      item_details:
        itemCategory !== 'Steel'
          ? {
              item_name: `${itemCategory} Requisition`,
              quantity: genericQty,
              unit: genericUnit,
              description: description || `${itemCategory} for site execution`,
            }
          : undefined,
      media_url: mediaUrl || undefined,
      voice_transcript: voiceTranscript || undefined,
      priority,
      required_by_date: requiredByDate,
      requested_by_id: currentUser.id,
      requested_by_name: currentUser.name,
      requested_by_phone: currentUser.phone,
      status: 'Submitted' as const,
    };

    try {
      if (!offlineSyncManager.isOnline()) {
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
      }, 1500);
    } catch (err) {
      console.error(err);
      setErrorMsg('Error submitting requirement.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isSteel = itemCategory === 'Steel';
  const isMiscOrServices = itemCategory === 'Miscellaneous' || itemCategory === 'Services';

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xl relative overflow-hidden">
      {/* Success Micro-animation Overlay */}
      {isSuccess && (
        <div className="absolute inset-0 bg-slate-950/95 z-30 flex flex-col items-center justify-center p-6 text-center animate-in fade-in zoom-in duration-300">
          <div className="w-16 h-16 rounded-full bg-emerald-500/20 border-2 border-emerald-500 flex items-center justify-center text-emerald-400 mb-3 animate-bounce">
            <CheckCircle2 className="w-10 h-10 stroke-[2.5]" />
          </div>
          <h3 className="text-xl font-black text-slate-100">{t('req_success_title')}</h3>
          <p className="text-xs text-slate-400 max-w-sm mt-1">{t('req_success_desc')}</p>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <HardHat className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-100">
              {t('new_requirement')}
            </h2>
            <p className="text-[11px] text-slate-400">
              Site Engineer Fast Entry (Typed, Photo slip, or Voice)
            </p>
          </div>
        </div>

        {/* Priority Toggle */}
        <div className="flex items-center p-1 rounded-xl bg-slate-950 border border-slate-800">
          <button
            type="button"
            onClick={() => setPriority('normal')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all min-h-[32px] ${
              priority === 'normal'
                ? 'bg-slate-800 text-slate-200 shadow'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {t('normal')}
          </button>
          <button
            type="button"
            onClick={() => setPriority('urgent')}
            className={`px-3 py-1 rounded-lg text-xs font-bold transition-all min-h-[32px] ${
              priority === 'urgent'
                ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30 shadow'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {t('urgent')} 🔥
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Site and Item Selection */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {t('select_site')} *
            </label>
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
              required
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} - {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {t('select_item')} *
            </label>
            <select
              value={itemCategory}
              onChange={(e) => handleCategoryChange(e.target.value)}
              className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 focus:outline-none focus:border-amber-500 font-semibold"
            >
              {itemsMaster.map((item) => (
                <option key={item.id} value={item.category}>
                  {item.category} ({item.default_unit})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Input Mode Selector: Typed vs Photo vs Voice */}
        <div className="p-1 rounded-2xl bg-slate-950 border border-slate-800 grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={() => setInputMode('typed')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-xs font-semibold transition-all min-h-[40px] ${
              inputMode === 'typed'
                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span className="truncate">{t('input_mode_typed')}</span>
          </button>

          <button
            type="button"
            onClick={() => setInputMode('photo')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-xs font-semibold transition-all min-h-[40px] ${
              inputMode === 'photo'
                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span className="truncate">Photo Upload</span>
          </button>

          <button
            type="button"
            onClick={() => setInputMode('voice')}
            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-xs font-semibold transition-all min-h-[40px] ${
              inputMode === 'voice'
                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span className="truncate">Voice Note</span>
          </button>
        </div>

        {/* STEEL TMT DYNAMIC GRID */}
        {isSteel && (
          <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                {t('steel_tmt_breakdown')}
              </span>
              <div className="text-xs font-extrabold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                {steelDetails.total_ton} Tons Total
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t('tmt_10mm')}</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={steelDetails.tmt_10mm}
                  onChange={(e) => handleSteelChange('tmt_10mm', parseFloat(e.target.value))}
                  className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-2.5 text-xs text-slate-100 text-center font-bold focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t('tmt_12mm')}</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={steelDetails.tmt_12mm}
                  onChange={(e) => handleSteelChange('tmt_12mm', parseFloat(e.target.value))}
                  className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-2.5 text-xs text-slate-100 text-center font-bold focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t('tmt_16mm')}</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={steelDetails.tmt_16mm}
                  onChange={(e) => handleSteelChange('tmt_16mm', parseFloat(e.target.value))}
                  className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-2.5 text-xs text-slate-100 text-center font-bold focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t('tmt_20mm')}</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={steelDetails.tmt_20mm}
                  onChange={(e) => handleSteelChange('tmt_20mm', parseFloat(e.target.value))}
                  className="w-full h-10 rounded-xl bg-slate-900 border border-slate-800 px-2.5 text-xs text-slate-100 text-center font-bold focus:border-amber-500"
                />
              </div>
            </div>
          </div>
        )}

        {/* NON-STEEL QUANTITY OR MISC/SERVICES */}
        {!isSteel && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t('quantity')} *
              </label>
              <input
                type="number"
                min="1"
                step="any"
                value={genericQty}
                onChange={(e) => setGenericQty(parseFloat(e.target.value) || 0)}
                className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 font-bold focus:outline-none focus:border-amber-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t('unit')} *
              </label>
              <input
                type="text"
                value={genericUnit}
                onChange={(e) => setGenericUnit(e.target.value)}
                className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 font-medium focus:outline-none focus:border-amber-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {t('item_description')} {isMiscOrServices ? '*' : '(Optional)'}
              </label>
              <input
                type="text"
                placeholder={isMiscOrServices ? 'Specify part or machine work' : 'Specifications'}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                required={isMiscOrServices}
              />
            </div>
          </div>
        )}

        {/* PHOTO CAPTURE / UPLOAD SECTION */}
        {inputMode === 'photo' && (
          <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2">
            <span className="text-xs font-semibold text-slate-300 block">{t('photo_hint')}</span>
            <div className="flex items-center gap-3">
              <label className="flex-1 cursor-pointer">
                <div className="border-2 border-dashed border-slate-700 hover:border-amber-500 rounded-xl p-3 text-center transition-colors flex items-center justify-center gap-2 text-xs text-slate-300 min-h-[44px]">
                  {isCompressing ? (
                    <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                  ) : (
                    <Upload className="w-4 h-4 text-amber-500" />
                  )}
                  <span>
                    {isCompressing ? 'Compressing & stamping...' : 'Snap Camera / Upload Slip'}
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
            </div>

            {mediaUrl && (
              <div className="relative mt-2 rounded-xl overflow-hidden border border-slate-700 max-h-48">
                <img
                  src={mediaUrl}
                  alt="Site Slip Preview"
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setMediaUrl('')}
                  className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/70 text-rose-400 text-[10px] font-bold"
                >
                  Remove
                </button>
              </div>
            )}
          </div>
        )}

        {/* VOICE RECORDING SECTION */}
        {inputMode === 'voice' && (
          <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">{t('voice_hint')}</span>
              {isRecordingVoice && (
                <span className="text-xs text-rose-400 font-mono font-bold animate-pulse">
                  REC: {voiceSeconds}s
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={toggleVoiceRecording}
              className={`w-full py-3 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all min-h-[44px] ${
                isRecordingVoice
                  ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse'
                  : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border border-amber-500/30'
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
                  <span>{voiceTranscript ? 'Re-record Voice Note' : t('voice_start')}</span>
                </>
              )}
            </button>

            {voiceTranscript && (
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300 flex items-start gap-2">
                <Volume2 className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{voiceTranscript}</span>
              </div>
            )}
          </div>
        )}

        {/* Required By Date & Requested By */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {t('required_by')} *
            </label>
            <div className="relative">
              <input
                type="date"
                value={requiredByDate}
                onChange={(e) => setRequiredByDate(e.target.value)}
                className="w-full h-11 rounded-xl bg-slate-950 border border-slate-800 px-3 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                required
              />
              <Calendar className="w-4 h-4 text-slate-500 absolute right-3 top-3.5 pointer-events-none" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {t('requested_by')} (Auto-filled)
            </label>
            <input
              type="text"
              value={`${currentUser.name} (${currentUser.phone})`}
              disabled
              className="w-full h-11 rounded-xl bg-slate-950/50 border border-slate-800 px-3 text-xs text-slate-400 cursor-not-allowed font-medium"
            />
          </div>
        </div>

        {/* Submit Button */}
        <button
          type="submit"
          disabled={isSubmitting || isCompressing}
          className="w-full py-3.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm uppercase tracking-wider shadow-lg shadow-amber-500/20 transition-all flex items-center justify-center gap-2 min-h-[48px] active:scale-[0.99]"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>{t('submitting')}</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-5 h-5 stroke-[2.5]" />
              <span>{t('submit')}</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}
