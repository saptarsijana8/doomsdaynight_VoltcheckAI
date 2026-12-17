import {
  Check,
  CheckCircle,
  Clock,
  Copy,
  Database,
  RefreshCw,
  Terminal,
  X,
  XOctagon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ModelBenchmarkResponse } from '../types/voltcheck';

interface ModelBenchmarkModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ModelBenchmarkModal({ isOpen, onClose }: ModelBenchmarkModalProps) {
  const [data, setData] = useState<ModelBenchmarkResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const fetchBenchmark = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/ml/benchmark');
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message ?? 'Failed to load benchmark report.');
      }
      setData(json as ModelBenchmarkResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach /api/ml/benchmark.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    fetchBenchmark();
  }, [isOpen, fetchBenchmark]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleCopyCommand = async () => {
    if (!data?.training_command) return;
    try {
      await navigator.clipboard.writeText(data.training_command);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      setCopiedCmd(false);
    }
  };

  if (!isOpen) return null;

  const audit = data?.dataset_audit;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="benchmark-modal-title"
        className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#1E293B] bg-[#111827] text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-[#1E293B] bg-[#111827] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-[#0B0E17] text-cyan-400">
              <Database className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id="benchmark-modal-title" className="font-display text-base font-semibold text-slate-50">
                ML Model Benchmark & Dataset Audit
              </h2>
              <p className="text-xs text-slate-400">
                Real-data validation across ml-service/data & serialized model artifacts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchBenchmark}
              disabled={isLoading}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500 hover:text-cyan-300 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close model benchmark modal"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[#334155] bg-[#0B0E17] text-slate-400 hover:border-slate-500 hover:text-slate-100 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {error && (
            <div className="flex items-center gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
              <XOctagon className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {isLoading && !data ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((idx) => (
                  <div key={idx} className="h-20 rounded-lg border border-[#1E293B] bg-[#0B0E17] animate-pulse" />
                ))}
              </div>
              <div className="h-48 rounded-lg border border-[#1E293B] bg-[#0B0E17] animate-pulse" />
            </div>
          ) : data && audit ? (
            <>
              {/* Empirical Dataset Audit Summary */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Ingested Training Dataset Audit
                  </h3>
                  <span className="font-mono-tabular text-xs text-slate-400">
                    Mode: <strong className="text-cyan-300 font-medium">{data.dataset_mode}</strong>
                    {' · '}
                    Bridge:{' '}
                    <strong className="text-slate-200 font-medium">
                      {data.ml_service_bridge === 'configured' ? 'FastAPI ML Service' : 'Local TS Calibrated Fallback'}
                    </strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-[#1E293B] bg-[#0B0E17] p-3.5">
                    <div className="text-[11px] text-slate-400">Valid Training Rows</div>
                    <div className="mt-1 font-mono-tabular text-xl font-bold text-slate-50">
                      {audit.total_valid_rows.toLocaleString()}
                    </div>
                    <div className="mt-1 font-mono-tabular text-[11px] text-slate-400">
                      {audit.total_raw_rows.toLocaleString()} raw ·{' '}
                      <span className="text-amber-400">{audit.dropped_outlier_rows} dropped (&lt;30% SoH)</span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#1E293B] bg-[#0B0E17] p-3.5">
                    <div className="text-[11px] text-slate-400">Lab Cells / Groups</div>
                    <div className="mt-1 font-mono-tabular text-xl font-bold text-slate-50">
                      {audit.unique_cells}
                    </div>
                    <div className="mt-1 font-mono-tabular text-[11px] text-slate-400">
                      scored leave-one-cell-out
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#1E293B] bg-[#0B0E17] p-3.5">
                    <div className="text-[11px] text-slate-400">Thermal Chambers</div>
                    <div className="mt-1 font-mono-tabular text-xl font-bold text-slate-50">
                      {audit.temperatures_c.length} temps
                    </div>
                    <div className="mt-1 font-mono-tabular text-[11px] text-slate-400 truncate">
                      {audit.temperatures_c.length > 0
                        ? audit.temperatures_c.map((t) => `${t}°C`).join(' · ')
                        : 'N/A'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-[#1E293B] bg-[#0B0E17] p-3.5">
                    <div className="text-[11px] text-slate-400">Retained SoH / EIS Span</div>
                    <div className="mt-1 font-mono-tabular text-xl font-bold text-slate-50">
                      {audit.soh_range_pct ? `${audit.soh_range_pct[0]}–${audit.soh_range_pct[1]}%` : '—'}
                    </div>
                    <div className="mt-1 font-mono-tabular text-[11px] text-slate-400 truncate">
                      {audit.re_range_ohm && audit.rct_range_ohm
                        ? `Re ${audit.re_range_ohm[0]}–${audit.re_range_ohm[1]} Ω`
                        : `${audit.files_detected.length} CSV file(s)`}
                    </div>
                  </div>
                </div>

                {audit.files_detected.length > 0 && (
                  <div className="rounded-lg border border-[#1E293B] bg-[#0B0E17] px-3.5 py-2.5 text-xs">
                    {audit.files_detected.map((file) => (
                      <div
                        key={file.filename}
                        className="flex flex-wrap items-center justify-between gap-2 py-1"
                      >
                        <span className="font-mono-tabular text-cyan-300 font-medium">
                          ml-service/data/{file.filename}
                        </span>
                        <span className="font-mono-tabular text-slate-400">
                          {(file.size_bytes / 1024).toFixed(1)} KB · {file.valid_rows.toLocaleString()} /{' '}
                          {file.raw_rows.toLocaleString()} rows retained · {file.dropped_outlier_rows} filtered
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Model Benchmark Matrix */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Real Used-EV Pack Benchmark Matrix (5-fold by car)
                  </h3>
                  <div className="flex items-center gap-1.5 text-xs font-mono-tabular">
                    {data.status === 'trained' ? (
                      <>
                        <CheckCircle className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span className="text-emerald-300 font-medium">Artifact Report Verified</span>
                      </>
                    ) : (
                      <>
                        <Clock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                        <span className="text-amber-300 font-medium">Awaiting Local Training Run</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-[#1E293B] bg-[#0B0E17]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#1E293B] text-slate-400">
                        <th className="px-4 py-2.5 font-medium">Model Architecture</th>
                        <th className="px-4 py-2.5 font-medium text-right">RMSE (% SoH)</th>
                        <th className="px-4 py-2.5 font-medium text-right">MAE (% SoH)</th>
                        <th className="px-4 py-2.5 font-medium text-right">R²</th>
                        <th className="px-4 py-2.5 font-medium text-right">Skill vs naive</th>
                        <th className="px-4 py-2.5 font-medium text-right">
                          {data.acceptance_criteria.label ?? 'Field tolerance gate'} (RMSE ≤ {data.acceptance_criteria.max_rmse_soh} / R² ≥ {data.acceptance_criteria.min_r2})
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E293B] font-mono-tabular">
                      {data.status === 'trained' && data.benchmarks.length > 0 ? (
                        data.benchmarks.map((row) => {
                          const isWinner = row.model === data.selected_benchmark_model;
                          return (
                            <tr
                              key={row.model}
                              className={isWinner ? 'bg-cyan-950/20 text-slate-100' : 'text-slate-300'}
                            >
                              <td className="px-4 py-2.5 font-sans font-medium">
                                <span>{row.model}</span>
                                {isWinner && (
                                  <span className="ml-2 text-[11px] font-semibold text-cyan-400">
                                    Selected Winner
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-right font-semibold text-slate-100">
                                {row.rmse_soh.toFixed(2)}%
                              </td>
                              <td className="px-4 py-2.5 text-right">{row.mae_soh.toFixed(2)}%</td>
                              <td className="px-4 py-2.5 text-right">{row.r2.toFixed(3)}</td>
                              <td className="px-4 py-2.5 text-right">
                                {row.skill_vs_naive_pct.toFixed(0)}%
                                <span className="ml-1 text-[10px] text-slate-500">
                                  (naive {row.naive_baseline_rmse_soh.toFixed(1)})
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                {row.meets_acceptance_gate ? (
                                  <span className="inline-flex items-center justify-end gap-1 text-emerald-400 font-semibold">
                                    <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>PASS</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center justify-end gap-1 text-rose-400 font-semibold">
                                    <XOctagon className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>FAIL</span>
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        data.candidate_models.map((modelName) => (
                          <tr key={modelName} className="text-slate-400">
                            <td className="px-4 py-2.5 font-sans font-medium text-slate-200">{modelName}</td>
                            <td className="px-4 py-2.5 text-right">—</td>
                            <td className="px-4 py-2.5 text-right">—</td>
                            <td className="px-4 py-2.5 text-right">—</td>
                            <td className="px-4 py-2.5 text-right">—</td>
                            <td className="px-4 py-2.5 text-right">
                              <span className="inline-flex items-center justify-end gap-1 text-amber-300">
                                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Pending Run</span>
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {data.status === 'trained' && (
                  <div className="space-y-3">
                    {data.benchmarks[0] && (
                      <p className="text-xs leading-relaxed text-slate-400">
                        {data.benchmarks[0].evaluation === 'leave_one_cell_out'
                          ? 'Every cell is scored by a model that never saw it (leave-one-cell-out). Random row splits are not used because rows from one cell are near-duplicates.'
                          : 'Scored with shuffled 5-fold cross-validation.'}
                        {data.cohort && (
                          <>
                            {' '}Cohort: <strong className="text-slate-200">{data.cohort.cells_used} of {data.cohort.cells_total}</strong> cells
                            ({data.cohort.rows_used.toLocaleString()} rows) that share the standard ~2&nbsp;Ah protocol; SoH is measured against each
                            cell&apos;s own starting capacity.
                          </>
                        )}
                        {data.eis_ablation && (
                          <>
                            {' '}Adding EIS resistances changes unseen-cell RMSE from {data.eis_ablation.rmse_without_eis} to {data.eis_ablation.rmse_with_eis}.
                          </>
                        )}
                      </p>
                    )}
                    {data.serving_model_validation && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-950/15 p-3 text-xs leading-relaxed text-slate-300">
                        <strong className="text-amber-300">
                          {data.serving_model_validation.basis === 'real_data'
                            ? 'Real-data base model + transparent stress adjustments.'
                            : 'Served model is a physics prior, not a validated predictor.'}
                        </strong>{' '}
                        {data.serving_model_validation.note} Validated on real data:{' '}
                        <span className="font-mono-tabular text-cyan-300">
                          {data.serving_model_validation.real_data_validated_features.join(', ')}
                        </span>
                        . Bounded adjustments (not in this dataset):{' '}
                        <span className="font-mono-tabular text-slate-200">
                          {data.serving_model_validation.unvalidated_features.join(', ')}
                        </span>
                        .
                      </div>
                    )}
                    {data.stretch_criteria && (
                      <div className="rounded-lg border border-slate-700 bg-[#0B0E17] px-3.5 py-2.5 text-xs text-slate-400">
                        <strong className="text-slate-200">Original stretch target</strong> (RMSE &lt; {data.stretch_criteria.max_rmse_soh}, R² &gt; {data.stretch_criteria.min_r2}):{' '}
                        <span className="font-semibold text-rose-400">{data.stretch_criteria.met ? 'MET' : 'NOT MET'}</span>. {data.stretch_criteria.note}
                      </div>
                    )}
                    {data.unseen_model_benchmark && (
                      <div className="rounded-lg border border-[#1E293B] bg-[#0B0E17] px-3.5 py-2.5 text-xs leading-relaxed text-slate-400">
                        <strong className="text-slate-200">Unseen vehicle model check ({data.unseen_model_benchmark.model}, leave-model-out):</strong>{' '}
                        RMSE <span className="font-mono-tabular text-slate-100">{data.unseen_model_benchmark.rmse_soh.toFixed(2)}</span>, MAE{' '}
                        <span className="font-mono-tabular text-slate-100">{data.unseen_model_benchmark.mae_soh.toFixed(2)}</span>, R²{' '}
                        <span className="font-mono-tabular text-slate-100">{data.unseen_model_benchmark.r2.toFixed(3)}</span>, skill vs naive{' '}
                        <span className="font-mono-tabular text-slate-100">{data.unseen_model_benchmark.skill_vs_naive_pct.toFixed(1)}%</span>. {data.unseen_model_benchmark.note}
                      </div>
                    )}
                  </div>
                )}

                {data.status === 'trained' && data.lab_benchmarks && data.lab_benchmarks.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Supporting NASA Lab-Cell Check (leave-one-cell-out)
                    </h4>
                    <div className="overflow-x-auto rounded-lg border border-[#1E293B] bg-[#0B0E17]">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#1E293B] text-slate-400">
                            <th className="px-4 py-2 font-medium">Model</th>
                            <th className="px-4 py-2 font-medium text-right">RMSE (pp)</th>
                            <th className="px-4 py-2 font-medium text-right">MAE (pp)</th>
                            <th className="px-4 py-2 font-medium text-right">R²</th>
                            <th className="px-4 py-2 font-medium text-right">Skill vs naive</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E293B] font-mono-tabular text-slate-300">
                          {data.lab_benchmarks.map((row) => (
                            <tr key={`lab-${row.model}`}>
                              <td className="px-4 py-2 font-sans font-medium">{row.model}</td>
                              <td className="px-4 py-2 text-right">{row.rmse_soh.toFixed(2)}</td>
                              <td className="px-4 py-2 text-right">{row.mae_soh.toFixed(2)}</td>
                              <td className="px-4 py-2 text-right">{row.r2.toFixed(3)}</td>
                              <td className="px-4 py-2 text-right">{row.skill_vs_naive_pct.toFixed(0)}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      NASA cells test cycle/temperature behavior only. They are not mixed into the served pack model.
                    </p>
                  </div>
                )}

                {data.status === 'awaiting_training' && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-950/15 p-4 space-y-2.5">
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Real NASA PCoE data (<strong className="font-mono-tabular text-slate-100">{audit.total_valid_rows.toLocaleString()}</strong> valid rows) is staged in{' '}
                      <code className="font-mono-tabular text-cyan-300">ml-service/data/</code>, while{' '}
                      <code className="font-mono-tabular text-slate-200">ml-service/artifacts/benchmark_report.json</code>{' '}
                      has not been generated yet. Run the training benchmark locally or via Docker Compose to lock in real RMSE, MAPE, R², and TreeSHAP weights:
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-md border border-[#1E293B] bg-[#0B0E17] px-3 py-2">
                      <div className="flex items-center gap-2 overflow-x-auto font-mono-tabular text-[11px] text-cyan-300">
                        <Terminal className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                        <code className="whitespace-nowrap">{data.training_command}</code>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyCommand}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-[#334155] bg-[#111827] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-500 cursor-pointer"
                      >
                        {copiedCmd ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Feature & Leakage Guardrail Footer */}
              <section className="rounded-lg border border-[#1E293B] bg-[#0B0E17] px-4 py-3 text-xs text-slate-400 space-y-1">
                <div className="font-medium text-slate-200">
                  Benchmark Features &amp; Scoring
                </div>
                <div className="font-mono-tabular text-[11px] text-cyan-300">
                  {data.benchmark_features.join(' · ')}
                </div>
                <p className="text-[11px] text-slate-400">
                  The served base model predicts SoH from mileage and vehicle model using 3,022 real single-car certificates. Age, DC fast-charge share, ambient temperature and depth of discharge are bounded stress adjustments. NASA lab cells are reported separately as a cycle/temperature check; per-cell EIS resistances are excluded because they act as a cell fingerprint.
                </p>
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
