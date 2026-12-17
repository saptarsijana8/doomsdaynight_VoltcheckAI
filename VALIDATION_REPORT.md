# VoltCheck AI — Validation Report

**Date:** 2026-12-17  
**Model version:** `voltcheck-real-tree-stress-v2.0.0`  
**Reproduce:** `cd ml-service && pip install -r requirements.txt && python train_benchmark.py --data-dir ./data --strict-real-data`

---

## 1. Purpose and Honest Framing

VoltCheck AI estimates battery State of Health (SoH) and real-world range for used EVs. It is a **screening estimate**, not a capacity measurement. This report separates what is validated on real data from what is a transparent engineering adjustment.

The original proposal asked for **RMSE < 1.5% SoH and R² > 0.94**. That target is **not met** on either real dataset. It is kept visible in the app and reports as `NOT MET`. A realistic **field tolerance gate** was declared before looking at results:

- RMSE ≤ 3.5 percentage points (pp) SoH
- MAE ≤ 3.0 pp SoH
- R² ≥ 0.25
- At least 10% skill over a naive mean predictor

The field gate is not a claim of lab-grade accuracy. It reflects the spread of real used-EV certificates and the ±3 pp tolerance of independent battery tests.

---

## 2. Real Used-EV Pack Track (Serving Model)

### 2.1 Data
- **Source:** Used EV Battery Health, Q4 2026 dataset, CC BY 4.0 (`DATA_SOURCES.md`).
- **Rows:** 3,022 single-car certificates across 95 vehicle models.
- **Target:** certified or measured SoH % for each car.
- **Features:** `mileage_km`, `sqrt_mileage_ksqrt`, and `model_offset` (median residual per vehicle model, learned only from the training fold; minimum 5 cars, clipped to ±4 pp).
- **Split:** shuffled 5-fold cross-validation. Each row is a different car, so rows are independent. The vehicle-model offset is recomputed inside each training fold.

### 2.2 Results (5-fold by car)

| Model | RMSE (pp SoH) | MAE (pp SoH) | R² | Naive RMSE | Skill vs naive | Field gate |
| :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| LightGBM (served) | 2.777 | 1.832 | 0.4375 | 3.704 | 25.0% | PASS |
| XGBoost | 2.783 | 1.843 | 0.4350 | 3.704 | 24.9% | PASS |
| SVR_RBF | 2.793 | 1.779 | 0.4310 | 3.704 | 24.6% | PASS |
| RandomForest | 2.810 | 1.857 | 0.4241 | 3.704 | 24.1% | PASS |

LightGBM is selected as the serving model (lowest RMSE among the explainable tree models; TreeSHAP is supported).

### 2.3 Stricter Check: Unseen Vehicle Model

Grouped 5-fold by vehicle model (all cars of a model are held out together; model offset is unavailable and set to 0):

| Model | RMSE (pp) | MAE (pp) | R² | Skill vs naive |
| :--- | ---: | ---: | ---: | ---: |
| LightGBM | 3.382 | 2.405 | 0.166 | 9.1% |

This is the number to use for a car model that was not in training. It is worse than the main table and is shown in the app.

### 2.4 Why R² Is 0.44 and Not 0.94

The certificate target has a narrow spread: mean 95.05% SoH, standard deviation 3.70 pp, and most cars are 90–100%. Mileage explains part of the difference, but individual pack history and test method add noise. RMSE 2.78 pp and MAE 1.83 pp are the useful error numbers. An R² of 0.94 is not realistic for mileage-only prediction on this population.

---

## 3. Stress Adjustments (Not Validated on This Dataset)

These terms are applied on top of the real-data base estimate and clipped to `[-6.0, +0.8]` pp:

| Factor | Rule | Why it is not validated here |
| :--- | :--- | :--- |
| DC fast-charge share | `4.0 × max(0, share − 0.25)^1.25 × chemistry multiplier` | Certificate file does not publish per-car DC share |
| Ambient heat | `min(3.2, (0.11×heat + 0.015×heat²) × multiplier)` above 22°C | Certificate file does not publish per-car climate history |
| Cold | `min(0.5, 0.01 × degrees below 5°C)` | No per-car climate data |
| Depth of discharge | `2.5 × max(0, DoD − 0.60)` | Not published per car |
| Calendar age deviation | `+0.022 pp` per month above `odometer / 1250` months, capped at 2.5 pp; small credit for younger-than-expected packs | Calendar age present on only 98 of 3,033 single records |
| Chemistry | LFP reduces DC/thermal multipliers; NCA slightly increases them | Chemistry not published per car |

The app and printable report state this distinction. The driver table shows which share comes from the real-data base and which comes from a stress term.

---

## 4. NASA Lab-Cell Check (Supporting Only)

- **Data:** NASA PCoE clean SoH CSV, 34 cells; cohort of 22 cells (1,743 rows) with the standard ~2 Ah protocol.
- **Features:** cycle count and ambient temperature.
- **Validation:** leave-one-cell-out (every cell scored by a model that never saw it).

| Model | RMSE (pp SoH) | MAE (pp SoH) | R² | Skill vs naive |
| :--- | ---: | ---: | ---: | ---: |
| SVR_RBF | 7.040 | 5.005 | 0.4654 | 28.9% |
| RandomForest | 7.186 | 5.013 | 0.4430 | 27.4% |
| XGBoost | 7.236 | 4.948 | 0.4351 | 26.9% |
| LightGBM | 7.240 | 4.970 | 0.4345 | 26.9% |

EIS ablation (SVR_RBF): unseen-cell RMSE 7.040 without EIS vs **10.902 with EIS**. Per-cell EIS resistances act like a cell fingerprint, so they are excluded. This track is not mixed into the serving model.

---

## 5. Range Model

The range model is a deterministic physics formula, not a learned model:

```text
Range = usable_kWh × 1000 / (base_Wh_per_km × phi_temp × phi_hvac × phi_speed × phi_payload)
```

It is checked by unit tests for direction (winter < city, higher consumption in winter). It is not fitted or validated against a real-world range dataset. The app labels it a physics model.

---

## 6. Application Checks Performed

- `npm run lint` — passed.
- `npm run build` — passed (Vite bundle built; one chunk-size warning).
- `npm run test` — 3 OBD parser tests passed.
- `pytest -q` in `ml-service` — 6 tests passed (model load, endpoint output, monotonicity, validation rejection, range direction, benchmark-report honesty).
- Live check with FastAPI on port 8000 and the web gateway on port 3000, with PostgreSQL offline:
  - `/health` reported `model_loaded: true`, `model_name: LightGBM`, model version `v2.0.0`.
  - `/api/presets` returned the static fallback presets.
  - `/api/evaluate-preview` returned 91.6% SoH, 68.7 kWh usable, Buy verdict for the Tesla default payload; the default loaded Nissan LEAF heavy-use preset returned 85.0%, Negotiate, $2,100 buffer.
  - The dashboard and benchmark modal rendered in the browser. Screenshots: `docs/screenshots/dashboard.png`, `docs/screenshots/benchmark-modal.png`.

Not checked: Google sign-in, saved history, compare and delete with a live PostgreSQL database; these need a configured PostgreSQL instance and authorized Firebase domain.

---

## 7. Limits and Next Steps

- Lack of per-car age, DC share, climate and DoD labels is the main gap. A dataset with those fields would allow the stress adjustments to be validated and potentially learned.
- Test method varies across certificates and is not a model feature.
- No separate trained RUL model; projected remaining cycles use a transparent heuristic.
- The range model needs real-world trip data for calibration.
- A verified purchase decision should use a live BMS/OBD reading or a physical battery test.
