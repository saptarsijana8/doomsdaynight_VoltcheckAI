export type VerdictType = 'Buy' | 'Negotiate' | 'Avoid';

export type ActiveTab = 'diagnostics' | 'range' | 'history' | 'compare';

export interface PresetArchetype {
  archetype: string;
  label: string;
  odometer_km: number;
  age_months: number;
  dc_fast_charge_ratio: number;
  avg_ambient_temp_c: number;
  avg_depth_of_discharge: number;
}

export interface PresetVehicle {
  id: string;
  slug: string;
  make: string;
  model: string;
  trim_name: string;
  model_year: number;
  battery_chemistry: string;
  nominal_capacity_kwh: number;
  usable_new_capacity_kwh: number;
  factory_claimed_range_km: number;
  base_wh_per_km: number;
  replacement_cost_usd: number;
  archetypes: PresetArchetype[];
}

export interface ObdParseResult {
  obd_upload_id: string | null;
  detected_source_app: string;
  total_rows_parsed: number;
  anomalous_rows_dropped: number;
  extracted_telemetry: {
    nominal_capacity_kwh: number;
    odometer_km: number;
    age_months: number;
    dc_fast_charge_ratio: number;
    avg_ambient_temp_c: number;
    avg_depth_of_discharge: number;
    equivalent_full_cycles: number;
    thermal_stress_hours_over_30c: number;
  };
  warnings: string[];
}

export interface ShapDriver {
  factor_key?: string;
  factor: string;
  evaluated_input: string;
  impact_pct: number;
  attributed_soh_loss_pct: number;
  directional_effect: string;
}

export interface DegradationPoint {
  cycles: number;
  year: number;
  gentle_ac_soh: number;
  mixed_soh: number;
  heavy_dcfc_soh: number;
  evaluated_vehicle_soh: number;
}

export interface RangeSimulationResult {
  simulation_id?: string | null;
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

export interface WeatherContext {
  source: string;
  current_temp_c: number;
  annual_mean_temp_c: number;
  annual_days_above_30c: number;
}

export interface ChargingContext {
  source: string;
  radius_km: number;
  total_stations: number;
  dc_fast_chargers_50kw_plus: number;
  max_power_kw: number;
  readiness_level: 'High' | 'Moderate' | 'Sparse' | 'Unavailable';
}

export interface SavedSimulationItem {
  id: string;
  scenario_name: string;
  ambient_temp_c: number;
  hvac_active: boolean;
  highway_percentage: number;
  payload_kg: number;
  simulated_range_km: number;
  range_retention_percent: number;
  consumption_wh_per_km: number;
}

export interface EvaluationReport {
  id: string | null;
  persisted: boolean;
  vehicle_label: string;
  vin_last6?: string | null;
  asking_price_usd?: number | null;
  location_label: string;
  latitude: number;
  longitude: number;
  created_at: string;
  inputs: {
    nominal_capacity_kwh: number;
    factory_claimed_range_km: number;
    base_wh_per_km: number;
    odometer_km: number;
    age_months: number;
    dc_fast_charge_ratio: number;
    avg_ambient_temp_c: number;
    avg_depth_of_discharge: number;
  };
  diagnosis: {
    predicted_soh_percent: number;
    usable_capacity_kwh: number;
    nominal_capacity_kwh: number;
    rul_cycles_remaining: number;
    eol_threshold_crossed: boolean;
    equivalent_full_cycles: number;
    verdict: VerdictType;
    recommended_buffer_usd: number;
    verdict_rationale: string;
  };
  shap_drivers: ShapDriver[];
  degradation_curve: DegradationPoint[];
  baseline_simulation: RangeSimulationResult;
  saved_simulations?: SavedSimulationItem[];
  external_context: {
    weather: WeatherContext;
    charging_grid: ChargingContext;
  };
}

export interface EvaluationHistoryItem {
  id: string;
  vehicle_label: string;
  location_label: string;
  odometer_km: number;
  age_months: number;
  predicted_soh_percent: number;
  usable_capacity_kwh: number;
  nominal_capacity_kwh: number;
  rul_cycles_remaining: number;
  verdict: VerdictType;
  recommended_buffer_usd: number;
  asking_price_usd: number | null;
  primary_driver: string;
  created_at: string;
}

export interface ComparisonVehicle {
  id: string;
  vehicle_label: string;
  location_label: string;
  odometer_km: number;
  age_months: number;
  asking_price_usd: number | null;
  predicted_soh_percent: number;
  usable_capacity_kwh: number;
  nominal_capacity_kwh: number;
  rul_cycles_remaining: number;
  verdict: VerdictType;
  recommended_buffer_usd: number;
  top_shap_driver: string;
  scenario_ranges_km: {
    city_21c: number;
    highway_110kmh: number;
    winter_minus_7c: number;
  };
}

export interface ComparisonResponse {
  vehicles: ComparisonVehicle[];
  best_soh_id: string;
  lowest_buffer_id: string;
}

export interface TelemetryDraft {
  vehicle_profile_id: string | null;
  obd_upload_id: string | null;
  vehicle_label: string;
  asking_price_usd: string;
  location_label: string;
  latitude: number;
  longitude: number;
  nominal_capacity_kwh: number;
  factory_claimed_range_km: number;
  base_wh_per_km: number;
  odometer_km: number;
  age_months: number;
  dc_fast_charge_ratio: number;
  avg_ambient_temp_c: number;
  avg_depth_of_discharge: number;
  equivalent_full_cycles_override?: number | null;
  battery_chemistry: string;
}

export interface BenchmarkModelRow {
  model: string;
  /** 'leave_one_cell_out' = every cell scored by a model that never saw it; 'random_5fold' otherwise. */
  evaluation: 'leave_one_cell_out' | 'random_5fold';
  rmse_soh: number;
  mae_soh: number;
  r2: number;
  naive_baseline_rmse_soh: number;
  skill_vs_naive_pct: number;
  meets_acceptance_gate: boolean;
}

export interface BenchmarkCohortInfo {
  selection_rule: string;
  cells_total: number;
  cells_used: number;
  rows_used: number;
  excluded_cells: string[];
  temperatures_c: number[];
}

export interface ServingModelValidation {
  basis: 'real_data' | 'synthetic_physics_prior';
  real_data_validated_features: string[];
  unvalidated_features: string[];
  note: string;
}

export interface DatasetAuditSummary {
  files_detected: Array<{
    filename: string;
    size_bytes: number;
    raw_rows: number;
    valid_rows: number;
    dropped_outlier_rows: number;
  }>;
  total_raw_rows: number;
  total_valid_rows: number;
  dropped_outlier_rows: number;
  unique_cells: number;
  temperatures_c: number[];
  soh_range_pct: [number, number] | null;
  re_range_ohm: [number, number] | null;
  rct_range_ohm: [number, number] | null;
  has_eis_features: boolean;
}

export interface ModelBenchmarkResponse {
  status: 'trained' | 'awaiting_training';
  dataset_mode: string;
  sources: string[];
  benchmark_features: string[];
  selected_benchmark_model: string | null;
  selected_serving_model: string | null;
  acceptance_criteria: {
    max_rmse_soh: number;
    min_r2: number;
    max_mae_soh?: number;
    min_skill_vs_naive_pct?: number;
    label?: string;
  };
  stretch_criteria?: {
    max_rmse_soh: number;
    min_r2: number;
    met: boolean;
    note?: string;
  } | null;
  benchmarks: BenchmarkModelRow[];
  unseen_model_benchmark?: {
    model: string;
    evaluation: string;
    rmse_soh: number;
    mae_soh: number;
    r2: number;
    naive_baseline_rmse_soh: number;
    skill_vs_naive_pct: number;
    note: string;
  } | null;
  lab_benchmarks?: BenchmarkModelRow[];
  evaluation_note?: string | null;
  cohort?: BenchmarkCohortInfo | null;
  eis_ablation?: { model: string; rmse_without_eis: number; rmse_with_eis: number } | null;
  serving_model_validation?: ServingModelValidation | null;
  candidate_models: string[];
  training_command: string;
  dataset_audit: DatasetAuditSummary;
  ml_service_bridge: 'configured' | 'local_fallback';
}

