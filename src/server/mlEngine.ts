import type { DegradationCurvePointJson } from '../db/schema.ts';

export interface BatteryEvaluationInput {
  nominal_capacity_kwh: number;
  factory_claimed_range_km?: number;
  base_wh_per_km?: number;
  odometer_km: number;
  age_months: number;
  dc_fast_charge_ratio: number;
  avg_ambient_temp_c: number;
  avg_depth_of_discharge: number;
  equivalent_full_cycles_override?: number;
  battery_chemistry?: string;
  vehicle_model?: string;
  replacement_cost_usd?: number;
}

export interface ShapDriverOutput {
  factor_key: string;
  factor: string;
  evaluated_input: string;
  impact_pct: number;
  attributed_soh_loss_pct: number;
  directional_effect:
    | 'Significantly Accelerated'
    | 'Accelerated'
    | 'Expected Base Wear'
    | 'Expected Shelf Fade'
    | 'Moderate Stress'
    | 'Protective / Positive';
}

export interface BatteryEvaluationOutput {
  predicted_soh_percent: number;
  usable_capacity_kwh: number;
  nominal_capacity_kwh: number;
  rul_cycles_remaining: number;
  eol_threshold_crossed: boolean;
  equivalent_full_cycles: number;
  verdict: 'Buy' | 'Negotiate' | 'Avoid';
  recommended_buffer_usd: number;
  verdict_rationale: string;
  model_version: string;
  shap_top_drivers: ShapDriverOutput[];
  degradation_curve: DegradationCurvePointJson[];
}

export interface RangeSimulationInput {
  usable_capacity_kwh: number;
  factory_claimed_range_km?: number;
  base_wh_per_km?: number;
  ambient_temp_c: number;
  hvac_active: boolean;
  highway_percentage: number;
  payload_kg: number;
}

export interface RangeSimulationOutput {
  simulated_range_km: number;
  factory_claimed_range_km: number;
  range_retention_percent: number;
  consumption_wh_per_km: number;
  penalties: {
    temperature_impact_km: number;
    hvac_impact_km: number;
    speed_impact_km: number;
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function evaluateBattery(input: BatteryEvaluationInput): BatteryEvaluationOutput {
  const nominalKwh = input.nominal_capacity_kwh;
  const baseWhPerKm = input.base_wh_per_km ?? 156.3;
  const chemistry = (input.battery_chemistry ?? 'NMC').toUpperCase();
  const replacementCost = input.replacement_cost_usd ?? 14500;

  // Equivalent full cycles derived from cumulative energy throughput
  const estimatedCycles =
    input.equivalent_full_cycles_override ??
    Math.max(1, (input.odometer_km * (baseWhPerKm / 1000)) / nominalKwh);

  // Chemistry scaling factors are heuristic multiples informed by general Li-ion
  // literature. They are not fitted to the included NASA or used-EV datasets.
  const cycleRateFactor = chemistry === 'LFP' ? 0.72 : chemistry === 'NCA' ? 0.98 : 1.0;
  const thermalSensitivity = chemistry === 'LFP' ? 0.85 : chemistry === 'LMO' ? 1.32 : 1.05;

  // 1. Cycle Aging Component (empirical sqrt + linear SEI growth)
  const rawCycleLoss =
    (0.145 * Math.sqrt(estimatedCycles) + 0.0115 * estimatedCycles) * cycleRateFactor;

  // 2. Calendar Shelf Fade Component
  const rawCalendarLoss = 0.052 * input.age_months + 0.14 * Math.sqrt(input.age_months);

  // 3. DC Fast-Charging High-C-Rate Lithium Plating & Impedance Stress
  const dcRatio = clamp(input.dc_fast_charge_ratio, 0, 1);
  const rawDcfcLoss =
    Math.pow(dcRatio, 1.35) * (3.8 + 0.0052 * estimatedCycles) * (chemistry === 'LFP' ? 0.8 : 1.0);

  // 4. Arrhenius Thermal Stress Above Optimal 20°C Band
  const tempDeviationHot = Math.max(0, input.avg_ambient_temp_c - 20.5);
  const tempDeviationCold = Math.max(0, 5.0 - input.avg_ambient_temp_c);
  const arrheniusFactor = Math.exp(0.055 * tempDeviationHot) - 1;
  const rawThermalLoss =
    (arrheniusFactor * 3.6 + tempDeviationCold * 0.08) *
    (0.45 + input.age_months / 60) *
    thermalSensitivity;

  // 5. High Depth of Discharge (DoD) Cycling Stress
  const dodExcess = Math.max(0, input.avg_depth_of_discharge - 0.5);
  const rawDodLoss = dodExcess * 3.4 * (0.4 + estimatedCycles / 400);

  const totalCapacityLoss = clamp(
    rawCycleLoss + rawCalendarLoss + rawDcfcLoss + rawThermalLoss + rawDodLoss,
    0.5,
    48.0,
  );

  const predictedSoh = round1(clamp(100.0 - totalCapacityLoss, 52.0, 99.6));
  const usableKwh = round1((nominalKwh * predictedSoh) / 100);

  // Remaining Useful Life (equivalent full cycles before reaching 70.0% SoH)
  const lossRatePerCycle = Math.max(0.014, totalCapacityLoss / Math.max(estimatedCycles, 60));
  const sohHeadroomTo70 = Math.max(0, predictedSoh - 70.0);
  const rulCyclesRemaining = Math.round(
    clamp(sohHeadroomTo70 / (lossRatePerCycle * 0.88), 0, 2600),
  );

  // Transparent additive attribution for the formula fallback (not TreeSHAP).
  const rawAttributions = [
    {
      factor_key: 'dc_fast_charge_ratio',
      factor: 'DC Fast Charge Ratio',
      evaluated_input: `${Math.round(dcRatio * 100)}% of lifetime sessions`,
      rawLoss: rawDcfcLoss,
      directional_effect:
        dcRatio >= 0.5
          ? ('Significantly Accelerated' as const)
          : dcRatio >= 0.3
            ? ('Accelerated' as const)
            : ('Protective / Positive' as const),
    },
    {
      factor_key: 'avg_ambient_temp_c',
      factor: 'Ambient Thermal Stress',
      evaluated_input: `Average ${round1(input.avg_ambient_temp_c)}°C operating temp`,
      rawLoss: rawThermalLoss,
      directional_effect:
        input.avg_ambient_temp_c >= 27.5
          ? ('Accelerated' as const)
          : input.avg_ambient_temp_c <= 22.0 && input.avg_ambient_temp_c >= 12.0
            ? ('Protective / Positive' as const)
            : ('Moderate Stress' as const),
    },
    {
      factor_key: 'equivalent_full_cycles',
      factor: 'Cumulative Cycle Count',
      evaluated_input: `${Math.round(estimatedCycles)} full equivalent cycles`,
      rawLoss: rawCycleLoss,
      directional_effect:
        estimatedCycles >= 800
          ? ('Accelerated' as const)
          : ('Expected Base Wear' as const),
    },
    {
      factor_key: 'age_months',
      factor: 'Calendar Age',
      evaluated_input: `${input.age_months} months since production`,
      rawLoss: rawCalendarLoss,
      directional_effect: 'Expected Shelf Fade' as const,
    },
    {
      factor_key: 'avg_depth_of_discharge',
      factor: 'High Depth of Discharge',
      evaluated_input: `Avg ${Math.round(input.avg_depth_of_discharge * 100)}% cycle swing`,
      rawLoss: rawDodLoss,
      directional_effect:
        input.avg_depth_of_discharge >= 0.78
          ? ('Moderate Stress' as const)
          : ('Expected Base Wear' as const),
    },
  ];

  const sumRaw = rawAttributions.reduce((acc, item) => acc + item.rawLoss, 0) || 1;
  const shapTopDrivers: ShapDriverOutput[] = rawAttributions
    .map((item) => {
      const share = item.rawLoss / sumRaw;
      return {
        factor_key: item.factor_key,
        factor: item.factor,
        evaluated_input: item.evaluated_input,
        impact_pct: round1(share * 100),
        attributed_soh_loss_pct: -round2(share * totalCapacityLoss),
        directional_effect: item.directional_effect,
      };
    })
    .sort((a, b) => b.impact_pct - a.impact_pct);

  // Verdict & Capital Buffer Calibration
  const eolCrossed = predictedSoh < 80.0;
  let verdict: 'Buy' | 'Negotiate' | 'Avoid';
  let recommendedBufferUsd = 0;
  let verdictRationale = '';

  if (eolCrossed || rulCyclesRemaining < 300) {
    verdict = 'Avoid';
    const deficitRatio = clamp((85 - predictedSoh) / 25, 0.25, 0.9);
    recommendedBufferUsd = Math.round((replacementCost * deficitRatio) / 100) * 100;
    verdictRationale = eolCrossed
      ? `Pack health (${predictedSoh}% SoH, ${usableKwh} kWh usable) has fallen below the 80.0% automotive end-of-first-life floor. Significant capital exposure ($${recommendedBufferUsd.toLocaleString()} replacement reserve) and elevated impedance fade are indicated.`
      : `Pack health (${predictedSoh}% SoH, ${usableKwh} kWh usable) is still above the 80.0% floor, but only ${rulCyclesRemaining} cycles remain before it reaches 70% SoH. Near-term replacement exposure ($${recommendedBufferUsd.toLocaleString()} reserve) is indicated.`;
  } else if (predictedSoh < 88.0 || dcRatio >= 0.55 || input.avg_ambient_temp_c >= 30.0) {
    verdict = 'Negotiate';
    const deficitBelow92 = Math.max(1.5, 92.5 - predictedSoh);
    recommendedBufferUsd = Math.round(clamp(deficitBelow92 * 280, 600, 3800) / 50) * 50;
    verdictRationale = `Pack retains ${predictedSoh}% SoH (${usableKwh} kWh usable) with ${rulCyclesRemaining} remaining cycles above 70% SoH, but ${shapTopDrivers[0].factor.toLowerCase()} warrants a $${recommendedBufferUsd.toLocaleString()} negotiation buffer.`;
  } else {
    verdict = 'Buy';
    recommendedBufferUsd = predictedSoh >= 94.0 ? 0 : 250;
    verdictRationale = `Pack exhibits healthy capacity retention at ${predictedSoh}% SoH (${usableKwh} kWh usable) with ${rulCyclesRemaining} RUL cycles remaining and balanced thermal/charging wear.`;
  }

  // 8-Year Degradation Curve comparing Fleet Benchmarks vs Evaluated Vehicle Slope
  const baselineMilestones = [
    { cycles: 0, year: 0, gentle_ac_soh: 100.0, mixed_soh: 100.0, heavy_dcfc_soh: 100.0 },
    { cycles: 250, year: 1, gentle_ac_soh: 98.2, mixed_soh: 96.8, heavy_dcfc_soh: 93.4 },
    { cycles: 500, year: 2, gentle_ac_soh: 96.1, mixed_soh: 94.0, heavy_dcfc_soh: 88.2 },
    { cycles: 750, year: 3, gentle_ac_soh: 94.3, mixed_soh: 91.2, heavy_dcfc_soh: 83.1 },
    { cycles: 1000, year: 4, gentle_ac_soh: 92.5, mixed_soh: 88.4, heavy_dcfc_soh: 78.5 },
    { cycles: 1500, year: 6, gentle_ac_soh: 88.7, mixed_soh: 82.5, heavy_dcfc_soh: 71.0 },
    { cycles: 2000, year: 8, gentle_ac_soh: 85.0, mixed_soh: 76.8, heavy_dcfc_soh: 63.2 },
  ];

  const vehicleWearSlope = totalCapacityLoss / Math.max(Math.sqrt(Math.max(estimatedCycles, 80)), 1);
  const degradationCurve: DegradationCurvePointJson[] = baselineMilestones.map((pt) => {
    if (pt.cycles === 0) {
      return { ...pt, evaluated_vehicle_soh: 100.0 };
    }
    const projectedLoss = vehicleWearSlope * Math.sqrt(pt.cycles) * 0.96;
    return {
      ...pt,
      evaluated_vehicle_soh: round1(clamp(100.0 - projectedLoss, 55.0, 99.8)),
    };
  });

  return {
    predicted_soh_percent: predictedSoh,
    usable_capacity_kwh: usableKwh,
    nominal_capacity_kwh: nominalKwh,
    rul_cycles_remaining: rulCyclesRemaining,
    eol_threshold_crossed: eolCrossed,
    equivalent_full_cycles: round1(estimatedCycles),
    verdict,
    recommended_buffer_usd: recommendedBufferUsd,
    verdict_rationale: verdictRationale,
    model_version: 'voltcheck-formula-fallback-v2.0.0',
    shap_top_drivers: shapTopDrivers,
    degradation_curve: degradationCurve,
  };
}

export function simulateRange(input: RangeSimulationInput): RangeSimulationOutput {
  const usableKwh = input.usable_capacity_kwh;
  const factoryClaimedKm = input.factory_claimed_range_km ?? 480.0;
  const baseWhPerKm = input.base_wh_per_km ?? 156.3;

  // Baseline unpenalized usable range at ideal 21°C, no HVAC, city/mixed baseline
  const idealBaselineKm = (usableKwh * 1000) / baseWhPerKm;

  // 1. Temperature impedance & thermal management multiplier (phi_Temp)
  let phiTemp = 1.0;
  if (input.ambient_temp_c < 20) {
    const coldDelta = 20 - input.ambient_temp_c;
    phiTemp = 1.0 + 0.0085 * coldDelta + 0.00022 * Math.pow(coldDelta, 2);
  } else if (input.ambient_temp_c > 26) {
    const hotDelta = input.ambient_temp_c - 26;
    phiTemp = 1.0 + 0.0075 * hotDelta + 0.00018 * Math.pow(hotDelta, 2);
  }

  // 2. Cabin HVAC auxiliary draw multiplier (phi_HVAC)
  let phiHvac = 1.0;
  if (input.hvac_active) {
    if (input.ambient_temp_c < 15) {
      const heatingLoad = 15 - input.ambient_temp_c;
      phiHvac = 1.08 + Math.min(0.28, heatingLoad * 0.0092);
    } else if (input.ambient_temp_c > 24) {
      const coolingLoad = input.ambient_temp_c - 24;
      phiHvac = 1.05 + Math.min(0.20, coolingLoad * 0.0095);
    } else {
      phiHvac = 1.04;
    }
  }

  // 3. Aerodynamic speed scaling (phi_Speed) based on highway_percentage (0..1)
  const hwy = clamp(input.highway_percentage, 0, 1);
  const phiSpeed = 0.96 + hwy * 0.275;

  // 4. Payload mass rolling resistance & inertia multiplier (phi_Payload)
  const extraPayload = Math.max(0, input.payload_kg - 75);
  const phiPayload = 1.0 + (extraPayload / 100) * 0.012;

  const adjustedWhPerKm = baseWhPerKm * phiTemp * phiHvac * phiSpeed * phiPayload;
  const simulatedRangeKm = round1((usableKwh * 1000) / adjustedWhPerKm);
  const rangeRetentionPct = round1(clamp((simulatedRangeKm / factoryClaimedKm) * 100, 5, 105));

  // Decompose km losses against ideal usable range proportionally
  const tempLossFactor = Math.max(0, phiTemp - 1);
  const hvacLossFactor = Math.max(0, phiHvac - 1);
  const speedLossFactor = Math.max(0, phiSpeed - 0.96);
  const totalLossWeight = tempLossFactor + hvacLossFactor + speedLossFactor;

  const totalRangePenaltyKm = Math.max(0, idealBaselineKm - simulatedRangeKm);
  const temperatureImpactKm =
    totalLossWeight > 0
      ? -round1((tempLossFactor / totalLossWeight) * totalRangePenaltyKm)
      : 0;
  const hvacImpactKm =
    totalLossWeight > 0
      ? -round1((hvacLossFactor / totalLossWeight) * totalRangePenaltyKm)
      : 0;
  const speedImpactKm =
    totalLossWeight > 0
      ? -round1((speedLossFactor / totalLossWeight) * totalRangePenaltyKm)
      : 0;

  return {
    simulated_range_km: simulatedRangeKm,
    factory_claimed_range_km: round1(factoryClaimedKm),
    range_retention_percent: rangeRetentionPct,
    consumption_wh_per_km: round1(adjustedWhPerKm),
    penalties: {
      temperature_impact_km: temperatureImpactKm,
      hvac_impact_km: hvacImpactKm,
      speed_impact_km: speedImpactKm,
    },
  };
}
