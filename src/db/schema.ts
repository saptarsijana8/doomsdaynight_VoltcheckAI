import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export interface PresetArchetypeJson {
  archetype: string;
  label: string;
  odometer_km: number;
  age_months: number;
  dc_fast_charge_ratio: number;
  avg_ambient_temp_c: number;
  avg_depth_of_discharge: number;
}

export interface DegradationCurvePointJson {
  cycles: number;
  year: number;
  gentle_ac_soh: number;
  mixed_soh: number;
  heavy_dcfc_soh: number;
  evaluated_vehicle_soh: number;
}

export interface WeatherContextJson {
  source: string;
  current_temp_c: number;
  annual_mean_temp_c: number;
  annual_days_above_30c: number;
}

export interface ChargingContextJson {
  source: string;
  radius_km: number;
  total_stations: number;
  dc_fast_chargers_50kw_plus: number;
  max_power_kw: number;
  readiness_level: 'High' | 'Moderate' | 'Sparse' | 'Unavailable';
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const vehicleReferenceProfiles = pgTable('vehicle_reference_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: text('slug').notNull().unique(),
  make: text('make').notNull(),
  model: text('model').notNull(),
  trimName: text('trim_name').notNull(),
  modelYear: integer('model_year').notNull(),
  batteryChemistry: text('battery_chemistry').notNull(),
  nominalCapacityKwh: real('nominal_capacity_kwh').notNull(),
  usableNewCapacityKwh: real('usable_new_capacity_kwh').notNull(),
  factoryClaimedRangeKm: real('factory_claimed_range_km').notNull(),
  baseWhPerKm: real('base_wh_per_km').notNull(),
  replacementCostUsd: integer('replacement_cost_usd').notNull(),
  defaultPresets: jsonb('default_presets').$type<PresetArchetypeJson[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const obdTelemetryUploads = pgTable('obd_telemetry_uploads', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  filename: text('filename').notNull(),
  fileFormat: text('file_format').notNull(),
  fileSizeBytes: integer('file_size_bytes').notNull(),
  detectedSourceApp: text('detected_source_app').notNull().default('Generic OBD-II'),
  totalRowsParsed: integer('total_rows_parsed').notNull(),
  anomalousRowsDropped: integer('anomalous_rows_dropped').notNull().default(0),
  computedMetrics: jsonb('computed_metrics').$type<Record<string, number>>().notNull(),
  validationWarnings: jsonb('validation_warnings').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const batteryEvaluations = pgTable('battery_evaluations', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  vehicleProfileId: uuid('vehicle_profile_id').references(() => vehicleReferenceProfiles.id, {
    onDelete: 'set null',
  }),
  obdUploadId: uuid('obd_upload_id').references(() => obdTelemetryUploads.id, {
    onDelete: 'set null',
  }),
  vehicleLabel: text('vehicle_label').notNull(),
  vinLast6: text('vin_last6'),
  askingPriceUsd: integer('asking_price_usd'),
  locationLabel: text('location_label').notNull().default('San Francisco, CA'),
  latitude: real('latitude').notNull().default(37.7749),
  longitude: real('longitude').notNull().default(-122.4194),
  nominalCapacityKwh: real('nominal_capacity_kwh').notNull(),
  factoryClaimedRangeKm: real('factory_claimed_range_km').notNull().default(480.0),
  baseWhPerKm: real('base_wh_per_km').notNull().default(156.3),
  odometerKm: integer('odometer_km').notNull(),
  ageMonths: integer('age_months').notNull(),
  dcFastChargeRatio: real('dc_fast_charge_ratio').notNull(),
  avgAmbientTempC: real('avg_ambient_temp_c').notNull(),
  avgDepthOfDischarge: real('avg_depth_of_discharge').notNull(),
  equivalentFullCycles: real('equivalent_full_cycles').notNull(),
  predictedSohPercent: real('predicted_soh_percent').notNull(),
  usableCapacityKwh: real('usable_capacity_kwh').notNull(),
  rulCyclesRemaining: integer('rul_cycles_remaining').notNull(),
  verdict: text('verdict').notNull(),
  recommendedBufferUsd: integer('recommended_buffer_usd').notNull(),
  verdictRationale: text('verdict_rationale').notNull(),
  modelVersion: text('model_version').notNull().default('voltcheck-real-tree-stress-v2.0.0'),
  degradationCurve: jsonb('degradation_curve').$type<DegradationCurvePointJson[]>().notNull(),
  weatherContext: jsonb('weather_context').$type<WeatherContextJson>().notNull(),
  chargingContext: jsonb('charging_context').$type<ChargingContextJson>().notNull(),
  isBookmarked: boolean('is_bookmarked').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const shapDriverAttributions = pgTable('shap_driver_attributions', {
  id: uuid('id').defaultRandom().primaryKey(),
  evaluationId: uuid('evaluation_id')
    .references(() => batteryEvaluations.id, { onDelete: 'cascade' })
    .notNull(),
  factorKey: text('factor_key').notNull(),
  factorLabel: text('factor_label').notNull(),
  evaluatedInputDisplay: text('evaluated_input_display').notNull(),
  relativeImpactPct: real('relative_impact_pct').notNull(),
  attributedSohLossPct: real('attributed_soh_loss_pct').notNull(),
  directionalEffect: text('directional_effect').notNull(),
  sortOrder: integer('sort_order').notNull().default(1),
});

export const rangeSimulations = pgTable('range_simulations', {
  id: uuid('id').defaultRandom().primaryKey(),
  evaluationId: uuid('evaluation_id')
    .references(() => batteryEvaluations.id, { onDelete: 'cascade' })
    .notNull(),
  scenarioName: text('scenario_name').notNull().default('Custom Scenario'),
  isBaseline: boolean('is_baseline').notNull().default(false),
  ambientTempC: real('ambient_temp_c').notNull(),
  hvacActive: boolean('hvac_active').notNull().default(true),
  highwayPercentage: real('highway_percentage').notNull(),
  payloadKg: integer('payload_kg').notNull().default(75),
  simulatedRangeKm: real('simulated_range_km').notNull(),
  factoryClaimedRangeKm: real('factory_claimed_range_km').notNull(),
  rangeRetentionPercent: real('range_retention_percent').notNull(),
  consumptionWhPerKm: real('consumption_wh_per_km').notNull(),
  temperatureImpactKm: real('temperature_impact_km').notNull(),
  hvacImpactKm: real('hvac_impact_km').notNull(),
  speedImpactKm: real('speed_impact_km').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const externalContextSnapshots = pgTable('external_context_snapshots', {
  id: uuid('id').defaultRandom().primaryKey(),
  cacheKey: text('cache_key').notNull().unique(),
  provider: text('provider').notNull(),
  latBucket: real('lat_bucket').notNull(),
  lonBucket: real('lon_bucket').notNull(),
  radiusKm: integer('radius_km').default(25),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  fetchedAt: timestamp('fetched_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  evaluations: many(batteryEvaluations),
  obdUploads: many(obdTelemetryUploads),
}));

export const batteryEvaluationsRelations = relations(batteryEvaluations, ({ one, many }) => ({
  user: one(users, {
    fields: [batteryEvaluations.userId],
    references: [users.id],
  }),
  vehicleProfile: one(vehicleReferenceProfiles, {
    fields: [batteryEvaluations.vehicleProfileId],
    references: [vehicleReferenceProfiles.id],
  }),
  obdUpload: one(obdTelemetryUploads, {
    fields: [batteryEvaluations.obdUploadId],
    references: [obdTelemetryUploads.id],
  }),
  shapDrivers: many(shapDriverAttributions),
  simulations: many(rangeSimulations),
}));

export const shapDriverAttributionsRelations = relations(shapDriverAttributions, ({ one }) => ({
  evaluation: one(batteryEvaluations, {
    fields: [shapDriverAttributions.evaluationId],
    references: [batteryEvaluations.id],
  }),
}));

export const rangeSimulationsRelations = relations(rangeSimulations, ({ one }) => ({
  evaluation: one(batteryEvaluations, {
    fields: [rangeSimulations.evaluationId],
    references: [batteryEvaluations.id],
  }),
}));
