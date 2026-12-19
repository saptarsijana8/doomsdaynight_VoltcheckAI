import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs/promises';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  createEvaluationTx,
  deleteEvaluationForUser,
  deleteRangeSimulationForUser,
  getEvaluationDetailForUser,
  getEvaluationsForCompare,
  getOrCreateUser,
  getPresetProfileById,
  listEvaluationsForUser,
  listPresetProfiles,
  recordObdUpload,
  saveRangeSimulationSnapshot,
} from './src/db/repository.ts';
import { isDbAvailable, probeDbConnection } from './src/db/index.ts';
import { DEFAULT_EV_PRESETS, ensurePresetProfilesSeeded } from './src/db/seed.ts';
import { optionalAuth, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { fetchChargingGridContext, fetchLocationWeatherContext } from './src/server/externalContext.ts';
import {
  evaluateBattery,
  simulateRange,
  type BatteryEvaluationInput,
  type BatteryEvaluationOutput,
  type RangeSimulationInput,
  type RangeSimulationOutput,
} from './src/server/mlEngine.ts';
import { parseObdLogContent } from './src/server/obdParser.ts';
import type { ModelBenchmarkResponse } from './src/types/voltcheck.ts';

const app = express();
const PORT = 3000;

function resolveMlServiceBaseUrl(): string | null {
  const raw = process.env['ML_SERVICE_URL']?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const ML_SERVICE_BASE_URL = resolveMlServiceBaseUrl();

// Static preset fallback so the demo and preview work even when PostgreSQL is offline.
const FALLBACK_PRESET_IDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
];
const FALLBACK_PRESETS = DEFAULT_EV_PRESETS.map((preset, index) => ({
  id: FALLBACK_PRESET_IDS[index] ?? FALLBACK_PRESET_IDS[0],
  ...preset,
  isActive: true,
}));

function mapPresetProfile(p: {
  id: string;
  slug: string;
  make: string;
  model: string;
  trimName: string;
  modelYear: number;
  batteryChemistry: string;
  nominalCapacityKwh: number;
  usableNewCapacityKwh: number;
  factoryClaimedRangeKm: number;
  baseWhPerKm: number;
  replacementCostUsd: number;
  defaultPresets: unknown;
}) {
  return {
    id: p.id,
    slug: p.slug,
    make: p.make,
    model: p.model,
    trim_name: p.trimName,
    model_year: p.modelYear,
    battery_chemistry: p.batteryChemistry,
    nominal_capacity_kwh: p.nominalCapacityKwh,
    usable_new_capacity_kwh: p.usableNewCapacityKwh,
    factory_claimed_range_km: p.factoryClaimedRangeKm,
    base_wh_per_km: p.baseWhPerKm,
    replacement_cost_usd: p.replacementCostUsd,
    archetypes: p.defaultPresets,
  };
}

const fastApiEvaluateSchema = z.object({
  predicted_soh_percent: z.number().min(40).max(100),
  usable_capacity_kwh: z.number().min(5).max(250),
  rul_cycles_remaining: z.number().int().min(0).max(5000),
  verdict: z.enum(['Buy', 'Negotiate', 'Avoid']),
  recommended_buffer_usd: z.number().int().min(0).max(100000),
  shap_top_drivers: z
    .array(
      z.object({
        factor: z.string(),
        factor_key: z.string().optional(),
        evaluated_input: z.string().optional(),
        impact_pct: z.number().min(0).max(100),
      }),
    )
    .optional()
    .default([]),
});

const fastApiRangeSchema = z.object({
  simulated_range_km: z.number().min(0),
  factory_claimed_range_km: z.number().min(1),
  range_retention_percent: z.number().min(0).max(150),
  consumption_wh_per_km: z.number().min(50).max(1000),
  penalties: z.object({
    temperature_impact_km: z.number(),
    hvac_impact_km: z.number(),
    speed_impact_km: z.number(),
  }),
});

async function fetchFromMlService<T>(
  endpointPath: string,
  payload: unknown,
  schema: z.ZodType<T>,
): Promise<T | null> {
  if (!ML_SERVICE_BASE_URL) return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(`${ML_SERVICE_BASE_URL}${endpointPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const json: unknown = await response.json();
    const validated = schema.safeParse(json);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function mapFastApiFactorKey(factorName: string): string {
  const normalized = factorName.toLowerCase();
  if (normalized.includes('dc fast')) return 'dc_fast_charge_ratio';
  if (normalized.includes('mileage') || normalized.includes('cycle')) return 'equivalent_full_cycles';
  if (normalized.includes('ambient') || normalized.includes('climate') || normalized.includes('thermal')) {
    return 'avg_ambient_temp_c';
  }
  if (normalized.includes('calendar') || normalized.includes('age')) return 'age_months';
  if (normalized.includes('depth') || normalized.includes('dod')) return 'avg_depth_of_discharge';
  return normalized.replace(/[^a-z0-9]+/g, '_');
}

async function evaluateBatteryWithBridge(
  input: BatteryEvaluationInput,
): Promise<BatteryEvaluationOutput> {
  const baseline = evaluateBattery(input);
  const remote = await fetchFromMlService(
    '/api/v1/evaluate-battery',
    {
      nominal_capacity_kwh: input.nominal_capacity_kwh,
      odometer_km: input.odometer_km,
      age_months: input.age_months,
      dc_fast_charge_ratio: input.dc_fast_charge_ratio,
      avg_ambient_temp_c: input.avg_ambient_temp_c,
      avg_depth_of_discharge: input.avg_depth_of_discharge,
      base_wh_per_km: input.base_wh_per_km ?? 156.3,
      equivalent_full_cycles_override: input.equivalent_full_cycles_override ?? null,
      battery_chemistry: input.battery_chemistry ?? null,
      vehicle_model: input.vehicle_model ?? null,
    },
    fastApiEvaluateSchema,
  );

  if (!remote) {
    return baseline;
  }

  const totalLoss = Math.max(0.5, 100 - remote.predicted_soh_percent);
  const remoteByKey = new Map(
    remote.shap_top_drivers.map((d) => [d.factor_key ?? mapFastApiFactorKey(d.factor), d]),
  );

  // Use the ML service's attribution for the factors it reports; factors it omits get zero
  // weight, then renormalise so impact_pct sums to 100 and losses sum to the total SoH loss.
  const weighted = baseline.shap_top_drivers.map((driver) => ({
    driver,
    weight: remoteByKey.get(driver.factor_key)?.impact_pct ?? 0,
  }));
  const weightSum = weighted.reduce((acc, w) => acc + w.weight, 0);
  const mergedDrivers = (
    weightSum > 0
      ? weighted.map(({ driver, weight }) => {
          const share = weight / weightSum;
          const remoteDriver = remoteByKey.get(driver.factor_key);
          return {
            ...driver,
            factor: remoteDriver?.factor ?? driver.factor,
            evaluated_input: remoteDriver?.evaluated_input ?? driver.evaluated_input,
            impact_pct: Math.round(share * 1000) / 10,
            attributed_soh_loss_pct: -Math.round(share * totalLoss * 100) / 100,
          };
        })
      : baseline.shap_top_drivers
  ).sort((a, b) => b.impact_pct - a.impact_pct);

  const eolCrossed = remote.predicted_soh_percent < 80;
  let rationale = baseline.verdict_rationale;
  if (remote.verdict === 'Avoid') {
    rationale = eolCrossed
      ? `Pack health (${remote.predicted_soh_percent}% SoH, ${remote.usable_capacity_kwh} kWh usable) has fallen below the 80.0% automotive end-of-first-life floor. Significant capital exposure ($${remote.recommended_buffer_usd.toLocaleString()} replacement reserve) is indicated.`
      : `Pack health (${remote.predicted_soh_percent}% SoH, ${remote.usable_capacity_kwh} kWh usable) is above the 80.0% floor, but only ${remote.rul_cycles_remaining} cycles remain before 70% SoH. Near-term replacement exposure ($${remote.recommended_buffer_usd.toLocaleString()} reserve) is indicated.`;
  } else if (remote.verdict === 'Negotiate') {
    rationale = `Pack retains ${remote.predicted_soh_percent}% SoH (${remote.usable_capacity_kwh} kWh usable) with ${remote.rul_cycles_remaining} remaining cycles above 70% SoH, and ${(mergedDrivers[0]?.factor ?? 'degradation stress').toLowerCase()} warrants a $${remote.recommended_buffer_usd.toLocaleString()} negotiation buffer.`;
  } else {
    rationale = `Pack exhibits healthy capacity retention at ${remote.predicted_soh_percent}% SoH (${remote.usable_capacity_kwh} kWh usable) with ${remote.rul_cycles_remaining} RUL cycles remaining and balanced wear.`;
  }

  return {
    ...baseline,
    predicted_soh_percent: remote.predicted_soh_percent,
    usable_capacity_kwh: remote.usable_capacity_kwh,
    rul_cycles_remaining: remote.rul_cycles_remaining,
    eol_threshold_crossed: eolCrossed,
    verdict: remote.verdict,
    recommended_buffer_usd: remote.recommended_buffer_usd,
    verdict_rationale: rationale,
    model_version: 'voltcheck-fastapi-ml-v1.0.0',
    shap_top_drivers: mergedDrivers,
  };
}

async function simulateRangeWithBridge(
  input: RangeSimulationInput,
): Promise<RangeSimulationOutput> {
  const remote = await fetchFromMlService(
    '/api/v1/simulate-range',
    {
      usable_capacity_kwh: input.usable_capacity_kwh,
      factory_claimed_range_km: input.factory_claimed_range_km ?? 480.0,
      base_wh_per_km: input.base_wh_per_km ?? 156.3,
      ambient_temp_c: input.ambient_temp_c,
      hvac_active: input.hvac_active,
      highway_percentage: input.highway_percentage,
      payload_kg: input.payload_kg,
    },
    fastApiRangeSchema,
  );
  return remote ?? simulateRange(input);
}

app.set('trust proxy', true);
app.use(express.json({ limit: '5mb' }));

// Simple sliding-window rate limiter on /api routes (90 req/min per IP)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const limit = 90;
  let bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    bucket = { count: 0, resetAt: now + 60_000 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, limit - bucket.count)));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
  if (bucket.count > limit) {
    res.status(429).json({
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please wait a moment and try again.',
      },
    });
    return;
  }
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const evaluationInputSchema = z.object({
  vehicle_profile_id: z.string().uuid().nullable().optional(),
  obd_upload_id: z.string().uuid().nullable().optional(),
  vehicle_label: z.string().min(2).max(140),
  vin_last6: z.string().max(17).nullable().optional(),
  asking_price_usd: z.number().int().min(0).max(500000).nullable().optional(),
  location_label: z.string().min(2).max(120).default('San Francisco, CA'),
  latitude: z.number().min(-90).max(90).default(37.7749),
  longitude: z.number().min(-180).max(180).default(-122.4194),
  nominal_capacity_kwh: z.number().min(15).max(220),
  factory_claimed_range_km: z.number().min(80).max(1200).default(480),
  base_wh_per_km: z.number().min(90).max(450).default(156.3),
  odometer_km: z.number().int().min(0).max(1500000),
  age_months: z.number().int().min(0).max(360),
  dc_fast_charge_ratio: z.number().min(0).max(1),
  avg_ambient_temp_c: z.number().min(-40).max(60),
  avg_depth_of_discharge: z.number().min(0.05).max(1),
  equivalent_full_cycles_override: z.number().min(0).max(10000).nullable().optional(),
  battery_chemistry: z.string().max(16).optional(),
});

const rangeSimSchema = z.object({
  evaluation_id: z.string().uuid().nullable().optional(),
  save_snapshot: z.boolean().optional().default(false),
  scenario_name: z.string().min(1).max(80).optional().default('Custom Scenario'),
  usable_capacity_kwh: z.number().min(5).max(220),
  factory_claimed_range_km: z.number().min(80).max(1200).optional().default(480),
  base_wh_per_km: z.number().min(90).max(450).optional().default(156.3),
  ambient_temp_c: z.number().min(-30).max(55),
  hvac_active: z.boolean().default(true),
  highway_percentage: z.number().min(0).max(1),
  payload_kg: z.number().min(0).max(1000).default(150),
});

function formatZodError(err: z.ZodError) {
  return {
    error: {
      code: 'VALIDATION_ERROR',
      message: err.issues[0]?.message ?? 'Invalid request payload',
      details: err.issues.map((issue) => ({
        field: issue.path.join('.'),
        issue: issue.message,
      })),
    },
  };
}

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'healthy',
    services: {
      gateway: 'up',
      ml_engine: 'ready',
      ml_service_bridge: ML_SERVICE_BASE_URL ? 'configured' : 'local_fallback',
    },
    timestamp: new Date().toISOString(),
  });
});

interface CsvDatasetAudit {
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

async function inspectMlServiceDatasets(): Promise<CsvDatasetAudit> {
  const dataDir = path.resolve(process.cwd(), 'ml-service', 'data');
  const filesDetected: CsvDatasetAudit['files_detected'] = [];
  const cellSet = new Set<string>();
  const tempSet = new Set<number>();

  let totalRawRows = 0;
  let totalValidRows = 0;
  let droppedOutlierRows = 0;
  let minSoh = Number.POSITIVE_INFINITY;
  let maxSoh = Number.NEGATIVE_INFINITY;
  let minRe = Number.POSITIVE_INFINITY;
  let maxRe = Number.NEGATIVE_INFINITY;
  let minRct = Number.POSITIVE_INFINITY;
  let maxRct = Number.NEGATIVE_INFINITY;
  let hasEisFeatures = false;

  try {
    const entries = await fs.readdir(dataDir, { withFileTypes: true });
    const csvFiles = entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.csv'))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const fileEntry of csvFiles) {
      const fullPath = path.join(dataDir, fileEntry.name);
      const stat = await fs.stat(fullPath);
      const raw = await fs.readFile(fullPath, 'utf-8');
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) continue;

      const headers = lines[0]
        .split(',')
        .map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));

      const sohIdx = headers.findIndex((h) => h === 'soh' || h === 'soh_percent' || h === 'state_of_health');
      const cellIdx = headers.findIndex((h) => h === 'battery_id' || h === 'cell_id');
      const tempIdx = headers.findIndex((h) => h === 'ambient_temperature' || h === 'avg_ambient_temp_c');
      const reIdx = headers.findIndex((h) => h === 'internal_resistance' || h === 're');
      const rctIdx = headers.findIndex((h) => h === 'charge_transfer_resistance' || h === 'rct');

      if (reIdx >= 0 && rctIdx >= 0) {
        hasEisFeatures = true;
      }

      let fileRaw = 0;
      let fileValid = 0;
      let fileDropped = 0;

      for (let i = 1; i < lines.length; i += 1) {
        const cols = lines[i].split(',');
        fileRaw += 1;

        if (sohIdx >= 0) {
          const sohVal = Number.parseFloat(cols[sohIdx] ?? '');
          if (!Number.isFinite(sohVal) || sohVal < 30 || sohVal > 105) {
            fileDropped += 1;
            continue;
          }
          if (sohVal < minSoh) minSoh = sohVal;
          if (sohVal > maxSoh) maxSoh = sohVal;
        }

        fileValid += 1;
        if (cellIdx >= 0 && cols[cellIdx]?.trim()) {
          cellSet.add(cols[cellIdx].trim());
        }
        if (tempIdx >= 0) {
          const tVal = Number.parseFloat(cols[tempIdx] ?? '');
          if (Number.isFinite(tVal)) tempSet.add(Math.round(tVal * 10) / 10);
        }
        if (reIdx >= 0) {
          const reVal = Number.parseFloat(cols[reIdx] ?? '');
          if (Number.isFinite(reVal) && reVal > 0 && reVal < 5) {
            if (reVal < minRe) minRe = reVal;
            if (reVal > maxRe) maxRe = reVal;
          }
        }
        if (rctIdx >= 0) {
          const rctVal = Number.parseFloat(cols[rctIdx] ?? '');
          if (Number.isFinite(rctVal) && rctVal > 0 && rctVal < 5) {
            if (rctVal < minRct) minRct = rctVal;
            if (rctVal > maxRct) maxRct = rctVal;
          }
        }
      }

      totalRawRows += fileRaw;
      totalValidRows += fileValid;
      droppedOutlierRows += fileDropped;
      filesDetected.push({
        filename: fileEntry.name,
        size_bytes: stat.size,
        raw_rows: fileRaw,
        valid_rows: fileValid,
        dropped_outlier_rows: fileDropped,
      });
    }
  } catch (err) {
    console.warn('inspectMlServiceDatasets warning:', err);
  }

  return {
    files_detected: filesDetected,
    total_raw_rows: totalRawRows,
    total_valid_rows: totalValidRows,
    dropped_outlier_rows: droppedOutlierRows,
    unique_cells: cellSet.size,
    temperatures_c: Array.from(tempSet).sort((a, b) => a - b),
    soh_range_pct:
      Number.isFinite(minSoh) && Number.isFinite(maxSoh)
        ? [Math.round(minSoh * 100) / 100, Math.round(maxSoh * 100) / 100]
        : null,
    re_range_ohm:
      Number.isFinite(minRe) && Number.isFinite(maxRe)
        ? [Math.round(minRe * 10000) / 10000, Math.round(maxRe * 10000) / 10000]
        : null,
    rct_range_ohm:
      Number.isFinite(minRct) && Number.isFinite(maxRct)
        ? [Math.round(minRct * 10000) / 10000, Math.round(maxRct * 10000) / 10000]
        : null,
    has_eis_features: hasEisFeatures,
  };
}

// ML Model Benchmark & Dataset Audit endpoint
app.get('/api/ml/benchmark', async (_req: Request, res: Response) => {
  try {
    const datasetAudit = await inspectMlServiceDatasets();
    const reportPath = path.resolve(process.cwd(), 'ml-service', 'artifacts', 'benchmark_report.json');
    const trainingCommand =
      'cd ml-service && pip install -r requirements.txt && python train_benchmark.py --data-dir ./data --strict-real-data';
    const candidateModels = ['XGBoost', 'LightGBM', 'RandomForest', 'SVR_RBF'];

    try {
      const reportRaw = await fs.readFile(reportPath, 'utf-8');
      const parsed = JSON.parse(reportRaw) as {
        dataset_mode?: string;
        sources?: string[];
        benchmark_features?: string[];
        selected_benchmark_model?: string;
        selected_serving_model?: string;
        acceptance_criteria?: { max_rmse_soh: number; min_r2: number; max_mae_soh?: number; min_skill_vs_naive_pct?: number; label?: string };
        stretch_criteria?: { max_rmse_soh: number; min_r2: number; met: boolean; note?: string };
        evaluation_note?: string;
        benchmarks?: ModelBenchmarkResponse['benchmarks'];
        unseen_model_benchmark?: ModelBenchmarkResponse['unseen_model_benchmark'];
        lab_benchmarks?: ModelBenchmarkResponse['lab_benchmarks'];
        cohort?: ModelBenchmarkResponse['cohort'];
        eis_ablation?: ModelBenchmarkResponse['eis_ablation'];
        serving_model_validation?: ModelBenchmarkResponse['serving_model_validation'];
      };

      return res.json({
        status: 'trained',
        dataset_mode: parsed.dataset_mode ?? 'real_nasa_eis_csv',
        sources: parsed.sources ?? datasetAudit.files_detected.map((f) => f.filename),
        benchmark_features: parsed.benchmark_features ?? [
          'equivalent_full_cycles',
          'avg_ambient_temp_c',
          'internal_resistance_ohm',
          'charge_transfer_resistance_ohm',
        ],
        selected_benchmark_model: parsed.selected_benchmark_model ?? null,
        selected_serving_model: parsed.selected_serving_model ?? null,
        acceptance_criteria: parsed.acceptance_criteria ?? { max_rmse_soh: 3.5, min_r2: 0.25 },
        stretch_criteria: parsed.stretch_criteria ?? null,
        benchmarks: Array.isArray(parsed.benchmarks) ? parsed.benchmarks : [],
        unseen_model_benchmark: parsed.unseen_model_benchmark ?? null,
        lab_benchmarks: Array.isArray(parsed.lab_benchmarks) ? parsed.lab_benchmarks : [],
        evaluation_note: parsed.evaluation_note ?? null,
        cohort: parsed.cohort ?? null,
        eis_ablation: parsed.eis_ablation ?? null,
        serving_model_validation: parsed.serving_model_validation ?? null,
        candidate_models: candidateModels,
        training_command: trainingCommand,
        dataset_audit: datasetAudit,
        ml_service_bridge: ML_SERVICE_BASE_URL ? 'configured' : 'local_fallback',
      });
    } catch {
      return res.json({
        status: 'awaiting_training',
        dataset_mode: datasetAudit.has_eis_features
          ? 'real_nasa_eis_csv'
          : datasetAudit.files_detected.length > 0
            ? 'real_lab_csv'
            : 'calibrated_fallback',
        sources: datasetAudit.files_detected.map(
          (f) => `${f.filename} (${f.valid_rows.toLocaleString()} valid rows)`,
        ),
        benchmark_features: datasetAudit.has_eis_features
          ? [
              'equivalent_full_cycles',
              'avg_ambient_temp_c',
              'internal_resistance_ohm',
              'charge_transfer_resistance_ohm',
            ]
          : [
              'nominal_capacity_kwh',
              'odometer_km',
              'age_months',
              'dc_fast_charge_ratio',
              'avg_ambient_temp_c',
              'avg_depth_of_discharge',
              'equivalent_full_cycles',
            ],
        selected_benchmark_model: null,
        selected_serving_model: null,
        acceptance_criteria: { max_rmse_soh: 3.5, min_r2: 0.25 },
        benchmarks: [],
        candidate_models: candidateModels,
        training_command: trainingCommand,
        dataset_audit: datasetAudit,
        ml_service_bridge: ML_SERVICE_BASE_URL ? 'configured' : 'local_fallback',
      });
    }
  } catch (error) {
    console.error('GET /api/ml/benchmark error:', error);
    return res.status(500).json({
      error: {
        code: 'BENCHMARK_AUDIT_ERROR',
        message: 'Failed to inspect ML benchmark artifacts or dataset files.',
      },
    });
  }
});

// Preset EV reference profiles (with static fallback when PostgreSQL is offline)
app.get('/api/presets', async (_req: Request, res: Response) => {
  if (!isDbAvailable()) {
    res.json({ presets: FALLBACK_PRESETS.map((p) => mapPresetProfile(p)), source: 'static_fallback' });
    return;
  }
  try {
    const profiles = await listPresetProfiles();
    res.json({ presets: profiles.map((p) => mapPresetProfile(p)) });
  } catch (error) {
    console.warn(
      'GET /api/presets falling back to static presets:',
      error instanceof Error ? error.message : error,
    );
    res.json({ presets: FALLBACK_PRESETS.map((p) => mapPresetProfile(p)), source: 'static_fallback' });
  }
});

// Internal FastAPI-compatible ML endpoints
app.post('/api/v1/evaluate-battery', async (req: Request, res: Response) => {
  const schema = z.object({
    nominal_capacity_kwh: z.number().min(15).max(220),
    odometer_km: z.number().min(0).max(1500000),
    age_months: z.number().min(0).max(360),
    dc_fast_charge_ratio: z.number().min(0).max(1),
    avg_ambient_temp_c: z.number().min(-40).max(60),
    avg_depth_of_discharge: z.number().min(0.05).max(1),
    base_wh_per_km: z.number().optional(),
    battery_chemistry: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }
  const result = await evaluateBatteryWithBridge(parsed.data);
  res.json({
    predicted_soh_percent: result.predicted_soh_percent,
    usable_capacity_kwh: result.usable_capacity_kwh,
    rul_cycles_remaining: result.rul_cycles_remaining,
    verdict: result.verdict,
    recommended_buffer_usd: result.recommended_buffer_usd,
    shap_top_drivers: result.shap_top_drivers.map((d) => ({
      factor: d.factor,
      impact_pct: d.impact_pct,
      attributed_soh_loss_pct: d.attributed_soh_loss_pct,
      directional_effect: d.directional_effect,
      evaluated_input: d.evaluated_input,
    })),
  });
});

app.post('/api/v1/simulate-range', async (req: Request, res: Response) => {
  const parsed = rangeSimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }
  res.json(await simulateRangeWithBridge(parsed.data));
});

// OBD-II CSV/JSON Upload & Parser
app.post(
  '/api/obd/parse',
  optionalAuth,
  upload.single('file'),
  async (req: AuthRequest, res: Response) => {
    try {
      let filename = 'telemetry.csv';
      let rawText = '';
      let sizeBytes = 0;

      if (req.file) {
        filename = req.file.originalname;
        rawText = req.file.buffer.toString('utf8');
        sizeBytes = req.file.size;
      } else if (typeof req.body?.content === 'string') {
        filename = typeof req.body.filename === 'string' ? req.body.filename : 'telemetry.csv';
        rawText = req.body.content;
        sizeBytes = Buffer.byteLength(rawText, 'utf8');
      } else {
        res.status(400).json({
          error: {
            code: 'OBD_PARSE_ERROR',
            message: 'Upload a .csv or .json OBD-II log file (max 5 MB).',
          },
        });
        return;
      }

      const ext = path.extname(filename).toLowerCase();
      if (ext !== '.csv' && ext !== '.json') {
        res.status(400).json({
          error: {
            code: 'OBD_PARSE_ERROR',
            message: 'Only .csv and .json OBD-II exports are supported.',
          },
        });
        return;
      }

      const parsed = parseObdLogContent(filename, rawText);
      let uploadId: string | null = null;

      if (req.user) {
        const dbUser = await getOrCreateUser(req.user.uid, req.user.email ?? '', req.user.name);
        const saved = await recordObdUpload(
          dbUser.id,
          filename,
          ext === '.json' ? 'json' : 'csv',
          sizeBytes,
          parsed,
        );
        uploadId = saved.id;
      }

      res.json({
        obd_upload_id: uploadId,
        ...parsed,
      });
    } catch (error) {
      res.status(400).json({
        error: {
          code: 'OBD_PARSE_ERROR',
          message: error instanceof Error ? error.message : 'Unable to parse OBD-II telemetry file.',
        },
      });
    }
  },
);

// Live external weather + charging context preview
app.get('/api/context/location', async (req: Request, res: Response) => {
  const lat = Number.parseFloat(String(req.query.lat ?? '37.7749'));
  const lon = Number.parseFloat(String(req.query.lon ?? '-122.4194'));
  const radius = Number.parseInt(String(req.query.radius_km ?? '25'), 10);
  const rawTemp = req.query.temp_c ?? req.query.avg_ambient_temp_c;
  const parsedTemp = rawTemp === undefined ? Number.NaN : Number.parseFloat(String(rawTemp));
  const fallbackTemp = Number.isFinite(parsedTemp) && parsedTemp > -60 && parsedTemp < 60 ? parsedTemp : 21.0;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Valid lat and lon query params required.' },
    });
    return;
  }

  const [weather, charging_grid] = await Promise.all([
    fetchLocationWeatherContext(lat, lon, fallbackTemp),
    fetchChargingGridContext(lat, lon, Number.isFinite(radius) ? radius : 25),
  ]);

  res.json({ weather, charging_grid });
});

// Stateless Diagnostic Evaluation Preview (works immediately without sign-in)
app.post('/api/evaluate-preview', async (req: Request, res: Response) => {
  const parsed = evaluationInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }

  const input = parsed.data;
  try {
    let preset = null;
    if (input.vehicle_profile_id) {
      if (isDbAvailable()) {
        try {
          preset = await getPresetProfileById(input.vehicle_profile_id);
        } catch {
          preset = null;
        }
      }
      if (!preset) {
        preset = FALLBACK_PRESETS.find((p) => p.id === input.vehicle_profile_id) ?? null;
      }
    }

    const [weather, chargingGrid] = await Promise.all([
      fetchLocationWeatherContext(input.latitude, input.longitude, input.avg_ambient_temp_c),
      fetchChargingGridContext(input.latitude, input.longitude, 25),
    ]);

    const diagnosis = await evaluateBatteryWithBridge({
      ...input,
      equivalent_full_cycles_override: input.equivalent_full_cycles_override ?? undefined,
      battery_chemistry: input.battery_chemistry ?? preset?.batteryChemistry,
      replacement_cost_usd: preset?.replacementCostUsd,
      vehicle_model: input.vehicle_label,
    });

    const baselineSimulation = await simulateRangeWithBridge({
      usable_capacity_kwh: diagnosis.usable_capacity_kwh,
      factory_claimed_range_km: input.factory_claimed_range_km,
      base_wh_per_km: input.base_wh_per_km,
      ambient_temp_c: weather.current_temp_c,
      hvac_active: true,
      highway_percentage: 0.5,
      payload_kg: 150,
    });

    res.json({
      id: null,
      persisted: false,
      vehicle_label: input.vehicle_label,
      vin_last6: input.vin_last6 ?? null,
      asking_price_usd: input.asking_price_usd ?? null,
      location_label: input.location_label,
      latitude: input.latitude,
      longitude: input.longitude,
      created_at: new Date().toISOString(),
      inputs: {
        nominal_capacity_kwh: input.nominal_capacity_kwh,
        factory_claimed_range_km: input.factory_claimed_range_km,
        base_wh_per_km: input.base_wh_per_km,
        odometer_km: input.odometer_km,
        age_months: input.age_months,
        dc_fast_charge_ratio: input.dc_fast_charge_ratio,
        avg_ambient_temp_c: input.avg_ambient_temp_c,
        avg_depth_of_discharge: input.avg_depth_of_discharge,
      },
      diagnosis: {
        predicted_soh_percent: diagnosis.predicted_soh_percent,
        usable_capacity_kwh: diagnosis.usable_capacity_kwh,
        nominal_capacity_kwh: diagnosis.nominal_capacity_kwh,
        rul_cycles_remaining: diagnosis.rul_cycles_remaining,
        eol_threshold_crossed: diagnosis.eol_threshold_crossed,
        equivalent_full_cycles: diagnosis.equivalent_full_cycles,
        verdict: diagnosis.verdict,
        recommended_buffer_usd: diagnosis.recommended_buffer_usd,
        verdict_rationale: diagnosis.verdict_rationale,
      },
      shap_drivers: diagnosis.shap_top_drivers,
      degradation_curve: diagnosis.degradation_curve,
      baseline_simulation: baselineSimulation,
      saved_simulations: [],
      external_context: {
        weather,
        charging_grid: chargingGrid,
      },
    });
  } catch (error) {
    console.error('POST /api/evaluate-preview error:', error);
    res.status(500).json({
      error: { code: 'EVALUATION_ERROR', message: 'Failed to run battery diagnostic evaluation.' },
    });
  }
});

// Authenticated Full Pipeline + PostgreSQL Persistence
app.post('/api/evaluations', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = evaluationInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }

  const input = parsed.data;
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email ?? '', req.user!.name);
    const preset = input.vehicle_profile_id
      ? await getPresetProfileById(input.vehicle_profile_id)
      : null;

    const [weather, chargingGrid] = await Promise.all([
      fetchLocationWeatherContext(input.latitude, input.longitude, input.avg_ambient_temp_c),
      fetchChargingGridContext(input.latitude, input.longitude, 25),
    ]);

    const diagnosis = await evaluateBatteryWithBridge({
      ...input,
      equivalent_full_cycles_override: input.equivalent_full_cycles_override ?? undefined,
      battery_chemistry: input.battery_chemistry ?? preset?.batteryChemistry,
      replacement_cost_usd: preset?.replacementCostUsd,
      vehicle_model: input.vehicle_label,
    });

    const baselineInputs = {
      ambient_temp_c: weather.current_temp_c,
      hvac_active: true,
      highway_percentage: 0.5,
      payload_kg: 150,
    };

    const baselineSimulation = await simulateRangeWithBridge({
      usable_capacity_kwh: diagnosis.usable_capacity_kwh,
      factory_claimed_range_km: input.factory_claimed_range_km,
      base_wh_per_km: input.base_wh_per_km,
      ...baselineInputs,
    });

    const saved = await createEvaluationTx({
      userId: dbUser.id,
      vehicleProfileId: input.vehicle_profile_id ?? null,
      obdUploadId: input.obd_upload_id ?? null,
      vehicleLabel: input.vehicle_label,
      vinLast6: input.vin_last6 ?? null,
      askingPriceUsd: input.asking_price_usd ?? null,
      locationLabel: input.location_label,
      latitude: input.latitude,
      longitude: input.longitude,
      nominalCapacityKwh: input.nominal_capacity_kwh,
      factoryClaimedRangeKm: input.factory_claimed_range_km,
      baseWhPerKm: input.base_wh_per_km,
      odometerKm: input.odometer_km,
      ageMonths: input.age_months,
      dcFastChargeRatio: input.dc_fast_charge_ratio,
      avgAmbientTempC: input.avg_ambient_temp_c,
      avgDepthOfDischarge: input.avg_depth_of_discharge,
      diagnosis,
      baselineSimulation,
      baselineSimInputs: baselineInputs,
      weatherContext: weather,
      chargingContext: chargingGrid,
    });

    res.status(201).json({
      id: saved.id,
      persisted: true,
      vehicle_label: saved.vehicleLabel,
      vin_last6: saved.vinLast6,
      asking_price_usd: saved.askingPriceUsd,
      location_label: saved.locationLabel,
      latitude: saved.latitude,
      longitude: saved.longitude,
      created_at: saved.createdAt,
      inputs: {
        nominal_capacity_kwh: saved.nominalCapacityKwh,
        factory_claimed_range_km: saved.factoryClaimedRangeKm,
        base_wh_per_km: saved.baseWhPerKm,
        odometer_km: saved.odometerKm,
        age_months: saved.ageMonths,
        dc_fast_charge_ratio: saved.dcFastChargeRatio,
        avg_ambient_temp_c: saved.avgAmbientTempC,
        avg_depth_of_discharge: saved.avgDepthOfDischarge,
      },
      diagnosis: {
        predicted_soh_percent: diagnosis.predicted_soh_percent,
        usable_capacity_kwh: diagnosis.usable_capacity_kwh,
        nominal_capacity_kwh: diagnosis.nominal_capacity_kwh,
        rul_cycles_remaining: diagnosis.rul_cycles_remaining,
        eol_threshold_crossed: diagnosis.eol_threshold_crossed,
        equivalent_full_cycles: diagnosis.equivalent_full_cycles,
        verdict: diagnosis.verdict,
        recommended_buffer_usd: diagnosis.recommended_buffer_usd,
        verdict_rationale: diagnosis.verdict_rationale,
      },
      shap_drivers: diagnosis.shap_top_drivers,
      degradation_curve: diagnosis.degradation_curve,
      baseline_simulation: baselineSimulation,
      saved_simulations: [],
      external_context: {
        weather,
        charging_grid: chargingGrid,
      },
    });
  } catch (error) {
    console.error('POST /api/evaluations error:', error);
    res.status(500).json({
      error: { code: 'DATABASE_ERROR', message: 'Failed to save battery evaluation.' },
    });
  }
});

// Saved Evaluation History Ledger
app.get('/api/evaluations', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email ?? '', req.user!.name);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? '20'), 10) || 20));
    const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? '0'), 10) || 0);
    const verdict = typeof req.query.verdict === 'string' ? req.query.verdict : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    const result = await listEvaluationsForUser(dbUser.id, { verdict, search, limit, offset });
    res.json({
      items: result.items,
      total: result.total,
      limit,
      offset,
    });
  } catch (error) {
    console.error('GET /api/evaluations error:', error);
    res.status(500).json({
      error: { code: 'DATABASE_ERROR', message: 'Failed to load saved evaluations.' },
    });
  }
});

// Side-by-Side Comparison (2-3 vehicles)
app.get('/api/evaluations/compare', requireAuth, async (req: AuthRequest, res: Response) => {
  const rawIds = String(req.query.ids ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawIds.length < 2 || rawIds.length > 3) {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Provide 2 or 3 evaluation IDs to compare.' },
    });
    return;
  }

  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email ?? '', req.user!.name);
    const { rows, driverRows } = await getEvaluationsForCompare(rawIds, dbUser.id);
    if (rows.length < 2) {
      res.status(404).json({
        error: { code: 'EVALUATION_NOT_FOUND', message: 'Requested evaluations could not be found.' },
      });
      return;
    }

    const vehicles = rows.map((row) => {
      const topDriver = driverRows.find((d) => d.evaluationId === row.id);
      const citySim = simulateRange({
        usable_capacity_kwh: row.usableCapacityKwh,
        factory_claimed_range_km: row.factoryClaimedRangeKm,
        base_wh_per_km: row.baseWhPerKm,
        ambient_temp_c: 21,
        hvac_active: false,
        highway_percentage: 0,
        payload_kg: 75,
      });
      const hwySim = simulateRange({
        usable_capacity_kwh: row.usableCapacityKwh,
        factory_claimed_range_km: row.factoryClaimedRangeKm,
        base_wh_per_km: row.baseWhPerKm,
        ambient_temp_c: 20,
        hvac_active: true,
        highway_percentage: 1,
        payload_kg: 150,
      });
      const winterSim = simulateRange({
        usable_capacity_kwh: row.usableCapacityKwh,
        factory_claimed_range_km: row.factoryClaimedRangeKm,
        base_wh_per_km: row.baseWhPerKm,
        ambient_temp_c: -7,
        hvac_active: true,
        highway_percentage: 1,
        payload_kg: 150,
      });

      return {
        id: row.id,
        vehicle_label: row.vehicleLabel,
        location_label: row.locationLabel,
        odometer_km: row.odometerKm,
        age_months: row.ageMonths,
        asking_price_usd: row.askingPriceUsd,
        predicted_soh_percent: row.predictedSohPercent,
        usable_capacity_kwh: row.usableCapacityKwh,
        nominal_capacity_kwh: row.nominalCapacityKwh,
        rul_cycles_remaining: row.rulCyclesRemaining,
        verdict: row.verdict,
        recommended_buffer_usd: row.recommendedBufferUsd,
        top_shap_driver: topDriver
          ? `${topDriver.factorLabel} (${topDriver.relativeImpactPct}%)`
          : 'Cumulative Cycle Count',
        scenario_ranges_km: {
          city_21c: citySim.simulated_range_km,
          highway_110kmh: hwySim.simulated_range_km,
          winter_minus_7c: winterSim.simulated_range_km,
        },
      };
    });

    const bestSoh = vehicles.reduce((best, curr) =>
      curr.predicted_soh_percent > best.predicted_soh_percent ? curr : best,
    );
    const lowestBuffer = vehicles.reduce((best, curr) =>
      curr.recommended_buffer_usd < best.recommended_buffer_usd ? curr : best,
    );

    res.json({
      vehicles,
      best_soh_id: bestSoh.id,
      lowest_buffer_id: lowestBuffer.id,
    });
  } catch (error) {
    console.error('GET /api/evaluations/compare error:', error);
    res.status(500).json({
      error: { code: 'DATABASE_ERROR', message: 'Failed to compare evaluations.' },
    });
  }
});

// Get single saved evaluation
app.get('/api/evaluations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email ?? '', req.user!.name);
    const id = String(req.params.id);
    const detail = await getEvaluationDetailForUser(id, dbUser.id);
    if (!detail) {
      res.status(404).json({
        error: { code: 'EVALUATION_NOT_FOUND', message: 'Evaluation report not found.' },
      });
      return;
    }

    const { row, drivers, sims } = detail;
    const baselineSim = sims.find((s) => s.isBaseline) ?? sims[0];

    res.json({
      id: row.id,
      persisted: true,
      vehicle_label: row.vehicleLabel,
      vin_last6: row.vinLast6,
      asking_price_usd: row.askingPriceUsd,
      location_label: row.locationLabel,
      latitude: row.latitude,
      longitude: row.longitude,
      created_at: row.createdAt,
      inputs: {
        nominal_capacity_kwh: row.nominalCapacityKwh,
        factory_claimed_range_km: row.factoryClaimedRangeKm,
        base_wh_per_km: row.baseWhPerKm,
        odometer_km: row.odometerKm,
        age_months: row.ageMonths,
        dc_fast_charge_ratio: row.dcFastChargeRatio,
        avg_ambient_temp_c: row.avgAmbientTempC,
        avg_depth_of_discharge: row.avgDepthOfDischarge,
      },
      diagnosis: {
        predicted_soh_percent: row.predictedSohPercent,
        usable_capacity_kwh: row.usableCapacityKwh,
        nominal_capacity_kwh: row.nominalCapacityKwh,
        rul_cycles_remaining: row.rulCyclesRemaining,
        eol_threshold_crossed: row.predictedSohPercent < 80,
        equivalent_full_cycles: row.equivalentFullCycles,
        verdict: row.verdict,
        recommended_buffer_usd: row.recommendedBufferUsd,
        verdict_rationale: row.verdictRationale,
      },
      shap_drivers: drivers.map((d) => ({
        factor_key: d.factorKey,
        factor: d.factorLabel,
        evaluated_input: d.evaluatedInputDisplay,
        impact_pct: d.relativeImpactPct,
        attributed_soh_loss_pct: d.attributedSohLossPct,
        directional_effect: d.directionalEffect,
      })),
      degradation_curve: row.degradationCurve,
      baseline_simulation: baselineSim
        ? {
            simulated_range_km: baselineSim.simulatedRangeKm,
            factory_claimed_range_km: baselineSim.factoryClaimedRangeKm,
            range_retention_percent: baselineSim.rangeRetentionPercent,
            consumption_wh_per_km: baselineSim.consumptionWhPerKm,
            penalties: {
              temperature_impact_km: baselineSim.temperatureImpactKm,
              hvac_impact_km: baselineSim.hvacImpactKm,
              speed_impact_km: baselineSim.speedImpactKm,
            },
          }
        : simulateRange({
            usable_capacity_kwh: row.usableCapacityKwh,
            factory_claimed_range_km: row.factoryClaimedRangeKm,
            base_wh_per_km: row.baseWhPerKm,
            ambient_temp_c: row.avgAmbientTempC,
            hvac_active: true,
            highway_percentage: 0.5,
            payload_kg: 150,
          }),
      saved_simulations: sims
        .filter((s) => !s.isBaseline)
        .map((s) => ({
          id: s.id,
          scenario_name: s.scenarioName,
          ambient_temp_c: s.ambientTempC,
          hvac_active: s.hvacActive,
          highway_percentage: s.highwayPercentage,
          payload_kg: s.payloadKg,
          simulated_range_km: s.simulatedRangeKm,
          range_retention_percent: s.rangeRetentionPercent,
          consumption_wh_per_km: s.consumptionWhPerKm,
        })),
      external_context: {
        weather: row.weatherContext,
        charging_grid: row.chargingContext,
      },
    });
  } catch (error) {
    console.error('GET /api/evaluations/:id error:', error);
    res.status(500).json({
      error: { code: 'DATABASE_ERROR', message: 'Failed to retrieve evaluation.' },
    });
  }
});

// Delete saved evaluation
app.delete('/api/evaluations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email ?? '', req.user!.name);
    const id = String(req.params.id);
    const deleted = await deleteEvaluationForUser(id, dbUser.id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'EVALUATION_NOT_FOUND', message: 'Evaluation report not found.' },
      });
      return;
    }
    res.status(204).send();
  } catch (error) {
    console.error('DELETE /api/evaluations/:id error:', error);
    res.status(500).json({
      error: { code: 'DATABASE_ERROR', message: 'Failed to delete evaluation.' },
    });
  }
});

// Interactive Range Simulation endpoint
app.post('/api/range/simulate', optionalAuth, async (req: AuthRequest, res: Response) => {
  const parsed = rangeSimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }

  const input = parsed.data;
  const result = await simulateRangeWithBridge(input);
  let simulationId: string | null = null;

  if (input.save_snapshot && input.evaluation_id && req.user) {
    try {
      const dbUser = await getOrCreateUser(req.user.uid, req.user.email ?? '', req.user.name);
      const saved = await saveRangeSimulationSnapshot(
        input.evaluation_id,
        dbUser.id,
        input.scenario_name,
        {
          ambient_temp_c: input.ambient_temp_c,
          hvac_active: input.hvac_active,
          highway_percentage: input.highway_percentage,
          payload_kg: input.payload_kg,
        },
        result,
      );
      simulationId = saved?.id ?? null;
    } catch (error) {
      console.error('Failed to save simulation snapshot:', error);
    }
  }

  res.json({
    ...result,
    simulation_id: simulationId,
  });
});

// Delete a saved Range Simulation scenario (user-owned non-baseline snapshot)
app.delete('/api/range/simulations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const simId = String(req.params.id ?? '');
  if (!z.string().uuid().safeParse(simId).success) {
    res.status(400).json({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid simulation ID.' },
    });
    return;
  }

  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email ?? '', req.user!.name);
    const deleted = await deleteRangeSimulationForUser(simId, dbUser.id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'SIMULATION_NOT_FOUND', message: 'Range scenario not found.' },
      });
      return;
    }
    res.status(204).send();
  } catch (error) {
    console.error('DELETE /api/range/simulations/:id error:', error);
    res.status(500).json({
      error: { code: 'DATABASE_ERROR', message: 'Failed to delete range scenario.' },
    });
  }
});

// Unknown API routes must not fall through to the SPA index.html
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
});

// JSON error envelope for body-parser failures (malformed JSON, payload too large, ...)
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  const e = err as { status?: number; type?: string };
  if (e && typeof e.status === 'number' && e.status >= 400 && e.status < 500) {
    res.status(e.status).json({
      error: {
        code: e.type === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
        message: e.type === 'entity.parse.failed' ? 'Request body is not valid JSON.' : 'Invalid request.',
      },
    });
    return;
  }
  next(err);
});

// Vite / Static Frontend Mounting
async function startServer() {
  const dbReady = await probeDbConnection();
  if (dbReady) {
    try {
      await ensurePresetProfilesSeeded();
    } catch (err) {
      console.warn(
        'Skipping automatic preset seed (ensure PostgreSQL is running and schema is pushed):',
        err instanceof Error ? err.message : err,
      );
    }
  } else {
    console.log('VoltCheck AI: PostgreSQL unavailable — running with static preset fallbacks.');
  }

  const httpServer = http.createServer(app);
  const disableHmr =
    process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
  if (disableHmr) {
    process.env['DISABLE_HMR'] = 'true';
  }

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: disableHmr ? false : undefined,
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (disableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (result?.code) {
            const patched = result.code
              .replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket disabled */',
              )
              .replace(
                'setupForwardConsoleHandler(transport, forwardConsole);',
                '/* Console forwarding disabled */',
              );
            res.type('application/javascript').send(patched);
            return;
          }
        } catch {
          // Fall back to default vite.middlewares if transformRequest fails
        }
        next();
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`VoltCheck AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
