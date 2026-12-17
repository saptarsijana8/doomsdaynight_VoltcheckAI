import { UploadCloud, FileText, RotateCcw, Play, Check, X, AlertTriangle, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ObdParseResult, PresetVehicle, TelemetryDraft } from '../types/voltcheck';
import { optionalAuthFetch } from '../lib/firebase';

const CHEMISTRY_OPTIONS = ['NMC', 'NCA', 'LFP'] as const;

function computeBaseWhPerKm(nominalKwh: number, claimedRangeKm: number, fallback = 156.3): number {
  if (!Number.isFinite(nominalKwh) || !Number.isFinite(claimedRangeKm) || claimedRangeKm <= 0) {
    return fallback;
  }
  const raw = (nominalKwh * 1000) / claimedRangeKm;
  return Math.min(450, Math.max(90, Math.round(raw * 10) / 10));
}

interface NumericFieldProps {
  id: string;
  value: number;
  onCommit: (nextValue: number) => void;
  min?: number;
  max?: number;
  step?: string;
  integer?: boolean;
  placeholder?: string;
  className?: string;
}

function NumericField({
  id,
  value,
  onCommit,
  min,
  max,
  step,
  integer = false,
  placeholder,
  className,
}: NumericFieldProps) {
  const [text, setText] = useState<string>(String(value));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setText(String(value));
    }
  }, [value, isFocused]);

  return (
    <input
      id={id}
      type="number"
      step={step}
      min={min}
      max={max}
      placeholder={placeholder}
      value={text}
      onFocus={() => setIsFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setText(nextRaw);
        const parsed = integer ? Number.parseInt(nextRaw, 10) : Number.parseFloat(nextRaw);
        if (Number.isFinite(parsed)) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        setIsFocused(false);
        const parsed = integer ? Number.parseInt(text, 10) : Number.parseFloat(text);
        if (Number.isFinite(parsed)) {
          onCommit(parsed);
          setText(String(parsed));
        } else {
          setText(String(value));
        }
      }}
      className={className}
    />
  );
}

export const LOCATION_PRESETS = [
  { label: 'Phoenix, AZ', lat: 33.4484, lon: -112.074, avgTempC: 24.5 },
  { label: 'San Francisco, CA', lat: 37.7749, lon: -122.4194, avgTempC: 16.5 },
  { label: 'Austin, TX', lat: 30.2672, lon: -97.7431, avgTempC: 21.8 },
  { label: 'Minneapolis, MN', lat: 44.9778, lon: -93.265, avgTempC: 8.5 },
  { label: 'Oslo, Norway', lat: 59.9139, lon: 10.7522, avgTempC: 6.8 },
];

interface ParameterRailProps {
  presets: PresetVehicle[];
  draft: TelemetryDraft;
  onChangeDraft: (updater: (prev: TelemetryDraft) => TelemetryDraft) => void;
  onSelectPreset: (preset: PresetVehicle, archetypeIdx?: number) => void;
  onRunEvaluation: (overrideDraft?: TelemetryDraft) => void;
  onReset: () => void;
  isEvaluating: boolean;
}

const SAMPLE_OBD_CSV = `timestamp,odometer_km,nominal_capacity_kwh,age_months,dc_charge_kwh,ac_charge_kwh,ambient_temp_c,soc_percent
2026-09-18T07:45:00Z,83420,75.0,46,19610,16080,26.4,84
2026-09-20T14:30:00Z,83590,75.0,46,19740,16080,32.4,22
2026-09-22T09:15:00Z,83735,75.0,46,19740,16190,27.8,78
2026-09-25T16:10:00Z,83910,75.0,46,19895,16210,33.8,18
2026-09-27T11:20:00Z,84045,75.0,46,19895,16310,28.9,81
2026-09-29T15:50:00Z,84190,75.0,46,20040,16340,34.5,24
2026-10-01T08:15:00Z,84340,75.0,46,20040,16430,27.5,82
2026-10-03T18:20:00Z,84510,75.0,46,20190,16450,28.1,19
2026-10-05T13:40:00Z,84615,75.0,46,20260,16510,31.6,79
2026-10-07T15:10:00Z,84680,75.0,46,20260,16540,999.0,15
2026-10-08T19:05:00Z,84760,75.0,46,20330,16570,29.2,74
2026-10-09T09:00:00Z,84890,75.0,46,20400,16600,26.8,76`;

export function ParameterRail({
  presets,
  draft,
  onChangeDraft,
  onSelectPreset,
  onRunEvaluation,
  onReset,
  isEvaluating,
}: ParameterRailProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isSampleObdRef = useRef(false);
  const [obdStatus, setObdStatus] = useState<'idle' | 'parsing' | 'ready' | 'error'>('idle');
  const [obdResult, setObdResult] = useState<ObdParseResult | null>(null);
  const [obdApplied, setObdApplied] = useState(false);
  const [obdError, setObdError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const selectedPreset = presets.find((p) => p.id === draft.vehicle_profile_id) ?? null;

  const buildDraftFromObd = (prev: TelemetryDraft, parsed: ObdParseResult): TelemetryDraft => {
    const ext = parsed.extracted_telemetry;
    if (isSampleObdRef.current) {
      return {
        ...prev,
        vehicle_profile_id: null,
        obd_upload_id: parsed.obd_upload_id,
        vehicle_label: '2021 Tesla Model 3 Long Range AWD (OBD-II)',
        nominal_capacity_kwh: ext.nominal_capacity_kwh,
        factory_claimed_range_km: 480,
        base_wh_per_km: computeBaseWhPerKm(ext.nominal_capacity_kwh, 480, 156.3),
        battery_chemistry: 'NCA',
        odometer_km: ext.odometer_km,
        age_months: ext.age_months,
        dc_fast_charge_ratio: ext.dc_fast_charge_ratio,
        avg_ambient_temp_c: ext.avg_ambient_temp_c,
        avg_depth_of_discharge: ext.avg_depth_of_discharge,
        equivalent_full_cycles_override: ext.equivalent_full_cycles,
      };
    }

    const capacityDiverged =
      Math.abs(ext.nominal_capacity_kwh - prev.nominal_capacity_kwh) /
        Math.max(prev.nominal_capacity_kwh, 1) >
      0.15;

    const nextClaimedRange = capacityDiverged
      ? Math.min(1200, Math.max(80, Math.round(ext.nominal_capacity_kwh * 6.2)))
      : prev.factory_claimed_range_km;

    return {
      ...prev,
      vehicle_profile_id: capacityDiverged ? null : prev.vehicle_profile_id,
      vehicle_label: capacityDiverged
        ? `${parsed.detected_source_app} Imported EV (${ext.nominal_capacity_kwh} kWh)`
        : prev.vehicle_label,
      obd_upload_id: parsed.obd_upload_id,
      nominal_capacity_kwh: ext.nominal_capacity_kwh,
      factory_claimed_range_km: nextClaimedRange,
      base_wh_per_km: computeBaseWhPerKm(ext.nominal_capacity_kwh, nextClaimedRange, prev.base_wh_per_km),
      odometer_km: ext.odometer_km,
      age_months: ext.age_months,
      dc_fast_charge_ratio: ext.dc_fast_charge_ratio,
      avg_ambient_temp_c: ext.avg_ambient_temp_c,
      avg_depth_of_discharge: ext.avg_depth_of_discharge,
      equivalent_full_cycles_override: ext.equivalent_full_cycles,
    };
  };

  const handleObdUpload = async (file: File, fromSample = false) => {
    if (file.size > 5 * 1024 * 1024) {
      setObdStatus('error');
      setObdError('File exceeds 5 MB upload limit.');
      return;
    }

    isSampleObdRef.current = fromSample;
    setObdStatus('parsing');
    setObdError(null);
    setObdApplied(false);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await optionalAuthFetch('/api/obd/parse', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message ?? 'Failed to parse OBD-II log.');
      }

      const parsed = json as ObdParseResult;
      setObdResult(parsed);
      setObdStatus('ready');
    } catch (err) {
      setObdStatus('error');
      setObdError(err instanceof Error ? err.message : 'OBD-II parsing failed.');
    }
  };

  const handleApplyObd = (runImmediately: boolean) => {
    if (!obdResult) return;
    const nextDraft = buildDraftFromObd(draft, obdResult);
    onChangeDraft(() => nextDraft);
    setObdApplied(true);
    setValidationError(null);
    if (runImmediately) {
      onRunEvaluation(nextDraft);
    }
  };

  const handleDiscardObd = () => {
    isSampleObdRef.current = false;
    setObdStatus('idle');
    setObdResult(null);
    setObdApplied(false);
    setObdError(null);
    onChangeDraft((prev) => ({
      ...prev,
      obd_upload_id: null,
      equivalent_full_cycles_override: null,
    }));
  };

  const handleLoadSampleObd = async () => {
    const file = new File([SAMPLE_OBD_CSV], 'scan_my_tesla_sample.csv', { type: 'text/csv' });
    await handleObdUpload(file, true);
  };

  const handleDownloadSampleObd = () => {
    const blob = new Blob([SAMPLE_OBD_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'scan_my_tesla_sample.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (draft.vehicle_label.trim().length < 2) {
      setValidationError('Enter a vehicle name (at least 2 characters).');
      return;
    }
    if (!Number.isFinite(draft.nominal_capacity_kwh) || draft.nominal_capacity_kwh < 15 || draft.nominal_capacity_kwh > 220) {
      setValidationError('Pack capacity must be between 15 and 220 kWh.');
      return;
    }
    if (!Number.isFinite(draft.factory_claimed_range_km) || draft.factory_claimed_range_km < 80 || draft.factory_claimed_range_km > 1200) {
      setValidationError('Claimed range must be between 80 and 1,200 km.');
      return;
    }
    if (!Number.isFinite(draft.odometer_km) || draft.odometer_km < 0 || draft.age_months < 0) {
      setValidationError('Odometer and vehicle age must be non-negative.');
      return;
    }
    if (!Number.isFinite(draft.avg_ambient_temp_c) || draft.avg_ambient_temp_c < -40 || draft.avg_ambient_temp_c > 60) {
      setValidationError('Operating temperature must be between -40°C and 60°C.');
      return;
    }
    setValidationError(null);
    onRunEvaluation();
  };

  return (
    <aside className="no-print w-full lg:w-[340px] shrink-0 rounded-xl border border-[#1E293B] bg-[#111827] p-5 self-start">
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
          <h2 className="font-display text-base font-semibold text-slate-50">
            Vehicle Telemetry
          </h2>
          <button
            type="button"
            onClick={() => {
              isSampleObdRef.current = false;
              setObdStatus('idle');
              setObdResult(null);
              setObdApplied(false);
              setObdError(null);
              setValidationError(null);
              onReset();
            }}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>

        {/* Preset EV Quick Selector */}
        <div className="space-y-2.5">
          <label className="block text-xs font-medium text-slate-300" htmlFor="preset-select">
            Quick Preset EV Model
          </label>
          <select
            id="preset-select"
            value={draft.vehicle_profile_id ?? ''}
            onChange={(e) => {
              const selectedId = e.target.value;
              if (!selectedId) {
                setValidationError(null);
                onChangeDraft((p) => ({
                  ...p,
                  vehicle_profile_id: null,
                  obd_upload_id: null,
                  equivalent_full_cycles_override: null,
                  vehicle_label: p.vehicle_profile_id ? '' : p.vehicle_label,
                }));
                return;
              }
              const found = presets.find((p) => p.id === selectedId);
              if (found) onSelectPreset(found, 0);
            }}
            className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            <option value="">Custom Vehicle Entry</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.model_year} {p.make} {p.model} ({p.nominal_capacity_kwh} kWh)
              </option>
            ))}
          </select>

          {!selectedPreset && (
            <p className="text-[11px] text-cyan-300/90">
              Custom vehicle mode active — enter any EV name, battery size, range, and telemetry below.
            </p>
          )}

          {selectedPreset && selectedPreset.archetypes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {selectedPreset.archetypes.map((arch, idx) => (
                <button
                  key={arch.archetype}
                  type="button"
                  onClick={() => onSelectPreset(selectedPreset, idx)}
                  className="rounded-md border border-[#334155] bg-[#0B0E17] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-cyan-500 hover:text-cyan-300 transition-colors cursor-pointer"
                >
                  {arch.label.split('·')[0].trim()}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* OBD-II CSV / JSON Dropzone */}
        <div className="space-y-2.5 pt-1 border-t border-[#1E293B]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">OBD-II Log (.csv / .json)</span>
            <button
              type="button"
              onClick={handleDownloadSampleObd}
              title="Download sample Scan My Tesla CSV file"
              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Download .csv</span>
            </button>
          </div>

          <button
            type="button"
            disabled={obdStatus === 'parsing'}
            onClick={handleLoadSampleObd}
            className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {obdStatus === 'parsing'
                ? 'Parsing Sample OBD-II Log...'
                : 'Load 1-Click Sample OBD-II Log'}
            </span>
          </button>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) handleObdUpload(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
            }}
            className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#334155] bg-[#0B0E17] px-3 py-3 text-center hover:border-cyan-500/70 transition-colors"
          >
            <UploadCloud className="h-4 w-4 text-cyan-400 mb-1" aria-hidden="true" />
            <span className="text-xs text-slate-300">
              {obdStatus === 'parsing' ? 'Parsing telemetry...' : 'Drop Scan My Tesla / LeafSpy log'}
            </span>
            <span className="text-[11px] text-slate-500 mt-0.5">Max 5 MB · CSV or JSON</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleObdUpload(f);
              }}
            />
          </div>

          {obdStatus === 'ready' && obdResult && (
            <div className="rounded-lg border border-cyan-500/40 bg-[#0B0E17] p-3 text-xs space-y-2.5">
              <div className="flex items-start justify-between gap-2 border-b border-[#1E293B] pb-2">
                <div>
                  <div className="flex items-center gap-1.5 font-semibold text-cyan-300">
                    <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{obdResult.detected_source_app} Preview</span>
                  </div>
                  <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-400">
                    {obdResult.total_rows_parsed} rows parsed ·{' '}
                    <span
                      className={
                        obdResult.anomalous_rows_dropped > 0
                          ? 'text-amber-400 font-semibold'
                          : 'text-slate-400'
                      }
                    >
                      {obdResult.anomalous_rows_dropped} spike rows dropped
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDiscardObd}
                  title="Discard parsed OBD-II log"
                  className="text-slate-400 hover:text-slate-200 p-0.5 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-2 font-mono-tabular text-[11px]">
                <div>
                  <div className="font-sans text-[10px] text-slate-400">Extracted Cycles</div>
                  <div className="text-slate-100 font-semibold">
                    {obdResult.extracted_telemetry.equivalent_full_cycles.toFixed(1)} eq.
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] text-slate-400">Thermal Hrs &gt;30°C</div>
                  <div
                    className={
                      obdResult.extracted_telemetry.thermal_stress_hours_over_30c >= 300
                        ? 'text-amber-400 font-semibold'
                        : 'text-slate-100 font-semibold'
                    }
                  >
                    {obdResult.extracted_telemetry.thermal_stress_hours_over_30c} hrs
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] text-slate-400">Odometer</div>
                  <div className="text-slate-200">
                    {obdResult.extracted_telemetry.odometer_km.toLocaleString()} km
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] text-slate-400">DC Fast-Charge</div>
                  <div className="text-slate-200">
                    {Math.round(obdResult.extracted_telemetry.dc_fast_charge_ratio * 100)}%
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] text-slate-400">Avg Pack Temp</div>
                  <div className="text-slate-200">
                    {obdResult.extracted_telemetry.avg_ambient_temp_c.toFixed(1)}°C
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] text-slate-400">Avg DoD Swing</div>
                  <div className="text-slate-200">
                    {Math.round(obdResult.extracted_telemetry.avg_depth_of_discharge * 100)}%
                  </div>
                </div>
              </div>

              {obdResult.warnings.length > 0 && (
                <div className="flex items-start gap-1.5 rounded border border-amber-500/30 bg-amber-950/20 px-2 py-1.5 text-[11px] text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{obdResult.warnings[0]}</span>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleApplyObd(false)}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-[#334155] bg-[#111827] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-cyan-500 transition-colors cursor-pointer"
                >
                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  <span>{obdApplied ? 'Applied' : 'Apply to Form'}</span>
                </button>
                <button
                  type="button"
                  disabled={isEvaluating}
                  onClick={() => handleApplyObd(true)}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-md bg-cyan-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>Apply &amp; Run</span>
                </button>
              </div>
            </div>
          )}

          {obdStatus === 'error' && obdError && (
            <p className="text-xs text-rose-400">{obdError}</p>
          )}
        </div>

        {/* Manual Vehicle Telemetry Fields */}
        <div className="space-y-3 pt-1 border-t border-[#1E293B]">
          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="vehicle-label">
              Vehicle Name
            </label>
            <input
              id="vehicle-label"
              type="text"
              placeholder="e.g. 2022 Hyundai Ioniq 5 SEL AWD"
              value={draft.vehicle_label}
              onChange={(e) => {
                const nextLabel = e.target.value;
                onChangeDraft((p) => ({
                  ...p,
                  vehicle_profile_id: null,
                  vehicle_label: nextLabel,
                }));
              }}
              className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="nominal-kwh">
                Nominal Pack (kWh)
              </label>
              <NumericField
                id="nominal-kwh"
                step="0.1"
                min={15}
                max={220}
                value={draft.nominal_capacity_kwh}
                onCommit={(nextKwh) =>
                  onChangeDraft((p) => ({
                    ...p,
                    vehicle_profile_id: null,
                    nominal_capacity_kwh: nextKwh,
                    base_wh_per_km: computeBaseWhPerKm(nextKwh, p.factory_claimed_range_km, p.base_wh_per_km),
                  }))
                }
                className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 font-mono-tabular text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="claimed-range">
                Claimed Range (km)
              </label>
              <NumericField
                id="claimed-range"
                min={80}
                max={1200}
                value={draft.factory_claimed_range_km}
                onCommit={(nextRange) =>
                  onChangeDraft((p) => ({
                    ...p,
                    vehicle_profile_id: null,
                    factory_claimed_range_km: nextRange,
                    base_wh_per_km: computeBaseWhPerKm(p.nominal_capacity_kwh, nextRange, p.base_wh_per_km),
                  }))
                }
                className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 font-mono-tabular text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="chemistry-select">
              Cell Chemistry
            </label>
            <select
              id="chemistry-select"
              value={draft.battery_chemistry}
              onChange={(e) =>
                onChangeDraft((p) => ({
                  ...p,
                  vehicle_profile_id: null,
                  battery_chemistry: e.target.value,
                }))
              }
              className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {CHEMISTRY_OPTIONS.map((chem) => (
                <option key={chem} value={chem}>
                  {chem === 'LFP' ? 'LFP (Lithium Iron Phosphate)' : chem === 'NCA' ? 'NCA (Nickel Cobalt Aluminum)' : 'NMC (Nickel Manganese Cobalt)'}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="odometer-km">
                Odometer (km)
              </label>
              <NumericField
                id="odometer-km"
                integer
                min={0}
                max={1500000}
                value={draft.odometer_km}
                onCommit={(nextOdo) =>
                  onChangeDraft((p) => ({
                    ...p,
                    odometer_km: nextOdo,
                  }))
                }
                className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 font-mono-tabular text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="age-months">
                Age (months)
              </label>
              <NumericField
                id="age-months"
                integer
                min={0}
                max={360}
                value={draft.age_months}
                onCommit={(nextAge) =>
                  onChangeDraft((p) => ({
                    ...p,
                    age_months: nextAge,
                  }))
                }
                className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 font-mono-tabular text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          {/* DC Fast Charge Ratio Slider */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <label className="text-slate-400" htmlFor="dcfc-slider">
                DC Fast-Charge Share
              </label>
              <span className="font-mono-tabular text-slate-200">
                {Math.round(draft.dc_fast_charge_ratio * 100)}%
              </span>
            </div>
            <input
              id="dcfc-slider"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={draft.dc_fast_charge_ratio}
              onChange={(e) =>
                onChangeDraft((p) => ({
                  ...p,
                  dc_fast_charge_ratio: Number.parseFloat(e.target.value),
                }))
              }
              className="cockpit-slider w-full"
            />
          </div>

          {/* Average Depth of Discharge Slider */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <label className="text-slate-400" htmlFor="dod-slider">
                Avg Depth of Discharge
              </label>
              <span className="font-mono-tabular text-slate-200">
                {Math.round(draft.avg_depth_of_discharge * 100)}%
              </span>
            </div>
            <input
              id="dod-slider"
              type="range"
              min={0.1}
              max={1}
              step={0.01}
              value={draft.avg_depth_of_discharge}
              onChange={(e) =>
                onChangeDraft((p) => ({
                  ...p,
                  avg_depth_of_discharge: Number.parseFloat(e.target.value),
                }))
              }
              className="cockpit-slider w-full"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="avg-temp">
                Operating Temp (°C)
              </label>
              <NumericField
                id="avg-temp"
                step="0.5"
                min={-40}
                max={60}
                value={draft.avg_ambient_temp_c}
                onCommit={(nextTemp) =>
                  onChangeDraft((p) => ({
                    ...p,
                    avg_ambient_temp_c: nextTemp,
                  }))
                }
                className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 font-mono-tabular text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1" htmlFor="asking-price">
                Asking Price (USD)
              </label>
              <input
                id="asking-price"
                type="number"
                min={0}
                placeholder="24900"
                value={draft.asking_price_usd}
                onChange={(e) =>
                  onChangeDraft((p) => ({ ...p, asking_price_usd: e.target.value }))
                }
                className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 font-mono-tabular text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1" htmlFor="location-select">
              Operating Climate & Charging Region
            </label>
            <select
              id="location-select"
              value={draft.location_label}
              onChange={(e) => {
                const loc = LOCATION_PRESETS.find((l) => l.label === e.target.value);
                if (loc) {
                  onChangeDraft((p) => ({
                    ...p,
                    location_label: loc.label,
                    latitude: loc.lat,
                    longitude: loc.lon,
                  }));
                }
              }}
              className="w-full rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {LOCATION_PRESETS.map((loc) => (
                <option key={loc.label} value={loc.label}>
                  {loc.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {validationError && (
          <p className="text-xs text-rose-400">{validationError}</p>
        )}

        <button
          type="submit"
          disabled={isEvaluating}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer min-h-[42px]"
        >
          <Play className="h-4 w-4" aria-hidden="true" />
          <span>{isEvaluating ? 'Running Diagnosis...' : 'Run Evaluation'}</span>
        </button>
      </form>
    </aside>
  );
}
