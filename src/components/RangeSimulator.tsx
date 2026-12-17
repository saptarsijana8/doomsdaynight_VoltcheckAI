import { BookmarkPlus, MapPin, Thermometer, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { optionalAuthFetch } from '../lib/firebase';
import type { EvaluationReport, RangeSimulationResult, SavedSimulationItem } from '../types/voltcheck';

interface RangeSimulatorProps {
  report: EvaluationReport;
  isSignedIn: boolean;
  onAddSavedScenario?: (scenario: SavedSimulationItem) => void;
  onRemoveSavedScenario?: (scenarioId: string) => void;
}

const SCENARIO_PRESETS = [
  { label: 'City Commute 21°C', temp: 21, hvac: false, highway: 0.0, payload: 75 },
  { label: 'Highway 110 km/h', temp: 20, hvac: true, highway: 1.0, payload: 150 },
  { label: 'Extreme Summer 38°C', temp: 38, hvac: true, highway: 0.5, payload: 150 },
  { label: 'Sub-Zero Winter -7°C', temp: -7, hvac: true, highway: 1.0, payload: 150 },
];

export function RangeSimulator({
  report,
  isSignedIn,
  onAddSavedScenario,
  onRemoveSavedScenario,
}: RangeSimulatorProps) {
  const [tempC, setTempC] = useState<number>(report.external_context.weather.current_temp_c);
  const [hvacActive, setHvacActive] = useState<boolean>(true);
  const [highwayPct, setHighwayPct] = useState<number>(0.5);
  const [payloadKg, setPayloadKg] = useState<number>(150);
  const [simResult, setSimResult] = useState<RangeSimulationResult>(report.baseline_simulation);
  const [isSimulating, setIsSimulating] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const evaluationKey = `${report.id ?? 'preview'}:${report.created_at}:${report.diagnosis.predicted_soh_percent}:${report.location_label}`;
  const usableCapacityKwh = report.diagnosis.usable_capacity_kwh;
  const factoryClaimedRangeKm = report.inputs.factory_claimed_range_km;
  const baseWhPerKm = report.inputs.base_wh_per_km;
  const initialWeatherTempC = Math.max(
    -25,
    Math.min(50, Math.round(report.external_context.weather.current_temp_c)),
  );

  useEffect(() => {
    setTempC(initialWeatherTempC);
    setSimResult(report.baseline_simulation);
    setHvacActive(true);
    setHighwayPct(0.5);
    setPayloadKg(150);
    setSaveFeedback(null);
    // Reset simulator controls only when a different evaluation is loaded, not when saved_simulations changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evaluationKey]);

  useEffect(() => {
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setIsSimulating(true);
      try {
        const res = await fetch('/api/range/simulate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            usable_capacity_kwh: usableCapacityKwh,
            factory_claimed_range_km: factoryClaimedRangeKm,
            base_wh_per_km: baseWhPerKm,
            ambient_temp_c: tempC,
            hvac_active: hvacActive,
            highway_percentage: highwayPct,
            payload_kg: payloadKg,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as RangeSimulationResult;
          setSimResult(data);
        }
      } catch {
        // Ignore aborted debounce calls
      } finally {
        setIsSimulating(false);
      }
    }, 150);

    return () => clearTimeout(timer);
  }, [tempC, hvacActive, highwayPct, payloadKg, usableCapacityKwh, factoryClaimedRangeKm, baseWhPerKm]);

  const handleSaveSnapshot = async () => {
    setSaveFeedback(null);
    const scenarioName = `${tempC}°C · ${Math.round(highwayPct * 100)}% Hwy${hvacActive ? ' · HVAC' : ''}`;

    if (report.id && isSignedIn) {
      try {
        const res = await optionalAuthFetch('/api/range/simulate', {
          method: 'POST',
          body: JSON.stringify({
            evaluation_id: report.id,
            save_snapshot: true,
            scenario_name: scenarioName,
            usable_capacity_kwh: report.diagnosis.usable_capacity_kwh,
            factory_claimed_range_km: report.inputs.factory_claimed_range_km,
            base_wh_per_km: report.inputs.base_wh_per_km,
            ambient_temp_c: tempC,
            hvac_active: hvacActive,
            highway_percentage: highwayPct,
            payload_kg: payloadKg,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as RangeSimulationResult;
          onAddSavedScenario?.({
            id: data.simulation_id ?? `sim_${Date.now()}`,
            scenario_name: scenarioName,
            ambient_temp_c: tempC,
            hvac_active: hvacActive,
            highway_percentage: highwayPct,
            payload_kg: payloadKg,
            simulated_range_km: data.simulated_range_km,
            range_retention_percent: data.range_retention_percent,
            consumption_wh_per_km: data.consumption_wh_per_km,
          });
          setSaveFeedback('Scenario saved to report & PDF certificate.');
          return;
        }
      } catch {
        setSaveFeedback('Could not save scenario.');
        return;
      }
    }

    const localId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    onAddSavedScenario?.({
      id: localId,
      scenario_name: scenarioName,
      ambient_temp_c: tempC,
      hvac_active: hvacActive,
      highway_percentage: highwayPct,
      payload_kg: payloadKg,
      simulated_range_km: simResult.simulated_range_km,
      range_retention_percent: simResult.range_retention_percent,
      consumption_wh_per_km: simResult.consumption_wh_per_km,
    });
    setSaveFeedback('Scenario added to report & PDF certificate.');
  };

  const chartData = [
    {
      name: 'Factory Claim',
      km: simResult.factory_claimed_range_km,
      color: '#475569',
    },
    {
      name: 'Simulated Real-World',
      km: simResult.simulated_range_km,
      color: '#06B6D4',
    },
  ];

  const { weather, charging_grid } = report.external_context;

  return (
    <section className="rounded-xl border border-[#1E293B] bg-[#111827] p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E293B] pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-slate-50">
            Physics-ML Real-World Range Simulator
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Adjust ambient temperature, cabin HVAC load, highway split, and payload against{' '}
            <span className="font-mono-tabular text-slate-200">
              {report.diagnosis.usable_capacity_kwh.toFixed(1)} kWh
            </span>{' '}
            usable pack capacity
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {SCENARIO_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setTempC(preset.temp);
                setHvacActive(preset.hvac);
                setHighwayPct(preset.highway);
                setPayloadKg(preset.payload);
              }}
              className="rounded-md border border-[#334155] bg-[#0B0E17] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-500 hover:text-cyan-300 transition-colors cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Controls Column */}
        <div className="lg:col-span-6 space-y-4">
          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300" htmlFor="sim-temp">
                Ambient Temperature
              </label>
              <span className="font-mono-tabular text-cyan-300 font-semibold">{tempC}°C</span>
            </div>
            <input
              id="sim-temp"
              type="range"
              min={-25}
              max={50}
              step={1}
              value={tempC}
              onChange={(e) => setTempC(Number.parseInt(e.target.value, 10))}
              className="cockpit-slider w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300" htmlFor="sim-hwy">
                Highway vs. City Driving Split
              </label>
              <span className="font-mono-tabular text-slate-200">
                {Math.round(highwayPct * 100)}% Highway · {Math.round((1 - highwayPct) * 100)}% City
              </span>
            </div>
            <input
              id="sim-hwy"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={highwayPct}
              onChange={(e) => setHighwayPct(Number.parseFloat(e.target.value))}
              className="cockpit-slider w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <label className="text-slate-300" htmlFor="sim-payload">
                Vehicle Payload & Cargo
              </label>
              <span className="font-mono-tabular text-slate-200">{payloadKg} kg</span>
            </div>
            <input
              id="sim-payload"
              type="range"
              min={0}
              max={500}
              step={25}
              value={payloadKg}
              onChange={(e) => setPayloadKg(Number.parseInt(e.target.value, 10))}
              className="cockpit-slider w-full"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-slate-300">Cabin HVAC (AC / PTC Heater)</span>
            <div className="flex items-center gap-1 rounded-lg bg-[#0B0E17] p-1 border border-[#1E293B]">
              <button
                type="button"
                onClick={() => setHvacActive(false)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  !hvacActive ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Off
              </button>
              <button
                type="button"
                onClick={() => setHvacActive(true)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  hvacActive ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Active
              </button>
            </div>
          </div>

          <div className="pt-2 space-y-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSaveSnapshot}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0B0E17] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500 transition-colors cursor-pointer"
              >
                <BookmarkPlus className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                <span>Add Scenario to Report</span>
              </button>
              {saveFeedback && <span className="text-xs text-emerald-400">{saveFeedback}</span>}
            </div>

            {report.saved_simulations && report.saved_simulations.length > 0 && (
              <div className="rounded-lg border border-[#1E293B] bg-[#0B0E17] p-3 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-400">
                  Included in Printable PDF Certificate ({report.saved_simulations.length})
                </div>
                <div className="divide-y divide-[#1E293B]">
                  {report.saved_simulations.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 py-1.5 text-xs font-mono-tabular"
                    >
                      <span className="font-sans text-slate-200 truncate">{s.scenario_name}</span>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-cyan-400">{s.simulated_range_km.toFixed(0)} km</span>
                        {onRemoveSavedScenario && (
                          <button
                            type="button"
                            onClick={() => onRemoveSavedScenario(s.id)}
                            className="font-sans text-[11px] text-slate-500 hover:text-rose-400 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Live Telemetry Readout & Comparison Column */}
        <div className="lg:col-span-6 space-y-4">
          <div className="grid grid-cols-3 gap-3 border-b border-[#1E293B] pb-4">
            <div>
              <div className="text-[11px] text-slate-400">Real-World Range</div>
              <div className="mt-1 font-mono-tabular text-2xl font-bold text-cyan-400">
                {simResult.simulated_range_km.toFixed(0)} <span className="text-xs font-normal text-slate-400">km</span>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Factory Retention</div>
              <div className="mt-1 font-mono-tabular text-2xl font-bold text-slate-100">
                {simResult.range_retention_percent.toFixed(1)}
                <span className="text-xs font-normal text-slate-400">%</span>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Efficiency Rate</div>
              <div className="mt-1 font-mono-tabular text-2xl font-bold text-slate-100">
                {simResult.consumption_wh_per_km.toFixed(0)}{' '}
                <span className="text-xs font-normal text-slate-400">Wh/km</span>
              </div>
            </div>
          </div>

          <div className={`h-[110px] w-full transition-opacity ${isSimulating ? 'opacity-70' : 'opacity-100'}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 0, right: 24, left: 10, bottom: 0 }}>
                <CartesianGrid stroke="#1E293B" horizontal={false} />
                <XAxis
                  type="number"
                  domain={[
                    0,
                    Math.max(
                      550,
                      Math.ceil(
                        Math.max(simResult.factory_claimed_range_km, simResult.simulated_range_km) / 50,
                      ) * 50,
                    ),
                  ]}
                  tick={{ fill: '#94A3B8', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  stroke="#334155"
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={125}
                  tick={{ fill: '#CBD5E1', fontSize: 11, fontFamily: 'DM Sans' }}
                  stroke="#334155"
                />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                  contentStyle={{
                    backgroundColor: '#161F30',
                    borderColor: '#334155',
                    fontFamily: 'JetBrains Mono, monospace',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="km" radius={[0, 4, 4, 0]} barSize={20}>
                  {chartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 text-xs font-mono-tabular">
            <div className="rounded-lg bg-[#0B0E17] border border-[#1E293B] px-3 py-2">
              <div className="text-[10px] text-slate-400">Thermal Penalty</div>
              <div className="mt-0.5 text-amber-400">{simResult.penalties.temperature_impact_km.toFixed(1)} km</div>
            </div>
            <div className="rounded-lg bg-[#0B0E17] border border-[#1E293B] px-3 py-2">
              <div className="text-[10px] text-slate-400">HVAC Draw</div>
              <div className="mt-0.5 text-amber-400">{simResult.penalties.hvac_impact_km.toFixed(1)} km</div>
            </div>
            <div className="rounded-lg bg-[#0B0E17] border border-[#1E293B] px-3 py-2">
              <div className="text-[10px] text-slate-400">Aero Drag</div>
              <div className="mt-0.5 text-amber-400">{simResult.penalties.speed_impact_km.toFixed(1)} km</div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Environmental & Charging Infrastructure Context Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-[#1E293B] text-xs">
        <div className="flex items-start gap-3">
          <Thermometer className="h-4 w-4 text-cyan-400 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-medium text-slate-200">
              Local Climate Context · {report.location_label}
            </div>
            <div className="mt-0.5 font-mono-tabular text-slate-400">
              Current {weather.current_temp_c.toFixed(1)}°C · 12-mo mean {weather.annual_mean_temp_c.toFixed(1)}°C · {weather.annual_days_above_30c} days/yr above 30°C
              <span className="text-slate-500 ml-1">
                ({weather.source === 'open_meteo' ? 'Open-Meteo Live' : 'Manual Fallback'})
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <Zap className="h-4 w-4 text-cyan-400 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-medium text-slate-200 flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>Public Charging Coverage ({charging_grid.radius_km} km radius)</span>
            </div>
            <div className="mt-0.5 font-mono-tabular text-slate-400">
              {charging_grid.readiness_level === 'Unavailable'
                ? 'Open Charge Map API key optional — add OPEN_CHARGE_MAP_API_KEY in Secrets for live POI counts'
                : `${charging_grid.total_stations} stations · ${charging_grid.dc_fast_chargers_50kw_plus} DC fast chargers (up to ${charging_grid.max_power_kw} kW) · Readiness: ${charging_grid.readiness_level}`}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
