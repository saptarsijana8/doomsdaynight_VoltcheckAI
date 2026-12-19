import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  BarChart3,
  BookmarkCheck,
  CheckCircle,
  LogIn,
  LogOut,
  Save,
  XOctagon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DegradationChart } from './components/DegradationChart';
import { HistoryAndCompare } from './components/HistoryAndCompare';
import { ModelBenchmarkModal } from './components/ModelBenchmarkModal';
import { LOCATION_PRESETS, ParameterRail } from './components/ParameterRail';
import { PrintInspectionReport } from './components/PrintInspectionReport';
import { RangeSimulator } from './components/RangeSimulator';
import { ShapDriversPanel } from './components/ShapDriversPanel';
import { SohArcGauge } from './components/SohArcGauge';
import { TopBar } from './components/TopBar';
import { auth, authFetch, firebaseConfigured, logOut, signInWithGoogle } from './lib/firebase';
import {
  buildLocalComparison,
  deleteLocalEvaluation,
  filterLocalHistoryItems,
  getLocalEvaluationById,
  loadLocalEvaluations,
  saveLocalEvaluation,
} from './lib/localHistory';
import type {
  ActiveTab,
  ComparisonResponse,
  EvaluationHistoryItem,
  EvaluationReport,
  PresetVehicle,
  SavedSimulationItem,
  TelemetryDraft,
} from './types/voltcheck';

const DEFAULT_DRAFT: TelemetryDraft = {
  vehicle_profile_id: null,
  obd_upload_id: null,
  vehicle_label: '2021 Tesla Model 3 Long Range AWD',
  asking_price_usd: '24900',
  location_label: 'Phoenix, AZ',
  latitude: 33.4484,
  longitude: -112.074,
  nominal_capacity_kwh: 75.0,
  factory_claimed_range_km: 480.0,
  base_wh_per_km: 156.3,
  odometer_km: 68000,
  age_months: 42,
  dc_fast_charge_ratio: 0.45,
  avg_ambient_temp_c: 24.5,
  avg_depth_of_discharge: 0.75,
  battery_chemistry: 'NCA',
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('diagnostics');
  const [presets, setPresets] = useState<PresetVehicle[]>([]);
  const [draft, setDraft] = useState<TelemetryDraft>(DEFAULT_DRAFT);
  const [report, setReport] = useState<EvaluationReport | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [isBenchmarkOpen, setIsBenchmarkOpen] = useState(false);

  const [historyItems, setHistoryItems] = useState<EvaluationHistoryItem[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [verdictFilter, setVerdictFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [comparisonData, setComparisonData] = useState<ComparisonResponse | null>(null);
  const useLocalHistory = !firebaseConfigured;

  useEffect(() => {
    if (!auth) return;
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
    });
    return () => unsub();
  }, []);

  // Load Preset EV Profiles on mount & auto-run initial baseline diagnosis for instant cockpit readiness
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      try {
        const res = await fetch('/api/presets');
        if (res.ok && mounted) {
          const data = (await res.json()) as { presets: PresetVehicle[] };
          setPresets(data.presets);
          if (data.presets.length > 0) {
            const first = data.presets[0];
            const arch = first.archetypes[1] ?? first.archetypes[0];
            if (arch) {
              const initialDraft: TelemetryDraft = {
                vehicle_profile_id: first.id,
                obd_upload_id: null,
                vehicle_label: `${first.model_year} ${first.make} ${first.model} ${first.trim_name}`,
                asking_price_usd: '24900',
                location_label: LOCATION_PRESETS[0].label,
                latitude: LOCATION_PRESETS[0].lat,
                longitude: LOCATION_PRESETS[0].lon,
                nominal_capacity_kwh: first.nominal_capacity_kwh,
                factory_claimed_range_km: first.factory_claimed_range_km,
                base_wh_per_km: first.base_wh_per_km,
                odometer_km: arch.odometer_km,
                age_months: arch.age_months,
                dc_fast_charge_ratio: arch.dc_fast_charge_ratio,
                avg_ambient_temp_c: arch.avg_ambient_temp_c,
                avg_depth_of_discharge: arch.avg_depth_of_discharge,
                battery_chemistry: first.battery_chemistry,
              };
              setDraft(initialDraft);
              const previewRes = await fetch('/api/evaluate-preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  ...initialDraft,
                  asking_price_usd: 24900,
                }),
              });
              if (previewRes.ok && mounted) {
                const initialReport = (await previewRes.json()) as EvaluationReport;
                if (useLocalHistory) {
                  const saved = saveLocalEvaluation(initialReport);
                  setReport(saved);
                  setHistoryItems(
                    filterLocalHistoryItems(loadLocalEvaluations(), 'All', ''),
                  );
                } else {
                  setReport(initialReport);
                }
              }
            }
          }
        }
      } catch (err) {
        console.error('Failed to initialize presets:', err);
      }
    };
    init();
    return () => {
      mounted = false;
    };
  }, []);

  const loadHistory = useCallback(async () => {
    if (useLocalHistory) {
      setHistoryItems(
        filterLocalHistoryItems(loadLocalEvaluations(), verdictFilter, searchQuery),
      );
      return;
    }
    if (!user) return;
    setIsHistoryLoading(true);
    try {
      const params = new URLSearchParams();
      if (verdictFilter !== 'All') params.set('verdict', verdictFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      const res = await authFetch(`/api/evaluations?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { items: EvaluationHistoryItem[] };
        setHistoryItems(data.items);
      }
    } catch (err) {
      console.error('Failed to fetch evaluation history:', err);
    } finally {
      setIsHistoryLoading(false);
    }
  }, [useLocalHistory, user, verdictFilter, searchQuery]);

  useEffect(() => {
    if ((useLocalHistory || user) && (activeTab === 'history' || activeTab === 'compare')) {
      loadHistory();
    }
  }, [useLocalHistory, user, activeTab, loadHistory]);

  const runEvaluation = async (persistIfSignedIn = true, overrideDraft?: TelemetryDraft) => {
    const activeDraft = overrideDraft ?? draft;
    setIsEvaluating(true);
    setEvalError(null);
    const payload = {
      vehicle_profile_id: activeDraft.vehicle_profile_id,
      obd_upload_id: activeDraft.obd_upload_id,
      vehicle_label: activeDraft.vehicle_label.trim() || 'Used EV Inspection',
      asking_price_usd: activeDraft.asking_price_usd
        ? Number.parseInt(activeDraft.asking_price_usd, 10)
        : null,
      location_label: activeDraft.location_label,
      latitude: activeDraft.latitude,
      longitude: activeDraft.longitude,
      nominal_capacity_kwh: activeDraft.nominal_capacity_kwh,
      factory_claimed_range_km: activeDraft.factory_claimed_range_km,
      base_wh_per_km: activeDraft.base_wh_per_km,
      odometer_km: activeDraft.odometer_km,
      age_months: activeDraft.age_months,
      dc_fast_charge_ratio: activeDraft.dc_fast_charge_ratio,
      avg_ambient_temp_c: activeDraft.avg_ambient_temp_c,
      avg_depth_of_discharge: activeDraft.avg_depth_of_discharge,
      equivalent_full_cycles_override: activeDraft.equivalent_full_cycles_override ?? null,
      battery_chemistry: activeDraft.battery_chemistry,
    };

    try {
      const res =
        user && persistIfSignedIn
          ? await authFetch('/api/evaluations', { method: 'POST', body: JSON.stringify(payload) })
          : await fetch('/api/evaluate-preview', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? 'Evaluation failed.');
      }
      const evalReport = data as EvaluationReport;
      if (useLocalHistory) {
        const saved = saveLocalEvaluation(evalReport);
        setReport(saved);
        setHistoryItems(
          filterLocalHistoryItems(loadLocalEvaluations(), verdictFilter, searchQuery),
        );
      } else {
        setReport(evalReport);
        if (user && persistIfSignedIn) {
          loadHistory();
        }
      }
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Unable to evaluate battery.');
    } finally {
      setIsEvaluating(false);
    }
  };

  const handleSelectPreset = (preset: PresetVehicle, archetypeIdx = 0) => {
    const arch = preset.archetypes[archetypeIdx] ?? preset.archetypes[0];
    setDraft((prev) => ({
      ...prev,
      vehicle_profile_id: preset.id,
      obd_upload_id: null,
      equivalent_full_cycles_override: null,
      vehicle_label: `${preset.model_year} ${preset.make} ${preset.model} ${preset.trim_name}`,
      nominal_capacity_kwh: preset.nominal_capacity_kwh,
      factory_claimed_range_km: preset.factory_claimed_range_km,
      base_wh_per_km: preset.base_wh_per_km,
      battery_chemistry: preset.battery_chemistry,
      odometer_km: arch?.odometer_km ?? prev.odometer_km,
      age_months: arch?.age_months ?? prev.age_months,
      dc_fast_charge_ratio: arch?.dc_fast_charge_ratio ?? prev.dc_fast_charge_ratio,
      avg_ambient_temp_c: arch?.avg_ambient_temp_c ?? prev.avg_ambient_temp_c,
      avg_depth_of_discharge: arch?.avg_depth_of_discharge ?? prev.avg_depth_of_discharge,
    }));
  };

  const handleAddSavedScenario = (scenario: SavedSimulationItem) => {
    setReport((prev) =>
      prev
        ? {
            ...prev,
            saved_simulations: [...(prev.saved_simulations ?? []), scenario],
          }
        : prev,
    );
  };

  const handleRemoveSavedScenario = async (scenarioId: string) => {
    setReport((prev) =>
      prev
        ? {
            ...prev,
            saved_simulations: (prev.saved_simulations ?? []).filter((s) => s.id !== scenarioId),
          }
        : prev,
    );
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scenarioId);
    if (user && isUuid) {
      try {
        await authFetch(`/api/range/simulations/${scenarioId}`, { method: 'DELETE' });
      } catch (err) {
        console.error('Failed to delete saved scenario from database:', err);
      }
    }
  };

  const handleOpenSavedReport = async (id: string, printAfter = false) => {
    if (useLocalHistory) {
      const loaded = getLocalEvaluationById(id);
      if (loaded) {
        setReport(loaded);
        setActiveTab('diagnostics');
        if (printAfter) {
          setTimeout(() => window.print(), 250);
        }
      }
      return;
    }
    if (!user) return;
    try {
      const res = await authFetch(`/api/evaluations/${id}`);
      if (res.ok) {
        const loaded = (await res.json()) as EvaluationReport;
        setReport(loaded);
        setActiveTab('diagnostics');
        if (printAfter) {
          setTimeout(() => window.print(), 250);
        }
      }
    } catch (err) {
      console.error('Failed to open report:', err);
    }
  };

  const handleDeleteSavedReport = async (id: string) => {
    if (useLocalHistory) {
      const remaining = deleteLocalEvaluation(id);
      setHistoryItems(filterLocalHistoryItems(remaining, verdictFilter, searchQuery));
      setSelectedCompareIds((prev) => prev.filter((cid) => cid !== id));
      setComparisonData((prev) =>
        prev && prev.vehicles.some((v) => v.id === id) ? null : prev,
      );
      return;
    }
    if (!user) return;
    try {
      const res = await authFetch(`/api/evaluations/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setHistoryItems((prev) => prev.filter((item) => item.id !== id));
        setSelectedCompareIds((prev) => prev.filter((cid) => cid !== id));
        setComparisonData((prev) =>
          prev && prev.vehicles.some((v) => v.id === id) ? null : prev,
        );
      }
    } catch (err) {
      console.error('Failed to delete report:', err);
    }
  };

  const handleRunCompare = async () => {
    if (selectedCompareIds.length < 2) return;
    setEvalError(null);
    if (useLocalHistory) {
      const cmp = buildLocalComparison(loadLocalEvaluations(), selectedCompareIds);
      if (cmp) {
        setComparisonData(cmp);
        setActiveTab('compare');
      } else {
        setEvalError('Select 2 or 3 saved evaluations to compare.');
      }
      return;
    }
    if (!user) return;
    try {
      const res = await authFetch(
        `/api/evaluations/compare?ids=${encodeURIComponent(selectedCompareIds.join(','))}`,
      );
      if (res.ok) {
        setComparisonData((await res.json()) as ComparisonResponse);
        setActiveTab('compare');
      } else {
        const errJson = await res.json().catch(() => null);
        setEvalError(errJson?.error?.message ?? 'Failed to load side-by-side comparison.');
      }
    } catch (err) {
      console.error('Comparison load failed:', err);
      setEvalError('Failed to load side-by-side comparison.');
    }
  };

  const handleSignIn = async () => {
    if (isSigningIn) return;
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthNotice(
          'Google sign-in popup was closed before completing. Please try again or allow popups for this preview window.',
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthNotice(
          'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.',
        );
      } else if (code === 'auth/unauthorized-domain') {
        setAuthNotice(
          'This preview domain is not authorized for Google Sign-In yet. You can still run full battery diagnostics and range simulations without signing in.',
        );
      } else {
        setAuthNotice(err instanceof Error ? err.message : 'Unable to complete Google sign-in.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const renderVerdictBadge = (verdict: EvaluationReport['diagnosis']['verdict']) => {
    if (verdict === 'Buy') {
      return (
        <div className="inline-flex items-center gap-2 text-emerald-400 font-display text-2xl font-bold">
          <CheckCircle className="h-6 w-6 shrink-0" aria-hidden="true" />
          <span>Buy</span>
        </div>
      );
    }
    if (verdict === 'Negotiate') {
      return (
        <div className="inline-flex items-center gap-2 text-amber-400 font-display text-2xl font-bold">
          <AlertTriangle className="h-6 w-6 shrink-0" aria-hidden="true" />
          <span>Negotiate</span>
        </div>
      );
    }
    return (
      <div className="inline-flex items-center gap-2 text-rose-400 font-display text-2xl font-bold">
        <XOctagon className="h-6 w-6 shrink-0" aria-hidden="true" />
        <span>Avoid</span>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-50">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        canExport={Boolean(report)}
        onExportReport={() => window.print()}
      />

      {/* Workspace Toolbar (Account & Persistence Controls below Top Bar) */}
      <div className="no-print border-b border-[#1E293B] bg-[#0B0E17]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-400">
            <span className="font-medium text-slate-200">
              {report ? report.vehicle_label : 'Ready for Battery Inspection'}
            </span>
            {report && (
              <>
                <span aria-hidden="true">·</span>
                <span>{report.location_label}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">
                  {report.inputs.odometer_km.toLocaleString()} km
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setIsBenchmarkOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#334155] bg-[#111827] px-3 py-1 font-medium text-slate-200 hover:border-cyan-500 hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              <BarChart3 className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              <span>Model Benchmark</span>
            </button>
            {report && !report.persisted && user && (
              <button
                type="button"
                onClick={() => runEvaluation(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/10 px-3 py-1 font-medium text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save to PostgreSQL</span>
              </button>
            )}
            {report?.persisted && (
              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{useLocalHistory ? 'Saved Locally' : 'Saved in History'}</span>
              </span>
            )}
            {useLocalHistory ? (
              <span className="text-slate-400">Local Demo Mode</span>
            ) : user ? (
              <div className="flex items-center gap-2.5 text-slate-300">
                <span>{user.email}</span>
                <button
                  type="button"
                  onClick={() => logOut()}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isSigningIn}
                onClick={handleSignIn}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#334155] bg-[#111827] px-3 py-1 font-medium text-slate-200 hover:border-cyan-500 disabled:opacity-60 cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                <span>{isSigningIn ? 'Signing In...' : 'Sign In to Save Reports'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Screen Content */}
      <main className="no-print mx-auto max-w-[1440px] px-4 sm:px-6 py-6">
        {authNotice && (
          <div className="mb-5 flex items-center justify-between gap-4 rounded-xl border border-amber-500/40 bg-amber-950/20 px-4 py-3 text-sm text-amber-200">
            <span>{authNotice}</span>
            <button
              type="button"
              onClick={() => setAuthNotice(null)}
              className="rounded-md border border-amber-400/40 px-3 py-1 text-xs font-semibold hover:bg-amber-900/30 cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {evalError && (
          <div className="mb-5 flex items-center justify-between rounded-xl border border-rose-500/40 bg-rose-950/20 px-4 py-3 text-sm text-rose-300">
            <span>{evalError}</span>
            <button
              type="button"
              onClick={() => runEvaluation(Boolean(user))}
              className="rounded-md border border-rose-400/40 px-3 py-1 text-xs font-semibold hover:bg-rose-900/30 cursor-pointer"
            >
              Retry Evaluation
            </button>
          </div>
        )}

        {(activeTab === 'history' || activeTab === 'compare') && (
          <HistoryAndCompare
            mode={activeTab}
            isSignedIn={Boolean(user)}
            isLocalMode={useLocalHistory}
            onSignIn={handleSignIn}
            items={historyItems}
            isLoading={isHistoryLoading}
            verdictFilter={verdictFilter}
            onChangeVerdictFilter={setVerdictFilter}
            searchQuery={searchQuery}
            onChangeSearchQuery={setSearchQuery}
            selectedCompareIds={selectedCompareIds}
            onToggleCompareId={(id) => {
              setSelectedCompareIds((prev) =>
                prev.includes(id)
                  ? prev.filter((item) => item !== id)
                  : prev.length < 3
                    ? [...prev, id]
                    : prev,
              );
            }}
            comparisonData={comparisonData}
            onOpenReport={(id) => handleOpenSavedReport(id, false)}
            onPrintReport={(id) => handleOpenSavedReport(id, true)}
            onDeleteReport={handleDeleteSavedReport}
            onGoToCompare={handleRunCompare}
            onGoToDiagnostics={() => setActiveTab('diagnostics')}
          />
        )}

        {activeTab === 'range' && (
          <div className="space-y-6">
            {report ? (
              <RangeSimulator
                report={report}
                isSignedIn={Boolean(user)}
                onAddSavedScenario={handleAddSavedScenario}
                onRemoveSavedScenario={handleRemoveSavedScenario}
              />
            ) : (
              <div className="rounded-xl border border-[#1E293B] bg-[#111827] p-8 text-center text-sm text-slate-400">
                Run a vehicle battery evaluation first to unlock the interactive Physics-ML Range Simulator.
              </div>
            )}
          </div>
        )}

        {activeTab === 'diagnostics' && (
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            <ParameterRail
              presets={presets}
              draft={draft}
              onChangeDraft={setDraft}
              onSelectPreset={handleSelectPreset}
              onRunEvaluation={(overrideDraft) => runEvaluation(Boolean(user), overrideDraft)}
              onReset={() => setDraft(DEFAULT_DRAFT)}
              isEvaluating={isEvaluating}
            />

            <div className="flex-1 min-w-0 w-full space-y-6">
              {isEvaluating && !report ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="h-[260px] animate-pulse rounded-xl bg-[#111827] border border-[#1E293B]" />
                  <div className="h-[260px] animate-pulse rounded-xl bg-[#111827] border border-[#1E293B]" />
                </div>
              ) : report ? (
                <>
                  <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-950/15 px-4 py-3 text-xs leading-relaxed text-amber-100">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                    <span>
                      <strong>Estimate notice:</strong> SoH is estimated from mileage, vehicle model, charging and climate inputs. It is not a capacity measurement. Typical error on real used-EV certificates is about ±2.8% SoH (±3.4% for an unseen model). Use live OBD/BMS data or a battery test for a verified reading.
                    </span>
                  </div>

                  {/* Top Row: SoH Gauge + Actionable Buyer Verdict */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                    <section className="md:col-span-5 rounded-xl border border-[#1E293B] bg-[#111827] p-6 flex flex-col justify-between">
                      <div className="flex items-baseline justify-between border-b border-[#1E293B] pb-3">
                        <h3 className="font-display text-base font-semibold text-slate-50">
                          Pack State of Health
                        </h3>
                        <span className="font-mono-tabular text-xs text-slate-400">
                          {report.diagnosis.equivalent_full_cycles.toFixed(0)} eq. cycles
                        </span>
                      </div>

                      <div className="py-3">
                        <SohArcGauge
                          sohPercent={report.diagnosis.predicted_soh_percent}
                          usableKwh={report.diagnosis.usable_capacity_kwh}
                          nominalKwh={report.diagnosis.nominal_capacity_kwh}
                          verdict={report.diagnosis.verdict}
                        />
                      </div>

                      <div className="flex items-center justify-between border-t border-[#1E293B] pt-3 text-xs">
                        <span className="text-slate-400">Remaining Useful Life (to 70% SoH)</span>
                        <span className="font-mono-tabular font-semibold text-slate-100">
                          {report.diagnosis.rul_cycles_remaining} cycles
                        </span>
                      </div>
                    </section>

                    <section className="md:col-span-7 rounded-xl border border-[#1E293B] bg-[#111827] p-6 flex flex-col justify-between">
                      <div className="flex items-start justify-between gap-4 border-b border-[#1E293B] pb-4">
                        <div>
                          <div className="text-xs text-slate-400">Buyer Decision Verdict</div>
                          <div className="mt-1">
                            {renderVerdictBadge(report.diagnosis.verdict)}
                          </div>
                        </div>

                        <div className="text-right">
                          <div className="text-xs text-slate-400">Recommended Capital Buffer</div>
                          <div className="mt-1 font-mono-tabular text-2xl font-bold text-slate-50">
                            ${report.diagnosis.recommended_buffer_usd.toLocaleString()}
                          </div>
                        </div>
                      </div>

                      <p className="py-4 text-sm leading-relaxed text-slate-300">
                        {report.diagnosis.verdict_rationale}
                      </p>

                      <div className="grid grid-cols-3 gap-3 border-t border-[#1E293B] pt-4 text-xs">
                        <div>
                          <div className="text-slate-400">Baseline Real Range</div>
                          <div className="mt-0.5 font-mono-tabular text-base font-semibold text-cyan-400">
                            {report.baseline_simulation.simulated_range_km.toFixed(0)} km
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">Factory Claim</div>
                          <div className="mt-0.5 font-mono-tabular text-base font-semibold text-slate-200">
                            {report.inputs.factory_claimed_range_km.toFixed(0)} km
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">EoL Threshold (80%)</div>
                          <div className="mt-0.5 font-mono-tabular text-base font-semibold text-slate-200">
                            {report.diagnosis.eol_threshold_crossed ? 'Crossed' : 'Above Floor'}
                          </div>
                        </div>
                      </div>
                    </section>
                  </div>

                  {/* TreeSHAP Attribution */}
                  <ShapDriversPanel
                    drivers={report.shap_drivers}
                    sohPercent={report.diagnosis.predicted_soh_percent}
                  />

                  {/* 8-Year Trajectory */}
                  <DegradationChart
                    data={report.degradation_curve}
                    currentCycles={report.diagnosis.equivalent_full_cycles}
                    currentSoh={report.diagnosis.predicted_soh_percent}
                  />

                  {/* Interactive Range Simulator */}
                  <RangeSimulator
                    report={report}
                    isSignedIn={Boolean(user)}
                    onAddSavedScenario={handleAddSavedScenario}
                    onRemoveSavedScenario={handleRemoveSavedScenario}
                  />
                </>
              ) : (
                <div className="rounded-xl border border-[#1E293B] bg-[#111827] p-10 text-center">
                  <h2 className="font-display text-xl font-semibold text-slate-50">
                    Select a Preset EV or Upload an OBD-II Log
                  </h2>
                  <p className="mt-2 text-sm text-slate-400">
                    Choose a vehicle preset from the left rail and click Run Evaluation to inspect battery health, TreeSHAP drivers, and real-world range.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Dedicated Print / PDF Inspection Sheet */}
      <PrintInspectionReport report={report} />

      {/* ML Model Benchmark & Dataset Audit Modal */}
      <ModelBenchmarkModal
        isOpen={isBenchmarkOpen}
        onClose={() => setIsBenchmarkOpen(false)}
      />
    </div>
  );
}
