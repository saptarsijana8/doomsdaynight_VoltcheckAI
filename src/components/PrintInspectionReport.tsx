import { Line, LineChart, ReferenceLine, XAxis, YAxis, CartesianGrid } from 'recharts';
import type { EvaluationReport } from '../types/voltcheck';

interface PrintInspectionReportProps {
  report: EvaluationReport | null;
}

export function PrintInspectionReport({ report }: PrintInspectionReportProps) {
  if (!report) return null;

  return (
    <div className="print-only bg-white text-slate-900 p-2 space-y-6">
      <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            VoltCheck AI — Used EV Battery Inspection Certificate
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Vehicle: {report.vehicle_label} · Location: {report.location_label} · Odometer:{' '}
            {report.inputs.odometer_km.toLocaleString()} km · Age: {report.inputs.age_months} months
          </p>
        </div>
        <div className="text-right font-mono-tabular text-xs text-slate-600">
          <div>Report ID: {report.id ? report.id.slice(0, 8) : 'Preview'}</div>
          <div>Generated: {new Date(report.created_at).toLocaleDateString()}</div>
        </div>
      </div>

      {/* Verdict Summary */}
      <div className="print-break-avoid grid grid-cols-4 gap-4 border border-slate-300 rounded-lg p-4">
        <div>
          <div className="text-[11px] text-slate-500">Predicted SoH</div>
          <div className="font-mono-tabular text-2xl font-bold text-slate-900">
            {report.diagnosis.predicted_soh_percent.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-600">
            {report.diagnosis.usable_capacity_kwh.toFixed(1)} / {report.diagnosis.nominal_capacity_kwh.toFixed(1)} kWh
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500">Remaining Useful Life</div>
          <div className="font-mono-tabular text-2xl font-bold text-slate-900">
            {report.diagnosis.rul_cycles_remaining}
          </div>
          <div className="text-xs text-slate-600">cycles to 70% SoH</div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500">Buyer Verdict</div>
          <div className="font-display text-2xl font-bold text-slate-900">
            {report.diagnosis.verdict}
          </div>
          <div className="text-xs text-slate-600">
            {report.diagnosis.eol_threshold_crossed ? 'Below 80% EoL' : 'Above 80% EoL'}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500">Recommended Buffer</div>
          <div className="font-mono-tabular text-2xl font-bold text-slate-900">
            ${report.diagnosis.recommended_buffer_usd.toLocaleString()}
          </div>
          <div className="text-xs text-slate-600">USD risk reserve</div>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-slate-700 border border-slate-200 rounded p-3">
        <strong>Diagnostic Rationale:</strong> {report.diagnosis.verdict_rationale}
      </p>

      <p className="text-[11px] leading-relaxed text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5">
        <strong>Estimate notice:</strong> This report estimates State of Health from mileage, vehicle model, charging and climate inputs. It is not a direct capacity measurement. Typical error on real used-EV certificates is about ±2.8% SoH (±3.4% for an unseen model). Use live OBD/BMS data or a battery test for a verified reading.
      </p>

      {/* SHAP Drivers Table */}
      <div className="print-break-avoid">
        <h2 className="font-display text-base font-bold text-slate-900 mb-2">
          Degradation Driver Breakdown (real-data model + stress adjustments)
        </h2>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-400 text-left text-slate-600">
              <th className="py-1.5 pr-2">Factor Parameter</th>
              <th className="py-1.5 px-2">Evaluated Input</th>
              <th className="py-1.5 px-2 text-right">Relative Impact</th>
              <th className="py-1.5 px-2 text-right">Attributed Loss</th>
              <th className="py-1.5 pl-2">Effect</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 font-mono-tabular">
            {report.shap_drivers.map((d) => (
              <tr key={d.factor}>
                <td className="py-1.5 pr-2 font-sans font-medium text-slate-900">{d.factor}</td>
                <td className="py-1.5 px-2 text-slate-700">{d.evaluated_input}</td>
                <td className="py-1.5 px-2 text-right">{d.impact_pct.toFixed(1)}%</td>
                <td className="py-1.5 px-2 text-right">{d.attributed_soh_loss_pct.toFixed(2)}% SoH</td>
                <td className="py-1.5 pl-2 font-sans text-slate-700">{d.directional_effect}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 8-Year Trajectory Chart (static non-animated SVG for print) */}
      <div className="print-break-avoid">
        <h2 className="font-display text-base font-bold text-slate-900 mb-2">
          8-Year Capacity Retention Trajectory
        </h2>
        <LineChart width={680} height={210} data={report.degradation_curve}>
          <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
          <XAxis dataKey="cycles" tick={{ fill: '#334155', fontSize: 10 }} />
          <YAxis domain={[50, 100]} tick={{ fill: '#334155', fontSize: 10 }} />
          <ReferenceLine y={80} stroke="#D97706" strokeDasharray="4 4" />
          <Line type="monotone" dataKey="gentle_ac_soh" stroke="#059669" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="mixed_soh" stroke="#64748B" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="heavy_dcfc_soh" stroke="#DC2626" strokeDasharray="4 4" dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="evaluated_vehicle_soh" stroke="#0284C7" strokeWidth={2.5} isAnimationActive={false} />
        </LineChart>
      </div>

      {/* Baseline & Saved Range Scenarios Table */}
      <div className="print-break-avoid space-y-2">
        <h2 className="font-display text-base font-bold text-slate-900">
          Real-World Range Impact Scenarios ({report.location_label})
        </h2>
        <div className="border border-slate-300 rounded-lg p-3 text-xs">
          <div className="font-bold text-slate-900 mb-1">
            Local Baseline Mix ({report.external_context.weather.current_temp_c.toFixed(1)}°C Live Ambient)
          </div>
          <div className="font-mono-tabular text-slate-700">
            Simulated Range: {report.baseline_simulation.simulated_range_km.toFixed(0)} km vs. Factory Claim:{' '}
            {report.baseline_simulation.factory_claimed_range_km.toFixed(0)} km (
            {report.baseline_simulation.range_retention_percent.toFixed(1)}% retention ·{' '}
            {report.baseline_simulation.consumption_wh_per_km.toFixed(0)} Wh/km)
          </div>
        </div>

        {report.saved_simulations && report.saved_simulations.length > 0 && (
          <table className="w-full border-collapse text-xs mt-2">
            <thead>
              <tr className="border-b border-slate-400 text-left text-slate-600">
                <th className="py-1.5 pr-2">Saved Scenario</th>
                <th className="py-1.5 px-2 text-right">Temp</th>
                <th className="py-1.5 px-2">HVAC</th>
                <th className="py-1.5 px-2 text-right">Hwy %</th>
                <th className="py-1.5 px-2 text-right">Payload</th>
                <th className="py-1.5 px-2 text-right">Real Range</th>
                <th className="py-1.5 px-2 text-right">Retention</th>
                <th className="py-1.5 pl-2 text-right">Efficiency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-mono-tabular">
              {report.saved_simulations.map((sim) => (
                <tr key={sim.id}>
                  <td className="py-1.5 pr-2 font-sans font-medium text-slate-900">
                    {sim.scenario_name}
                  </td>
                  <td className="py-1.5 px-2 text-right">{sim.ambient_temp_c}°C</td>
                  <td className="py-1.5 px-2 font-sans">{sim.hvac_active ? 'Active' : 'Off'}</td>
                  <td className="py-1.5 px-2 text-right">{Math.round(sim.highway_percentage * 100)}%</td>
                  <td className="py-1.5 px-2 text-right">{sim.payload_kg} kg</td>
                  <td className="py-1.5 px-2 text-right font-bold text-slate-900">
                    {sim.simulated_range_km.toFixed(0)} km
                  </td>
                  <td className="py-1.5 px-2 text-right">{sim.range_retention_percent.toFixed(1)}%</td>
                  <td className="py-1.5 pl-2 text-right">{sim.consumption_wh_per_km.toFixed(0)} Wh/km</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="border-t border-slate-300 pt-3 flex justify-between text-[11px] text-slate-500">
        <span>Methodology: Real used-EV certificate XGBoost/LightGBM baseline + transparent stress adjustments</span>
        <span>Inspector / Buyer Sign-Off: __________________________</span>
      </div>
    </div>
  );
}
