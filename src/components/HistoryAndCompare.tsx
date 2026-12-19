import { CheckCircle, AlertTriangle, XOctagon, Trash2, Printer, ArrowRightLeft } from 'lucide-react';
import { useState } from 'react';
import type { ComparisonResponse, EvaluationHistoryItem, VerdictType } from '../types/voltcheck';

interface HistoryAndCompareProps {
  mode: 'history' | 'compare';
  isSignedIn: boolean;
  isLocalMode?: boolean;
  onSignIn: () => void;
  items: EvaluationHistoryItem[];
  isLoading: boolean;
  verdictFilter: string;
  onChangeVerdictFilter: (v: string) => void;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  selectedCompareIds: string[];
  onToggleCompareId: (id: string) => void;
  comparisonData: ComparisonResponse | null;
  onOpenReport: (id: string) => void;
  onPrintReport: (id: string) => void;
  onDeleteReport: (id: string) => void;
  onGoToCompare: () => void;
  onGoToDiagnostics: () => void;
}

export function VerdictInline({ verdict }: { verdict: VerdictType }) {
  if (verdict === 'Buy') {
    return (
      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
        <CheckCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Buy</span>
      </span>
    );
  }
  if (verdict === 'Negotiate') {
    return (
      <span className="inline-flex items-center gap-1.5 font-medium text-amber-400">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Negotiate</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-rose-400">
      <XOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Avoid</span>
    </span>
  );
}

export function HistoryAndCompare({
  mode,
  isSignedIn,
  isLocalMode = false,
  onSignIn,
  items,
  isLoading,
  verdictFilter,
  onChangeVerdictFilter,
  searchQuery,
  onChangeSearchQuery,
  selectedCompareIds,
  onToggleCompareId,
  comparisonData,
  onOpenReport,
  onPrintReport,
  onDeleteReport,
  onGoToCompare,
  onGoToDiagnostics,
}: HistoryAndCompareProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (!isSignedIn && !isLocalMode) {
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-[#1E293B] bg-[#111827] p-8 text-center">
        <h2 className="font-display text-xl font-semibold text-slate-50">
          {mode === 'history' ? 'Saved Evaluation History' : 'Side-by-Side Vehicle Comparison'}
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Sign in with your Google account to save battery health reports to Cloud SQL PostgreSQL, inspect past evaluations, and compare up to three vehicles side by side.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="mt-5 inline-flex items-center justify-center rounded-lg bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  if (mode === 'compare') {
    if (!comparisonData || comparisonData.vehicles.length < 2) {
      return (
        <div className="mx-auto max-w-2xl rounded-xl border border-[#1E293B] bg-[#111827] p-8 text-center">
          <h2 className="font-display text-xl font-semibold text-slate-50">
            Side-by-Side Comparison Matrix
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            Select 2 or 3 saved evaluations in the History tab to compare State of Health, capital buffers, SHAP risk drivers, and real-world winter/highway range.
          </p>
          <button
            type="button"
            onClick={onGoToDiagnostics}
            className="mt-5 inline-flex items-center rounded-lg border border-[#334155] bg-[#0B0E17] px-4 py-2 text-sm font-medium text-slate-200 hover:border-cyan-500 cursor-pointer"
          >
            Back to Diagnostics
          </button>
        </div>
      );
    }

    const vehicles = comparisonData.vehicles;
    return (
      <section className="rounded-xl border border-[#1E293B] bg-[#111827] p-6 overflow-x-auto">
        <div className="flex items-center justify-between border-b border-[#1E293B] pb-4 mb-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-slate-50">
              Multi-Vehicle Battery Comparison
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Comparing {vehicles.length} saved inspections across health, financial risk, and real-world range
            </p>
          </div>
        </div>

        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#1E293B] text-xs text-slate-400">
              <th className="py-3 pr-4 font-medium">Diagnostic Metric</th>
              {vehicles.map((v) => (
                <th key={v.id} className="py-3 px-4 font-semibold text-slate-100">
                  <div>{v.vehicle_label}</div>
                  <div className="mt-0.5 text-[11px] font-normal text-slate-400">
                    {v.location_label} · {v.odometer_km.toLocaleString()} km
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E293B] font-mono-tabular">
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Predicted State of Health</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4">
                  <span
                    className={
                      v.id === comparisonData.best_soh_id
                        ? 'text-emerald-400 font-bold'
                        : 'text-slate-100'
                    }
                  >
                    {v.predicted_soh_percent.toFixed(1)}%
                  </span>
                  {v.id === comparisonData.best_soh_id && (
                    <span className="ml-2 font-sans text-[11px] text-emerald-400">Highest SoH</span>
                  )}
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Usable / Nominal Capacity</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4 text-slate-200">
                  {v.usable_capacity_kwh.toFixed(1)} / {v.nominal_capacity_kwh.toFixed(1)} kWh
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Remaining Useful Life</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4 text-slate-200">
                  {v.rul_cycles_remaining} cycles
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Buyer Verdict</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4 font-sans">
                  <VerdictInline verdict={v.verdict} />
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Recommended Capital Buffer</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4">
                  <span
                    className={
                      v.id === comparisonData.lowest_buffer_id
                        ? 'text-emerald-400 font-semibold'
                        : 'text-slate-100'
                    }
                  >
                    ${v.recommended_buffer_usd.toLocaleString()}
                  </span>
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Primary SHAP Driver</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4 font-sans text-xs text-slate-300">
                  {v.top_shap_driver}
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">City Commute Range (21°C)</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4 text-cyan-300">
                  {v.scenario_ranges_km.city_21c.toFixed(0)} km
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Highway Cruise Range (110 km/h)</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4 text-slate-200">
                  {v.scenario_ranges_km.highway_110kmh.toFixed(0)} km
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-3 pr-4 font-sans text-slate-300">Sub-Zero Winter Range (-7°C)</td>
              {vehicles.map((v) => (
                <td key={v.id} className="py-3 px-4 text-amber-300">
                  {v.scenario_ranges_km.winter_minus_7c.toFixed(0)} km
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-[#1E293B] bg-[#111827] p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E293B] pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-50">
            Saved Evaluation Ledger
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {isLocalMode
              ? 'Stored locally in this browser · Select 2–3 evaluations to compare side by side or open for PDF export'
              : 'Select 2–3 evaluations to compare side by side or open any inspection for PDF export'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="Search vehicle or city..."
            className="rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
          />

          <div className="flex items-center gap-1 rounded-lg bg-[#0B0E17] p-1 border border-[#1E293B]">
            {['All', 'Buy', 'Negotiate', 'Avoid'].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onChangeVerdictFilter(v)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  verdictFilter === v
                    ? 'bg-slate-800 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {v}
              </button>
            ))}
          </div>

          {selectedCompareIds.length >= 2 && (
            <button
              type="button"
              onClick={onGoToCompare}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 cursor-pointer"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Compare Selected ({selectedCompareIds.length}/3)</span>
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2.5 py-4">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="h-11 w-full animate-pulse rounded-lg bg-[#0B0E17]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="py-10 text-center">
          <p className="text-sm text-slate-400">No saved evaluations match your current filter.</p>
          <button
            type="button"
            onClick={onGoToDiagnostics}
            className="mt-4 inline-flex items-center rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 cursor-pointer"
          >
            Run First Evaluation
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#1E293B] text-xs text-slate-400">
                <th className="py-2.5 pr-3 w-8">Cmp</th>
                <th className="py-2.5 pr-4">Vehicle & Location</th>
                <th className="py-2.5 px-3 text-right">Odometer</th>
                <th className="py-2.5 px-3 text-right">SoH %</th>
                <th className="py-2.5 px-3 text-right">RUL Cycles</th>
                <th className="py-2.5 px-3">Primary Driver</th>
                <th className="py-2.5 px-3">Verdict</th>
                <th className="py-2.5 px-3 text-right">Buffer</th>
                <th className="py-2.5 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {items.map((item) => {
                const checked = selectedCompareIds.includes(item.id);
                return (
                  <tr key={item.id} className="hover:bg-[#0B0E17]/70 transition-colors">
                    <td className="py-3 pr-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && selectedCompareIds.length >= 3}
                        onChange={() => onToggleCompareId(item.id)}
                        aria-label={`Select ${item.vehicle_label} for comparison`}
                        className="h-4 w-4 accent-cyan-500 cursor-pointer"
                      />
                    </td>
                    <td className="py-3 pr-4">
                      <button
                        type="button"
                        onClick={() => onOpenReport(item.id)}
                        className="text-left font-medium text-slate-100 hover:text-cyan-400 cursor-pointer"
                      >
                        {item.vehicle_label}
                      </button>
                      <div className="text-xs text-slate-400">
                        {item.location_label} · {new Date(item.created_at).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-300">
                      {item.odometer_km.toLocaleString()} km
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-slate-100">
                      {item.predicted_soh_percent.toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-300">
                      {item.rul_cycles_remaining}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-300">{item.primary_driver}</td>
                    <td className="py-3 px-3 text-xs">
                      <VerdictInline verdict={item.verdict} />
                    </td>
                    <td className="py-3 px-3 text-right font-mono-tabular text-xs text-slate-200">
                      ${item.recommended_buffer_usd.toLocaleString()}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onPrintReport(item.id)}
                          title="Print / Export PDF"
                          className="text-slate-400 hover:text-cyan-400 p-1 cursor-pointer"
                        >
                          <Printer className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {confirmDeleteId === item.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteReport(item.id);
                            }}
                            className="text-xs font-semibold text-rose-400 hover:text-rose-300 cursor-pointer"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            title="Delete Evaluation"
                            className="text-slate-400 hover:text-rose-400 p-1 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
