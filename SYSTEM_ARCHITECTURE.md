# VoltCheck AI — System Architecture Specification

**Version:** 2.0.0  
**Stack:** React 19 + TypeScript + Vite + Tailwind CSS · Node.js + Express + TypeScript · Python FastAPI + LightGBM/XGBoost + TreeSHAP · PostgreSQL 16

---

## 1. Overview

VoltCheck AI has three layers:

```text
+------------------------------------------------------------------------------+
| PRESENTATION: React + TypeScript + Vite + Tailwind + Recharts                |
|  Presets · Manual form · OBD upload · SoH gauge · Verdict · Attribution      |
|  Range simulator · History · Compare · Print report · Benchmark modal        |
+--------------------------------------+---------------------------------------+
                                       | JSON / REST
                                       v
+------------------------------------------------------------------------------+
| GATEWAY: Node.js + Express + TypeScript                                      |
|  Zod validation · rate limit · static preset fallback · external context     |
|  ML bridge · verdict/rationale merge · PostgreSQL persistence                |
+-----------+--------------------------+----------------------------+----------+
            |                          |                            |
            v                          v                            v
+-----------------------+  +-----------------------+  +------------------------+
| Open-Meteo (keyless)  |  | PostgreSQL 16         |  | FastAPI ML Service     |
| Open Charge Map (key) |  | presets, evaluations, |  | LightGBM/XGBoost model |
| fallback if offline   |  | drivers, simulations, |  | TreeSHAP + stress      |
|                       |  | OBD uploads           |  | physics range engine   |
+-----------------------+  +-----------------------+  +------------------------+
```

---

## 2. Data Flow

1. The browser sends telemetry to `POST /api/evaluate-preview` (no sign-in) or `POST /api/evaluations` (saved, requires auth).
2. The gateway validates the payload with Zod and fetches weather and charger context in parallel. Failures fall back to user input or unavailable labels.
3. The gateway calls FastAPI `POST /api/v1/evaluate-battery` with the telemetry, chemistry and `vehicle_model` label.
4. FastAPI matches the vehicle label to a real-data model offset, predicts base SoH with the tree model, applies bounded stress terms, computes TreeSHAP terms for the base model and returns drivers, verdict input and projected cycles.
5. The gateway merges the ML result with its degradation-curve and rationale logic, calls `POST /api/v1/simulate-range`, and returns the report. Saved evaluations also write to PostgreSQL in a transaction.
6. If `ML_SERVICE_URL` is unset or the call fails, the gateway uses the formula fallback in `src/server/mlEngine.ts` and labels it `voltcheck-formula-fallback-v2.0.0`.

---

## 3. ML Service

### 3.1 Serving Model (`ml-service/artifacts/voltcheck_soh.joblib`)
- **Model:** LightGBM regressor (current winner by cross-validated RMSE among explainable tree models; XGBoost is the runner-up).
- **Training data:** 3,022 real single-car battery certificates (Used EV Battery Health Q4 2026, CC BY 4.0).
- **Features:** `mileage_km`, `sqrt_mileage_ksqrt`, `model_offset` (median residual per vehicle model, learned from the training fold only).
- **Artifact contents:** model, `shap.TreeExplainer`, feature list, model offsets, model name, model version, metrics.

### 3.2 Stress Adjustment (in `ml-service/app.py`)
Applied on top of the real-data base SoH, clipped to `[-6.0, +0.8]` pp:
- DC fast-charge share above 25%
- Ambient heat above 22°C and cold below 5°C
- Depth of discharge above 60%
- Calendar age above the expected age for the mileage (`odometer / 1250` months)
- Chemistry multiplier for LFP and NCA

These terms are bounded, visible in code and returned in `shap_top_drivers`. They are **not** validated on the certificate dataset because it does not publish those fields per car.

### 3.3 NASA Lab Check (`nasa_lab_soh.joblib`)
Separate leave-one-cell-out benchmark on 22 comparable NASA cells (1,743 rows) using cycle count and ambient temperature. It is a supporting cycle/temperature check and is not mixed into the serving model.

### 3.4 Physics Range Engine
Deterministic formula:

```text
Range = usable_kWh * 1000
        / (base_Wh_per_km * phi_temp * phi_hvac * phi_speed * phi_payload)
```

`phi_temp` covers cold impedance and hot thermal management; `phi_hvac` covers cabin heating/cooling; `phi_speed` scales with highway share; `phi_payload` adds 1.2% consumption per 100 kg above 75 kg. This is a transparent engineering model, not a learned model.

---

## 4. Persistence and External Services

- **PostgreSQL 16** stores presets, evaluations, driver rows, simulations, OBD upload metadata and external context snapshots.
- **Static preset fallback** in `server.ts` lets the UI and preview run when PostgreSQL is offline. Saved history, comparison, delete and sign-in still require PostgreSQL.
- **Open-Meteo** is keyless. If it fails, the app uses the user-supplied temperature with a fallback label.
- **Open Charge Map** is optional. Without `OPEN_CHARGE_MAP_API_KEY`, the charger panel reports unavailable and does not block diagnosis.

---

## 5. Security and Reliability

- Zod validation in Express and Pydantic validation in FastAPI.
- Rate limit on `/api` routes (90 requests/minute per IP).
- OBD uploads: 5 MB limit, `.csv`/`.json` only, formula-prefix sanitisation, RFC-4180 CSV parsing, no `eval`.
- Parameterized SQL through `pg` and Drizzle.
- Secrets stay server-side in environment variables.
- External calls and ML calls use timeouts and graceful fallback.
- Firebase client config comes from `VITE_FIREBASE_*` environment variables (public web config only, not server secrets). If they are unset, sign-in is disabled and the rest of the app still loads.

---

## 6. Validation and Test Surfaces

- `ml-service/tests/test_app.py` — endpoints, model load, monotonicity, range behavior, benchmark honesty.
- `tests/obdParser.test.ts` — CSV/JSON parser and anomaly filtering.
- `npm run lint`, `npm run build`, `pytest -q`.
- In-app **Model Benchmark** reads `ml-service/artifacts/benchmark_report.json` and dataset audit.
