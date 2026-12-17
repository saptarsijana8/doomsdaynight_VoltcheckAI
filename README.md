# VoltCheck AI — Used EV Battery Health & Real-World Range Estimator

VoltCheck AI estimates battery State of Health (SoH) and real-world range for pre-owned EVs. It combines a real-data tree model trained on 3,022 used-EV battery certificates, transparent stress adjustments, OBD-II log parsing, live weather and charger context, and an interactive range simulator.

> **Estimate notice:** VoltCheck AI estimates SoH from mileage, vehicle model, charging and climate inputs. It does not measure pack capacity. On real certificates the typical error is about ±2.8% SoH (±3.4% for a vehicle model not seen in training). Always use a live OBD/BMS reading or a physical battery test for a verified value.

---

## Validation at a Glance

**Real used-EV pack track (serving model): 3,022 single-car certificates across 95 models, CC BY 4.0.**

| Model | RMSE (pp SoH) | MAE (pp SoH) | R² | Skill vs naive | Field gate |
| :--- | ---: | ---: | ---: | ---: | :---: |
| LightGBM (served) | 2.777 | 1.832 | 0.4375 | 25.0% | PASS |
| XGBoost | 2.783 | 1.843 | 0.4350 | 24.9% | PASS |
| SVR_RBF | 2.793 | 1.779 | 0.4310 | 24.6% | PASS |
| RandomForest | 2.810 | 1.857 | 0.4241 | 24.1% | PASS |

- **Field tolerance gate:** RMSE ≤ 3.5 pp, MAE ≤ 3.0 pp, R² ≥ 0.25, skill vs naive ≥ 10%.
- **Unseen vehicle model check (leave-model-out):** RMSE 3.382, MAE 2.405, R² 0.166, skill 9.1%.
- **Original stretch target (RMSE < 1.5, R² > 0.94): NOT met.** It is kept in the report on purpose.
- **NASA lab-cell check (22 of 34 cells, leave-one-cell-out):** best RMSE 7.040 (SVR), XGBoost 7.236. This is a separate cycle/temperature check, not mixed into the served model.

Full tables and methods: [`VALIDATION_REPORT.md`](VALIDATION_REPORT.md), [`ml-service/artifacts/BENCHMARK_RESULTS.md`](ml-service/artifacts/BENCHMARK_RESULTS.md), and in-app **Model Benchmark**.

---

## Key Capabilities

- **Estimated Battery Health & Buyer Verdict**: Estimated SoH, usable kWh, projected remaining cycles to 70% SoH, `Buy / Negotiate / Avoid` verdict, and recommended reserve buffer.
- **OBD-II Telemetry Parser**: Parse Scan My Tesla / LeafSpy / generic `.csv` or `.json` logs, inspect cycles, average temperature and dropped sensor spikes, then apply values to the form.
- **Preset & Custom EV Profiles**: 5 preset models or custom pack size, range and chemistry (`NMC`, `NCA`, `LFP`).
- **Explainable Degradation Attribution**: Base SoH from the real-data tree model; stress factors from bounded, visible adjustment terms. TreeSHAP values for the base model are returned by the ML service.
- **Physics-ML Range Simulator**: Cold, heat, HVAC, highway share and payload scenarios, plus local charger context.
- **Saved History, Side-by-Side Compare & Printable Report**: Requires Google sign-in and PostgreSQL. Preview, diagnosis, range simulator, benchmark modal and print view work without sign-in. Presets fall back to static data if PostgreSQL is offline.
- **Model Benchmark Modal**: Shows the real benchmark, field gate, unseen-model check, stretch target status, serving-model validation scope and the NASA check.

---

## Quick Start Option 1: Docker Compose (Recommended)

Runs PostgreSQL 16, the Python FastAPI ML service, and the Node/Vite web app.

1. Unzip the project and open a terminal inside it.
2. Create `.env` from the template and set a database password:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set `SQL_PASSWORD` (and `SQL_ADMIN_PASSWORD` to the same value).
3. Start the stack:
   ```bash
   docker compose up --build
   ```
4. Open [http://localhost:3000](http://localhost:3000).

Model artifacts are already included in `ml-service/artifacts/`, so the FastAPI model path works on first boot. To retrain:

```bash
cd ml-service
pip install -r requirements.txt
python train_benchmark.py --data-dir ./data --strict-real-data
```

---

## Quick Start Option 2: Local Node.js + PostgreSQL

Prerequisites: Node.js 22+, PostgreSQL 15+.

```bash
npm install
cp .env.example .env   # set SQL_* values
npm run db:push
npm run db:seed
npm run dev
```

Without PostgreSQL, the server still starts; presets and `/api/evaluate-preview` use static fallback presets. Saving history, comparison and Google sign-in need PostgreSQL.

### Run the ML Service Locally

```bash
cd ml-service
pip install -r requirements.txt
uvicorn app:app --host 127.0.0.1 --port 8000
```

Set `ML_SERVICE_URL=http://127.0.0.1:8000` in `.env` before `npm run dev`. If `ML_SERVICE_URL` is empty or the service is down, the gateway uses a clearly labelled formula fallback (`voltcheck-formula-fallback-v2.0.0`).

### Demo Without PostgreSQL or Docker

```bash
# terminal 1
cd ml-service && uvicorn app:app --port 8000
# terminal 2 (repo root)
ML_SERVICE_URL=http://127.0.0.1:8000 npm run dev
```

Open [http://localhost:3000](http://localhost:3000). See [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) for a 2–3 minute walkthrough.

---

## Tests and Build Checks

```bash
npm run lint
npm run test
npm run build

cd ml-service
pip install -r requirements-dev.txt
pytest -q
```

The Python tests cover the ML endpoints, model loading, monotonicity, range behavior and benchmark-report honesty. The Node tests cover the OBD parser.

---

## Available NPM Scripts

| Script | Description |
| :--- | :--- |
| `npm run dev` | Starts Express API + Vite SPA dev server on port 3000 |
| `npm run build` | Builds production frontend bundle into `dist/` |
| `npm start` | Runs `server.ts` (serves `dist/` when `NODE_ENV=production`) |
| `npm run lint` | `tsc --noEmit` TypeScript check |
| `npm run test` | OBD parser tests with Node's test runner |
| `npm run db:push` | Pushes Drizzle schema to PostgreSQL |
| `npm run db:seed` | Idempotently seeds the 5 EV reference profiles |

## Screenshots

- Dashboard: [`docs/screenshots/dashboard.png`](docs/screenshots/dashboard.png)
- Model benchmark modal: [`docs/screenshots/benchmark-modal.png`](docs/screenshots/benchmark-modal.png)

## Documentation Map

- [`VoltCheck_AI_Proposal_Revised.pdf`](VoltCheck_AI_Proposal_Revised.pdf) — revised 8-page proposal with real numbers and screenshots
- [`VALIDATION_REPORT.md`](VALIDATION_REPORT.md) — real benchmark numbers, method, limits
- [`VALIDATION_REPORT.md`](VALIDATION_REPORT.md) — real benchmark numbers, method, limits
- [`DATA_SOURCES.md`](DATA_SOURCES.md) — dataset sources, licences, attribution
- [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) — 2–3 minute judge demo and talking points
- [`ml-service/README.md`](ml-service/README.md) — model training and serving details
- [`prd.md`](prd.md) — product requirements
- [`SYSTEM_ARCHITECTURE.md`](SYSTEM_ARCHITECTURE.md) — architecture
- [`API_SPECIFICATION.md`](API_SPECIFICATION.md), [`DATABASE_SCHEMA.md`](DATABASE_SCHEMA.md), [`FEATURE_WORKFLOWS.md`](FEATURE_WORKFLOWS.md), [`UI_UX_GUIDELINES.md`](UI_UX_GUIDELINES.md)
