# VoltCheck AI — API Specification

**Version**: 1.0.0  
**Architecture**:  
- **Public Gateway API** (`/api/*`): Node.js + Express.js (`http://localhost:3000/api`)  
- **Internal ML Microservice** (`/api/v1/*`): Python FastAPI (`http://voltcheck-ml:8000/api/v1`)  
- **External APIs**: Open-Meteo Weather API & Open Charge Map API  

---

## 1. Conventions & Error Envelope

### 1.1 Headers
- `Content-Type: application/json` for all JSON payloads (`multipart/form-data` supported on `/api/obd/parse`).
- Internal Gateway-to-FastAPI calls include `X-Internal-Token: <ML_SERVICE_INTERNAL_TOKEN>`.
- Rate limit headers returned on public `/api/*` responses: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.

### 1.2 Standard Error Response
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "dc_fast_charge_ratio must be between 0.0 and 1.0",
    "details": [
      { "field": "dc_fast_charge_ratio", "issue": "Number must be less than or equal to 1" }
    ],
    "request_id": "req_9f42c1a8"
  }
}
```

| HTTP Status | Error Code | Meaning |
| :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` / `OBD_PARSE_ERROR` | Invalid numeric bounds, malformed CSV/JSON log, or missing required fields. |
| `404` | `EVALUATION_NOT_FOUND` | Requested evaluation UUID does not exist. |
| `413` | `PAYLOAD_TOO_LARGE` | OBD-II upload exceeds 5 MB limit. |
| `429` | `RATE_LIMIT_EXCEEDED` | Sliding window limit exceeded (60 req/min per IP). |
| `502` | `ML_SERVICE_UNAVAILABLE` | Internal FastAPI ML microservice unreachable or timed out (>5,000 ms). |

---

## 2. Public Express Gateway Endpoints

### 2.1 `GET /api/health`
Verifies Gateway, PostgreSQL connection pool, and FastAPI ML model readiness.
- **Response `200 OK`**:
```json
{
  "status": "healthy",
  "services": {
    "gateway": "up",
    "postgres": "connected",
    "ml_engine": "ready"
  },
  "timestamp": "2026-12-12T22:25:00Z"
}
```

---

### 2.2 `GET /api/presets`
Returns seeded EV vehicle reference profiles and wear archetypes for quick-start testing.
- **Response `200 OK`**:
```json
{
  "presets": [
    {
      "id": "b1a7e290-41b3-4f21-8c1a-77a9b8001001",
      "slug": "tesla-model-3-lr-2021",
      "make": "Tesla",
      "model": "Model 3",
      "trim_name": "Long Range AWD",
      "model_year": 2021,
      "battery_chemistry": "NCA",
      "nominal_capacity_kwh": 75.0,
      "factory_claimed_range_km": 480.0,
      "base_wh_per_km": 156.3,
      "replacement_cost_usd": 14500,
      "archetypes": [
        {
          "archetype": "mixed_use",
          "label": "Mixed Commute · Standard",
          "odometer_km": 68000,
          "age_months": 42,
          "dc_fast_charge_ratio": 0.45,
          "avg_ambient_temp_c": 24.5,
          "avg_depth_of_discharge": 0.75
        }
      ]
    }
  ]
}
```

---

### 2.3 `POST /api/obd/parse`
Ingests an uploaded `.csv` or `.json` OBD-II log, strips sensor anomalies, and returns computed diagnostic inputs ready for user review or immediate evaluation.
- **Request**: `multipart/form-data` (`file`: `.csv` or `.json`, max `5 MB`) OR `application/json` `{ "filename": "scan.csv", "content": "..." }`.
- **Response `200 OK`**:
```json
{
  "obd_upload_id": "d8e4a310-7c2f-491b-910a-0c8122b3e411",
  "detected_source_app": "Scan My Tesla",
  "total_rows_parsed": 1420,
  "anomalous_rows_dropped": 14,
  "extracted_telemetry": {
    "nominal_capacity_kwh": 75.0,
    "odometer_km": 71240,
    "age_months": 44,
    "dc_fast_charge_ratio": 0.52,
    "avg_ambient_temp_c": 26.8,
    "avg_depth_of_discharge": 0.71,
    "equivalent_full_cycles": 198.4,
    "thermal_stress_hours_over_30c": 412
  },
  "warnings": [
    "Dropped 14 rows with NaN pack temperature or negative cell voltage spikes."
  ]
}
```

---

### 2.4 `POST /api/evaluations`
Executes the complete 4-stage pipeline: validates payload -> runs parallel Open-Meteo, Open Charge Map, and FastAPI `/api/v1/evaluate-battery` + baseline `/api/v1/simulate-range` -> persists evaluation, SHAP attributions, and baseline range snapshot in PostgreSQL.

- **Request Body**:
```json
{
  "vehicle_profile_id": "b1a7e290-41b3-4f21-8c1a-77a9b8001001",
  "obd_upload_id": null,
  "vehicle_label": "2021 Tesla Model 3 Long Range AWD",
  "asking_price_usd": 24900,
  "location_label": "Phoenix, AZ",
  "latitude": 33.4484,
  "longitude": -112.0740,
  "nominal_capacity_kwh": 75.0,
  "factory_claimed_range_km": 480.0,
  "base_wh_per_km": 156.3,
  "odometer_km": 68000,
  "age_months": 42,
  "dc_fast_charge_ratio": 0.45,
  "avg_ambient_temp_c": 24.5,
  "avg_depth_of_discharge": 0.75
}
```

- **Response `201 Created`**:
```json
{
  "id": "e41f89c0-91a2-4d30-a11f-55210c8e7a10",
  "vehicle_label": "2021 Tesla Model 3 Long Range AWD",
  "location_label": "Phoenix, AZ",
  "created_at": "2026-12-12T22:26:10Z",
  "diagnosis": {
    "predicted_soh_percent": 88.4,
    "usable_capacity_kwh": 66.3,
    "nominal_capacity_kwh": 75.0,
    "rul_cycles_remaining": 850,
    "eol_threshold_crossed": false,
    "verdict": "Negotiate",
    "recommended_buffer_usd": 1200,
    "verdict_rationale": "Pack retains 88.4% SoH (66.3 kWh usable), above the 80.0% end-of-first-life floor, but 45% lifetime DC fast-charging accelerates fade relative to age."
  },
  "shap_drivers": [
    {
      "factor": "DC Fast Charge Ratio",
      "evaluated_input": "45% of lifetime sessions",
      "impact_pct": 41.2,
      "attributed_soh_loss_pct": -4.78,
      "directional_effect": "Significantly Accelerated"
    },
    {
      "factor": "Cycle Count",
      "evaluated_input": "142 full equivalent cycles",
      "impact_pct": 32.1,
      "attributed_soh_loss_pct": -3.72,
      "directional_effect": "Expected Base Wear"
    },
    {
      "factor": "Ambient Climate",
      "evaluated_input": "Average 24.5°C operating temp",
      "impact_pct": 16.5,
      "attributed_soh_loss_pct": -1.91,
      "directional_effect": "Accelerated"
    }
  ],
  "degradation_curve": [
    { "cycles": 250, "year": 1, "gentle_ac_soh": 98.2, "mixed_soh": 96.8, "heavy_dcfc_soh": 93.4, "evaluated_vehicle_soh": 96.8 },
    { "cycles": 500, "year": 2, "gentle_ac_soh": 96.1, "mixed_soh": 94.0, "heavy_dcfc_soh": 88.2, "evaluated_vehicle_soh": 94.0 },
    { "cycles": 1000, "year": 4, "gentle_ac_soh": 92.5, "mixed_soh": 88.4, "heavy_dcfc_soh": 78.5, "evaluated_vehicle_soh": 88.4 },
    { "cycles": 2000, "year": 8, "gentle_ac_soh": 85.0, "mixed_soh": 76.8, "heavy_dcfc_soh": 63.2, "evaluated_vehicle_soh": 76.8 }
  ],
  "baseline_simulation": {
    "simulated_range_km": 356.0,
    "factory_claimed_range_km": 480.0,
    "range_retention_percent": 74.2,
    "consumption_wh_per_km": 186.2,
    "penalties": {
      "temperature_impact_km": -18.4,
      "hvac_impact_km": -31.6,
      "speed_impact_km": -74.0
    }
  },
  "external_context": {
    "weather": {
      "source": "open_meteo",
      "current_temp_c": 22.8,
      "annual_mean_temp_c": 24.1,
      "annual_days_above_30c": 148
    },
    "charging_grid": {
      "source": "open_charge_map",
      "radius_km": 25,
      "total_stations": 84,
      "dc_fast_chargers_50kw_plus": 29,
      "max_power_kw": 250,
      "readiness_level": "High"
    }
  }
}
```

---

### 2.5 `GET /api/evaluations`
Lists saved vehicle evaluations for the History Ledger.
- **Query Params**:
  - `verdict` (`Buy` | `Negotiate` | `Avoid`, optional)
  - `search` (matches vehicle label or location, optional)
  - `limit` (default `20`, max `100`)
  - `offset` (default `0`)
- **Response `200 OK`**:
```json
{
  "items": [
    {
      "id": "e41f89c0-91a2-4d30-a11f-55210c8e7a10",
      "vehicle_label": "2021 Tesla Model 3 Long Range AWD",
      "location_label": "Phoenix, AZ",
      "odometer_km": 68000,
      "age_months": 42,
      "predicted_soh_percent": 88.4,
      "usable_capacity_kwh": 66.3,
      "rul_cycles_remaining": 850,
      "verdict": "Negotiate",
      "recommended_buffer_usd": 1200,
      "primary_driver": "DC Fast Charge Ratio",
      "created_at": "2026-12-12T22:26:10Z"
    }
  ],
  "total": 1,
  "limit": 20,
  "offset": 0
}
```

---

### 2.6 `GET /api/evaluations/:id` & `DELETE /api/evaluations/:id`
- `GET /api/evaluations/:id`: Returns the full evaluation object (identical schema to `POST /api/evaluations` plus `saved_simulations` array) for report reload or Print/PDF export.
- `DELETE /api/evaluations/:id`: Removes an evaluation and cascades to SHAP drivers and saved simulations; returns `204 No Content`.

---

### 2.7 `GET /api/evaluations/compare`
Side-by-side matrix endpoint for 2 to 3 saved evaluations.
- **Query Params**: `ids=uuid1,uuid2[,uuid3]` (2–3 comma-separated UUIDs).
- **Response `200 OK`**:
```json
{
  "vehicles": [
    {
      "id": "e41f89c0-91a2-4d30-a11f-55210c8e7a10",
      "vehicle_label": "2021 Tesla Model 3 Long Range AWD",
      "predicted_soh_percent": 88.4,
      "usable_capacity_kwh": 66.3,
      "rul_cycles_remaining": 850,
      "verdict": "Negotiate",
      "recommended_buffer_usd": 1200,
      "top_shap_driver": "DC Fast Charge Ratio (41.2%)",
      "scenario_ranges_km": {
        "city_21c": 436.0,
        "highway_110kmh": 356.0,
        "winter_minus_7c": 242.0
      }
    }
  ],
  "best_soh_id": "e41f89c0-91a2-4d30-a11f-55210c8e7a10",
  "lowest_buffer_id": "e41f89c0-91a2-4d30-a11f-55210c8e7a10"
}
```

---

### 2.8 `POST /api/range/simulate`
Proxies live slider adjustments to FastAPI `/api/v1/simulate-range` and optionally persists a named scenario snapshot to `range_simulations`.
- **Request Body**:
```json
{
  "evaluation_id": "e41f89c0-91a2-4d30-a11f-55210c8e7a10",
  "save_snapshot": false,
  "scenario_name": "Sub-Zero Winter Highway",
  "usable_capacity_kwh": 66.3,
  "factory_claimed_range_km": 480.0,
  "base_wh_per_km": 156.3,
  "ambient_temp_c": -7.0,
  "hvac_active": true,
  "highway_percentage": 0.85,
  "payload_kg": 150
}
```
- **Response `200 OK`**: Mirrors FastAPI `/api/v1/simulate-range` response plus optional `simulation_id` if persisted.

---

### 2.9 `GET /api/context/location`
Standalone external lookup endpoint used when the buyer changes city/coordinates before running a full evaluation.
- **Query Params**: `lat` (float), `lon` (float), `radius_km` (int, default `25`).
- **Response `200 OK`**: Returns `{ "weather": {...}, "charging_grid": {...} }`.

---

## 3. Internal Python FastAPI ML Microservice Endpoints

### 3.1 `POST /api/v1/evaluate-battery`
Executes the real-data LightGBM/XGBoost base SoH estimate, bounded stress adjustments, TreeSHAP values for the base model, projected remaining cycles, and Buy/Negotiate/Avoid verdict logic.

- **Request Payload** (Canonical Proposal Contract):
```json
{
  "nominal_capacity_kwh": 75.0,
  "odometer_km": 68000,
  "age_months": 42,
  "dc_fast_charge_ratio": 0.45,
  "avg_ambient_temp_c": 24.5,
  "avg_depth_of_discharge": 0.75
}
```
- **Response Body**:
```json
{
  "predicted_soh_percent": 88.4,
  "usable_capacity_kwh": 66.3,
  "rul_cycles_remaining": 850,
  "verdict": "Negotiate",
  "recommended_buffer_usd": 1200,
  "shap_top_drivers": [
    { "factor": "DC Fast Charge Ratio", "impact_pct": 41.2 },
    { "factor": "Cycle Count", "impact_pct": 32.1 },
    { "factor": "Ambient Climate", "impact_pct": 16.5 }
  ]
}
```
*(Extended internal fields such as `attributed_soh_loss_pct` and `directional_effect` are included alongside the canonical keys for gateway persistence).*

### 3.2 `POST /api/v1/simulate-range`
Executes the physics-informed range consumption adjustment engine.

- **Request Payload** (Canonical Proposal Contract):
```json
{
  "usable_capacity_kwh": 66.3,
  "ambient_temp_c": 2.0,
  "hvac_active": true,
  "highway_percentage": 0.65,
  "payload_kg": 150
}
```
*(Optional fields `factory_claimed_range_km` defaulting to `480.0` and `base_wh_per_km` defaulting to `156.3` are accepted to support arbitrary vehicle packs).*

- **Response Body**:
```json
{
  "simulated_range_km": 286.4,
  "factory_claimed_range_km": 480.0,
  "range_retention_percent": 59.7,
  "consumption_wh_per_km": 231.5,
  "penalties": {
    "temperature_impact_km": -54.2,
    "hvac_impact_km": -38.1,
    "speed_impact_km": -32.3
  }
}
```

---

## 4. External Third-Party API Contracts

### 4.1 Open-Meteo Weather API (Keyless)
- **Live & Forecast Query**:
  `GET https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m`
- **12-Month Historical Climate Distribution Query**:
  `GET https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={12_mo_ago}&end_date={yesterday}&daily=temperature_2m_mean,temperature_2m_max`

### 4.2 Open Charge Map API (Server-Side API Key)
- **Nearby Charging POI Query**:
  `GET https://api.openchargemap.io/v3/poi/?output=json&latitude={lat}&longitude={lon}&distance={radius_km}&distanceunit=KM&maxresults=100&compact=true&verbose=false`
- **Auth Header**: `X-API-Key: <process.env.OPEN_CHARGE_MAP_API_KEY>`
