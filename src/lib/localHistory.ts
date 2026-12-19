import type {
  ComparisonResponse,
  EvaluationHistoryItem,
  EvaluationReport,
} from '../types/voltcheck';

const STORAGE_KEY = 'voltcheck_local_evaluations_v1';
const MAX_LOCAL_ITEMS = 30;

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function computeScenarioRangeKm(
  usableKwh: number,
  baseWhPerKm: number,
  ambientTempC: number,
  hvacActive: boolean,
  highwayPercentage: number,
  payloadKg: number,
): number {
  let phiTemp = 1.0;
  if (ambientTempC < 20) {
    const coldDelta = 20 - ambientTempC;
    phiTemp = 1.0 + 0.0085 * coldDelta + 0.00022 * Math.pow(coldDelta, 2);
  } else if (ambientTempC > 26) {
    const hotDelta = ambientTempC - 26;
    phiTemp = 1.0 + 0.0075 * hotDelta + 0.00018 * Math.pow(hotDelta, 2);
  }

  let phiHvac = 1.0;
  if (hvacActive) {
    if (ambientTempC < 15) {
      const heatingLoad = 15 - ambientTempC;
      phiHvac = 1.08 + Math.min(0.28, heatingLoad * 0.0092);
    } else if (ambientTempC > 24) {
      const coolingLoad = ambientTempC - 24;
      phiHvac = 1.05 + Math.min(0.2, coolingLoad * 0.0095);
    } else {
      phiHvac = 1.04;
    }
  }

  const hwy = clamp(highwayPercentage, 0, 1);
  const phiSpeed = 0.96 + hwy * 0.275;
  const extraPayload = Math.max(0, payloadKg - 75);
  const phiPayload = 1.0 + (extraPayload / 100) * 0.012;
  const adjustedWhPerKm = baseWhPerKm * phiTemp * phiHvac * phiSpeed * phiPayload;
  return round1((usableKwh * 1000) / adjustedWhPerKm);
}

export function loadLocalEvaluations(): EvaluationReport[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as EvaluationReport[]) : [];
  } catch {
    return [];
  }
}

function persistLocalEvaluations(items: EvaluationReport[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_LOCAL_ITEMS)));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts
  }
}

export function saveLocalEvaluation(report: EvaluationReport): EvaluationReport {
  const existing = loadLocalEvaluations();
  const id =
    report.id && report.id.startsWith('local-')
      ? report.id
      : `local-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;

  const saved: EvaluationReport = {
    ...report,
    id,
    persisted: true,
    created_at: report.created_at || new Date().toISOString(),
  };

  // Avoid duplicate entries when the exact same vehicle snapshot is already saved at the top
  const deduped = existing.filter((item) => {
    if (item.id === id) return false;
    const sameVehicle =
      item.vehicle_label === saved.vehicle_label &&
      item.inputs.odometer_km === saved.inputs.odometer_km &&
      item.inputs.age_months === saved.inputs.age_months &&
      item.inputs.dc_fast_charge_ratio === saved.inputs.dc_fast_charge_ratio &&
      item.inputs.avg_ambient_temp_c === saved.inputs.avg_ambient_temp_c &&
      item.inputs.avg_depth_of_discharge === saved.inputs.avg_depth_of_discharge;
    return !sameVehicle;
  });

  const next = [saved, ...deduped].slice(0, MAX_LOCAL_ITEMS);
  persistLocalEvaluations(next);
  return saved;
}

export function deleteLocalEvaluation(id: string): EvaluationReport[] {
  const next = loadLocalEvaluations().filter((item) => item.id !== id);
  persistLocalEvaluations(next);
  return next;
}

export function getLocalEvaluationById(id: string): EvaluationReport | null {
  return loadLocalEvaluations().find((item) => item.id === id) ?? null;
}

export function filterLocalHistoryItems(
  reports: EvaluationReport[],
  verdictFilter: string,
  searchQuery: string,
): EvaluationHistoryItem[] {
  const q = searchQuery.trim().toLowerCase();
  return reports
    .filter((r) => {
      if (verdictFilter !== 'All' && r.diagnosis.verdict !== verdictFilter) return false;
      if (q) {
        const hay = `${r.vehicle_label} ${r.location_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((r) => ({
      id: r.id ?? '',
      vehicle_label: r.vehicle_label,
      location_label: r.location_label,
      odometer_km: r.inputs.odometer_km,
      age_months: r.inputs.age_months,
      predicted_soh_percent: r.diagnosis.predicted_soh_percent,
      usable_capacity_kwh: r.diagnosis.usable_capacity_kwh,
      nominal_capacity_kwh: r.diagnosis.nominal_capacity_kwh,
      rul_cycles_remaining: r.diagnosis.rul_cycles_remaining,
      verdict: r.diagnosis.verdict,
      recommended_buffer_usd: r.diagnosis.recommended_buffer_usd,
      asking_price_usd: r.asking_price_usd ?? null,
      primary_driver: r.shap_drivers[0]?.factor ?? 'Cumulative Cycle Count',
      created_at: r.created_at,
    }));
}

export function buildLocalComparison(
  reports: EvaluationReport[],
  ids: string[],
): ComparisonResponse | null {
  const selected = ids
    .map((id) => reports.find((r) => r.id === id))
    .filter((r): r is EvaluationReport => Boolean(r));

  if (selected.length < 2) return null;

  const vehicles = selected.map((r) => {
    const topDriver = r.shap_drivers[0];
    return {
      id: r.id ?? '',
      vehicle_label: r.vehicle_label,
      location_label: r.location_label,
      odometer_km: r.inputs.odometer_km,
      age_months: r.inputs.age_months,
      asking_price_usd: r.asking_price_usd ?? null,
      predicted_soh_percent: r.diagnosis.predicted_soh_percent,
      usable_capacity_kwh: r.diagnosis.usable_capacity_kwh,
      nominal_capacity_kwh: r.diagnosis.nominal_capacity_kwh,
      rul_cycles_remaining: r.diagnosis.rul_cycles_remaining,
      verdict: r.diagnosis.verdict,
      recommended_buffer_usd: r.diagnosis.recommended_buffer_usd,
      top_shap_driver: topDriver
        ? `${topDriver.factor} (${topDriver.impact_pct}%)`
        : 'Cumulative Cycle Count',
      scenario_ranges_km: {
        city_21c: computeScenarioRangeKm(
          r.diagnosis.usable_capacity_kwh,
          r.inputs.base_wh_per_km,
          21,
          false,
          0,
          75,
        ),
        highway_110kmh: computeScenarioRangeKm(
          r.diagnosis.usable_capacity_kwh,
          r.inputs.base_wh_per_km,
          20,
          true,
          1,
          150,
        ),
        winter_minus_7c: computeScenarioRangeKm(
          r.diagnosis.usable_capacity_kwh,
          r.inputs.base_wh_per_km,
          -7,
          true,
          1,
          150,
        ),
      },
    };
  });

  const bestSoh = vehicles.reduce((best, curr) =>
    curr.predicted_soh_percent > best.predicted_soh_percent ? curr : best,
  );
  const lowestBuffer = vehicles.reduce((best, curr) =>
    curr.recommended_buffer_usd < best.recommended_buffer_usd ? curr : best,
  );

  return {
    vehicles,
    best_soh_id: bestSoh.id,
    lowest_buffer_id: lowestBuffer.id,
  };
}
