# VoltCheck AI — Python FastAPI ML Service

## What Is Served

`app.py` loads `artifacts/voltcheck_soh.joblib`. That bundle has two parts:

1. **Real-data base model** — LightGBM (or XGBoost, whichever tree model wins) trained on 3,022 real single-car battery certificates in `data/used_ev_health_q4_2026_single_car.csv`. Features: mileage, sqrt(mileage), and a vehicle-model offset learned from the training fold.
2. **Transparent stress adjustments** — bounded terms for DC fast-charge share, ambient heat/cold, depth of discharge, calendar age above the expected age for the mileage, and chemistry. These terms are visible in code and in the response; they are not claimed as validated on the certificate dataset.

The service also computes TreeSHAP values for the base tree model and returns them in `tree_shap_terms`. The driver percentages in `shap_top_drivers` combine the base-model loss with the stress terms.

> **Honesty note:** This is an estimate, not a capacity measurement. The original stretch target (RMSE < 1.5, R² > 0.94) is not met. The real pack model meets the declared field tolerance gate (RMSE ≤ 3.5 pp, MAE ≤ 3.0 pp, R² ≥ 0.25, skill vs naive ≥ 10%).

## Train and Benchmark

```bash
cd ml-service
pip install -r requirements.txt
python train_benchmark.py --data-dir ./data --strict-real-data
```

Outputs in `artifacts/`:

- `voltcheck_soh.joblib` — real-data serving bundle (model, TreeSHAP explainer, model offsets, metrics)
- `nasa_lab_soh.joblib` — NASA lab-cell support bundle for the cycle/temperature check
- `benchmark_report.json` — full machine-readable report
- `BENCHMARK_RESULTS.md` — human-readable tables

### Current Results (reproduced from this zip)

**Real used-EV pack certificates (3,022 cars, 95 models), shuffled 5-fold by car:**

| Model | RMSE (pp) | MAE (pp) | R² | Skill vs naive | Field gate |
| :--- | ---: | ---: | ---: | ---: | :---: |
| LightGBM (served) | 2.777 | 1.832 | 0.4375 | 25.0% | PASS |
| XGBoost | 2.783 | 1.843 | 0.4350 | 24.9% | PASS |
| SVR_RBF | 2.793 | 1.779 | 0.4310 | 24.6% | PASS |
| RandomForest | 2.810 | 1.857 | 0.4241 | 24.1% | PASS |

**Unseen vehicle model (leave-model-out):** RMSE 3.382, MAE 2.405, R² 0.166, skill 9.1%. The model offset is set to 0 for an unseen model.

**NASA lab cells (22 of 34 cells, 1,743 rows), leave-one-cell-out:** best RMSE 7.040 (SVR_RBF), XGBoost 7.236, R² 0.435. Adding EIS resistances makes unseen-cell RMSE worse (10.902), so they are excluded from the headline model.

## Run the Service

```bash
uvicorn app:app --host 0.0.0.0 --port 8000
```

Endpoints:

- `GET /health` — model loaded flag, model name and version
- `POST /api/v1/evaluate-battery` — SoH estimate, verdict, buffer, drivers, TreeSHAP terms
- `POST /api/v1/simulate-range` — physics-based range and penalties

Request example:

```json
{
  "nominal_capacity_kwh": 75.0,
  "odometer_km": 68000,
  "age_months": 42,
  "dc_fast_charge_ratio": 0.45,
  "avg_ambient_temp_c": 24.5,
  "avg_depth_of_discharge": 0.75,
  "battery_chemistry": "NCA",
  "vehicle_model": "2021 Tesla Model 3 Long Range AWD"
}
```

## Tests

```bash
pip install -r requirements-dev.txt
pytest -q
```

## Data

See [`../DATA_SOURCES.md`](../DATA_SOURCES.md) for dataset sources, licences and attribution. Only real included data is used for training; there is no synthetic training set.
