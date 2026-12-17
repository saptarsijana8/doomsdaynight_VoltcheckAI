# VoltCheck AI — PostgreSQL Database Schema Specification

**Database Engine**: PostgreSQL 16+  
**Primary Purpose**: Persist vehicle preset reference profiles, OBD-II upload telemetry summaries, ML battery health evaluations, TreeSHAP factor attributions, physics-ML range simulation runs, and cached external weather/charging infrastructure snapshots.

---

## 1. Entity-Relationship (ER) Overview

```text
+--------------------------------+          +------------------------------------+
| vehicle_reference_profiles     |          | obd_telemetry_uploads              |
|--------------------------------|          |------------------------------------|
| PK id (UUID)                   |          | PK id (UUID)                       |
|    slug (TEXT UNIQUE)          |          |    filename (TEXT)                 |
|    make, model, model_year     |          |    file_format (obd_file_format)   |
|    nominal_capacity_kwh        |          |    source_app (TEXT)               |
|    factory_claimed_range_km    |          |    row_count, anomalous_rows_count |
|    base_wh_per_km              |          |    extracted_telemetry (JSONB)     |
|    battery_chemistry           |          |    created_at                      |
|    replacement_cost_usd        |          +-----------------+------------------+
+---------------+----------------+                            |
                | 1                                           | 0..1
                |                                             |
                | 0..N                                        v 0..N
+---------------v---------------------------------------------+------------------+
| battery_evaluations                                                            |
|--------------------------------------------------------------------------------|
| PK id (UUID)                                                                   |
| FK vehicle_profile_id -> vehicle_reference_profiles(id) (NULLABLE)             |
| FK obd_upload_id -> obd_telemetry_uploads(id) (NULLABLE)                       |
|    vehicle_label, location_label, latitude, longitude                          |
|    nominal_capacity_kwh, odometer_km, age_months, dc_fast_charge_ratio         |
|    avg_ambient_temp_c, avg_depth_of_discharge, asking_price_usd                |
|    predicted_soh_percent, usable_capacity_kwh, rul_cycles_remaining            |
|    verdict (verdict_type), recommended_buffer_usd, model_version               |
|    degradation_curve (JSONB), charging_summary (JSONB), weather_summary (JSONB)|
|    created_at, updated_at                                                      |
+---------------+---------------------------------------------+------------------+
                | 1                                           | 1
                |                                             |
                v 1..N                                        v 0..N
+---------------+----------------+          +-----------------+------------------+
| shap_driver_attributions       |          | range_simulations                  |
|--------------------------------|          |------------------------------------|
| PK id (UUID)                   |          | PK id (UUID)                       |
| FK evaluation_id               |          | FK evaluation_id                   |
|    factor_key, factor_label    |          |    scenario_name                   |
|    evaluated_input_display     |          |    ambient_temp_c, hvac_active     |
|    relative_impact_pct         |          |    highway_percentage, payload_kg  |
|    attributed_soh_loss_pct     |          |    simulated_range_km              |
|    directional_effect          |          |    factory_claimed_range_km        |
|    sort_order                  |          |    range_retention_percent         |
+--------------------------------+          |    consumption_wh_per_km           |
                                            |    temperature_impact_km           |
                                            |    hvac_impact_km, speed_impact_km |
                                            |    created_at                      |
                                            +------------------------------------+

+--------------------------------------------------------------------------------+
| external_context_snapshots (Standalone Spatial Cache)                          |
|--------------------------------------------------------------------------------|
| PK id (UUID)                                                                   |
|    cache_key (TEXT UNIQUE)  -- e.g. "weather:37.8:-122.4" or "ocm:37.8:-122.4" |
|    provider (TEXT)          -- "open_meteo" | "open_charge_map"                |
|    lat_bucket, lon_bucket, radius_km                                           |
|    payload (JSONB)                                                             |
|    fetched_at, expires_at                                                      |
+--------------------------------------------------------------------------------+
```

---

## 2. Custom Enum Types & Extensions

```sql
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TYPE verdict_type AS ENUM ('Buy', 'Negotiate', 'Avoid');

CREATE TYPE chemistry_type AS ENUM (
  'NMC',   -- Nickel Manganese Cobalt
  'NCA',   -- Nickel Cobalt Aluminum
  'LFP',   -- Lithium Iron Phosphate
  'LMO'    -- Lithium Manganese Oxide (early generation EVs)
);

CREATE TYPE obd_file_format AS ENUM ('csv', 'json');

CREATE TYPE driver_severity_type AS ENUM (
  'Significantly Accelerated',
  'Accelerated',
  'Expected Base Wear',
  'Expected Shelf Fade',
  'Moderate Stress',
  'Protective / Positive'
);
```

---

## 3. Complete Table Definitions (DDL)

### 3.1 `vehicle_reference_profiles`
Stores baseline factory specifications for common EV models used both as quick-start hackathon presets and as normalization baselines for custom evaluations.

```sql
CREATE TABLE vehicle_reference_profiles (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                     TEXT NOT NULL UNIQUE,
  make                     TEXT NOT NULL,
  model                    TEXT NOT NULL,
  trim_name                TEXT NOT NULL,
  model_year               SMALLINT NOT NULL CHECK (model_year BETWEEN 2011 AND 2030),
  battery_chemistry        chemistry_type NOT NULL,
  nominal_capacity_kwh     NUMERIC(6,2) NOT NULL CHECK (nominal_capacity_kwh BETWEEN 15.0 AND 220.0),
  usable_new_capacity_kwh  NUMERIC(6,2) NOT NULL CHECK (usable_new_capacity_kwh > 0),
  factory_claimed_range_km NUMERIC(6,1) NOT NULL CHECK (factory_claimed_range_km > 0),
  base_wh_per_km           NUMERIC(6,2) NOT NULL CHECK (base_wh_per_km BETWEEN 90.0 AND 450.0),
  replacement_cost_usd     INTEGER NOT NULL CHECK (replacement_cost_usd >= 2000),
  default_presets          JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active                BOOLEAN NOT NULL DEFAULT TRUE,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_vehicle_ref_make_model ON vehicle_reference_profiles (make, model, model_year);
```

### 3.2 `obd_telemetry_uploads`
Captures metadata, validation counts, and normalized aggregate features parsed from user-uploaded OBD-II CSV/JSON logs.

```sql
CREATE TABLE obd_telemetry_uploads (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename              TEXT NOT NULL,
  file_format           obd_file_format NOT NULL,
  file_size_bytes       INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  detected_source_app   TEXT NOT NULL DEFAULT 'Generic OBD-II',
  total_rows_parsed     INTEGER NOT NULL CHECK (total_rows_parsed >= 0),
  anomalous_rows_dropped INTEGER NOT NULL DEFAULT 0 CHECK (anomalous_rows_dropped >= 0),
  computed_metrics      JSONB NOT NULL,
  validation_warnings   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 3.3 `battery_evaluations`
Primary diagnostic ledger storing submitted vehicle parameters, ML predictions, calibrated buyer verdicts, and embedded environmental/trajectory snapshots for deterministic report viewing and printing.

```sql
CREATE TABLE battery_evaluations (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_profile_id       UUID REFERENCES vehicle_reference_profiles(id) ON DELETE SET NULL,
  obd_upload_id            UUID REFERENCES obd_telemetry_uploads(id) ON DELETE SET NULL,

  -- Vehicle & Seller Metadata
  vehicle_label            TEXT NOT NULL,
  vin_last6                TEXT CHECK (vin_last6 IS NULL OR char_length(vin_last6) <= 17),
  asking_price_usd         INTEGER CHECK (asking_price_usd IS NULL OR asking_price_usd >= 0),
  location_label           TEXT NOT NULL DEFAULT 'San Francisco, CA',
  latitude                 NUMERIC(8,5) NOT NULL DEFAULT 37.77490,
  longitude                NUMERIC(8,5) NOT NULL DEFAULT -122.41940,

  -- Core ML Input Features
  nominal_capacity_kwh     NUMERIC(6,2) NOT NULL CHECK (nominal_capacity_kwh BETWEEN 15.0 AND 220.0),
  factory_claimed_range_km NUMERIC(6,1) NOT NULL DEFAULT 480.0 CHECK (factory_claimed_range_km > 0),
  base_wh_per_km           NUMERIC(6,2) NOT NULL DEFAULT 156.0 CHECK (base_wh_per_km BETWEEN 90.0 AND 450.0),
  odometer_km              INTEGER NOT NULL CHECK (odometer_km >= 0 AND odometer_km <= 1500000),
  age_months               SMALLINT NOT NULL CHECK (age_months >= 0 AND age_months <= 360),
  dc_fast_charge_ratio     NUMERIC(4,3) NOT NULL CHECK (dc_fast_charge_ratio BETWEEN 0.000 AND 1.000),
  avg_ambient_temp_c       NUMERIC(5,2) NOT NULL CHECK (avg_ambient_temp_c BETWEEN -40.0 AND 60.0),
  avg_depth_of_discharge   NUMERIC(4,3) NOT NULL CHECK (avg_depth_of_discharge BETWEEN 0.050 AND 1.000),

  -- Engineered Features & ML Predictions
  equivalent_full_cycles   NUMERIC(8,1) NOT NULL CHECK (equivalent_full_cycles >= 0),
  predicted_soh_percent    NUMERIC(5,2) NOT NULL CHECK (predicted_soh_percent BETWEEN 0.00 AND 100.00),
  usable_capacity_kwh      NUMERIC(6,2) NOT NULL CHECK (usable_capacity_kwh >= 0.00),
  rul_cycles_remaining     INTEGER NOT NULL CHECK (rul_cycles_remaining >= 0),
  eol_threshold_crossed    BOOLEAN GENERATED ALWAYS AS (predicted_soh_percent < 80.00) STORED,

  -- Buyer Decision Framework
  verdict                  verdict_type NOT NULL,
  recommended_buffer_usd   INTEGER NOT NULL CHECK (recommended_buffer_usd >= 0),
  verdict_rationale        TEXT NOT NULL,
  model_version            TEXT NOT NULL DEFAULT 'voltcheck-real-tree-stress-v2.0.0',

  -- Snapshot Payloads for Fast Read / Print Export
  degradation_curve        JSONB NOT NULL,
  weather_context          JSONB NOT NULL DEFAULT '{}'::jsonb,
  charging_context         JSONB NOT NULL DEFAULT '{}'::jsonb,

  is_bookmarked            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_evaluations_created_at ON battery_evaluations (created_at DESC);
CREATE INDEX idx_evaluations_verdict ON battery_evaluations (verdict);
CREATE INDEX idx_evaluations_soh ON battery_evaluations (predicted_soh_percent);
CREATE INDEX idx_evaluations_bookmarked ON battery_evaluations (is_bookmarked) WHERE is_bookmarked = TRUE;
```

### 3.4 `shap_driver_attributions`
Normalized TreeSHAP feature attribution rows linked 1:N to `battery_evaluations`.

```sql
CREATE TABLE shap_driver_attributions (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id            UUID NOT NULL REFERENCES battery_evaluations(id) ON DELETE CASCADE,
  factor_key               TEXT NOT NULL,
  factor_label             TEXT NOT NULL,
  evaluated_input_display  TEXT NOT NULL,
  relative_impact_pct      NUMERIC(5,2) NOT NULL CHECK (relative_impact_pct >= 0.00 AND relative_impact_pct <= 100.00),
  attributed_soh_loss_pct  NUMERIC(5,2) NOT NULL,
  directional_effect       driver_severity_type NOT NULL,
  sort_order               SMALLINT NOT NULL DEFAULT 1
);

CREATE INDEX idx_shap_evaluation_id ON shap_driver_attributions (evaluation_id, sort_order);
```

### 3.5 `range_simulations`
Stores baseline and user-adjusted driving scenario simulations tied to an evaluation.

```sql
CREATE TABLE range_simulations (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id            UUID NOT NULL REFERENCES battery_evaluations(id) ON DELETE CASCADE,
  scenario_name            TEXT NOT NULL DEFAULT 'Custom Scenario',
  is_baseline              BOOLEAN NOT NULL DEFAULT FALSE,

  -- Simulation Input Parameters
  ambient_temp_c           NUMERIC(5,2) NOT NULL CHECK (ambient_temp_c BETWEEN -30.0 AND 55.0),
  hvac_active              BOOLEAN NOT NULL DEFAULT TRUE,
  highway_percentage       NUMERIC(4,3) NOT NULL CHECK (highway_percentage BETWEEN 0.000 AND 1.000),
  payload_kg               SMALLINT NOT NULL DEFAULT 75 CHECK (payload_kg BETWEEN 0 AND 1000),

  -- Simulation Outputs
  simulated_range_km       NUMERIC(6,1) NOT NULL CHECK (simulated_range_km >= 0.0),
  factory_claimed_range_km NUMERIC(6,1) NOT NULL CHECK (factory_claimed_range_km > 0.0),
  range_retention_percent  NUMERIC(5,2) NOT NULL CHECK (range_retention_percent >= 0.00),
  consumption_wh_per_km    NUMERIC(6,1) NOT NULL CHECK (consumption_wh_per_km > 0.0),
  temperature_impact_km    NUMERIC(6,1) NOT NULL,
  hvac_impact_km           NUMERIC(6,1) NOT NULL,
  speed_impact_km          NUMERIC(6,1) NOT NULL,

  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_range_sim_evaluation_id ON range_simulations (evaluation_id, created_at DESC);
```

### 3.6 `external_context_snapshots`
Spatial-bucketed cache table preventing redundant calls to Open-Meteo and Open Charge Map.

```sql
CREATE TABLE external_context_snapshots (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cache_key    TEXT NOT NULL UNIQUE,
  provider     TEXT NOT NULL CHECK (provider IN ('open_meteo', 'open_charge_map')),
  lat_bucket   NUMERIC(5,1) NOT NULL,
  lon_bucket   NUMERIC(5,1) NOT NULL,
  radius_km    SMALLINT DEFAULT 25,
  payload      JSONB NOT NULL,
  fetched_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_ext_cache_expires ON external_context_snapshots (expires_at);
```

---

## 4. Seed Data: Preset EV Vehicle Reference Profiles

Each reference profile embeds three wear archetypes (`gentle_ac`, `mixed_use`, `heavy_dcfc_heat`) in `default_presets` so users and hackathon judges can test healthy, borderline, and critical packs in one click.

```sql
INSERT INTO vehicle_reference_profiles (
  slug, make, model, trim_name, model_year, battery_chemistry,
  nominal_capacity_kwh, usable_new_capacity_kwh, factory_claimed_range_km,
  base_wh_per_km, replacement_cost_usd, default_presets
) VALUES
(
  'tesla-model-3-lr-2021', 'Tesla', 'Model 3', 'Long Range AWD', 2021, 'NCA',
  75.00, 72.50, 480.0, 156.3, 14500,
  '[
    {"archetype":"gentle_ac","label":"Gentle AC · Moderate Climate","odometer_km":42000,"age_months":36,"dc_fast_charge_ratio":0.12,"avg_ambient_temp_c":19.5,"avg_depth_of_discharge":0.45},
    {"archetype":"mixed_use","label":"Mixed Commute · Standard","odometer_km":68000,"age_months":42,"dc_fast_charge_ratio":0.45,"avg_ambient_temp_c":24.5,"avg_depth_of_discharge":0.75},
    {"archetype":"heavy_dcfc_heat","label":"Heavy Supercharging · Phoenix Heat","odometer_km":128000,"age_months":54,"dc_fast_charge_ratio":0.68,"avg_ambient_temp_c":29.5,"avg_depth_of_discharge":0.85}
  ]'::jsonb
),
(
  'hyundai-ioniq-5-rwd-2022', 'Hyundai', 'IONIQ 5', 'Long Range RWD', 2022, 'NMC',
  77.40, 74.00, 488.0, 158.6, 15800,
  '[
    {"archetype":"gentle_ac","label":"Home L2 Charged · Mild","odometer_km":28000,"age_months":24,"dc_fast_charge_ratio":0.15,"avg_ambient_temp_c":18.0,"avg_depth_of_discharge":0.50},
    {"archetype":"mixed_use","label":"Road-Trip Mixed · 800V DC","odometer_km":64000,"age_months":36,"dc_fast_charge_ratio":0.48,"avg_ambient_temp_c":23.0,"avg_depth_of_discharge":0.70}
  ]'::jsonb
),
(
  'nissan-leaf-plus-2020', 'Nissan', 'LEAF', 'SL Plus (Passive Air-Cooled)', 2020, 'NMC',
  62.00, 59.00, 363.0, 170.8, 11500,
  '[
    {"archetype":"mixed_use","label":"Suburban Commuter","odometer_km":58000,"age_months":48,"dc_fast_charge_ratio":0.28,"avg_ambient_temp_c":21.0,"avg_depth_of_discharge":0.65},
    {"archetype":"heavy_dcfc_heat","label":"Heavy CHAdeMO · Warm Climate","odometer_km":105000,"age_months":62,"dc_fast_charge_ratio":0.64,"avg_ambient_temp_c":30.5,"avg_depth_of_discharge":0.82}
  ]'::jsonb
),
(
  'chevy-bolt-ev-2021', 'Chevrolet', 'Bolt EV', 'Premier 66 kWh', 2021, 'NMC',
  66.00, 64.00, 417.0, 158.3, 12500,
  '[
    {"archetype":"gentle_ac","label":"Gentle City Commute","odometer_km":39000,"age_months":38,"dc_fast_charge_ratio":0.10,"avg_ambient_temp_c":17.5,"avg_depth_of_discharge":0.52}
  ]'::jsonb
),
(
  'ford-mach-e-ext-2022', 'Ford', 'Mustang Mach-E', 'Premium Extended Range', 2022, 'NMC',
  91.00, 88.00, 490.0, 185.7, 16500,
  '[
    {"archetype":"mixed_use","label":"Fleet Highway Mixed","odometer_km":74000,"age_months":34,"dc_fast_charge_ratio":0.42,"avg_ambient_temp_c":22.0,"avg_depth_of_discharge":0.72}
  ]'::jsonb
);
```

---

## 5. Core Query Patterns

### 5.1 Saved Evaluation History Ledger (Filtered & Paginated)
```sql
SELECT
  be.id,
  be.vehicle_label,
  be.location_label,
  be.odometer_km,
  be.age_months,
  be.predicted_soh_percent,
  be.usable_capacity_kwh,
  be.rul_cycles_remaining,
  be.verdict,
  be.recommended_buffer_usd,
  be.asking_price_usd,
  be.created_at,
  (
    SELECT s.factor_label
    FROM shap_driver_attributions s
    WHERE s.evaluation_id = be.id
    ORDER BY s.sort_order ASC
    LIMIT 1
  ) AS primary_driver
FROM battery_evaluations be
WHERE ($1::verdict_type IS NULL OR be.verdict = $1)
  AND ($2::text IS NULL OR be.vehicle_label ILIKE '%' || $2 || '%' OR be.location_label ILIKE '%' || $2 || '%')
ORDER BY be.created_at DESC
LIMIT $3 OFFSET $4;
```

### 5.2 Side-by-Side Comparison Query (Up to 3 Evaluation UUIDs)
```sql
SELECT
  be.*,
  COALESCE(
    json_agg(
      json_build_object(
        'factor', s.factor_label,
        'evaluated_input', s.evaluated_input_display,
        'impact_pct', s.relative_impact_pct,
        'loss_pct', s.attributed_soh_loss_pct,
        'effect', s.directional_effect
      ) ORDER BY s.sort_order ASC
    ) FILTER (WHERE s.id IS NOT NULL),
    '[]'::json
  ) AS shap_drivers
FROM battery_evaluations be
LEFT JOIN shap_driver_attributions s ON s.evaluation_id = be.id
WHERE be.id = ANY($1::uuid[])
GROUP BY be.id;
```
