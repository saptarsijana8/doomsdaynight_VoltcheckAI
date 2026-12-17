# VoltCheck AI — Product Requirements Document (PRD)

**Project:** VoltCheck AI: Used EV Battery Health & Real-World Range Estimator  
**Track:** Hackathon — Doomsnight 2026 (Tier 2: Intermediate)  
**Version:** 2.0.0 (validation-aligned)  
**Status:** Working prototype with real-data validation and stated limits

---

## 1. Executive Summary & Problem Statement

### 1.1 Overview
VoltCheck AI helps used-EV buyers estimate battery State of Health (SoH) and real-world range before purchase. It combines a real-data tree model trained on 3,022 used-EV battery certificates, bounded stress adjustments for charging and climate, OBD-II log parsing, live weather and charger context, a range simulator and an inspection report.

### 1.2 Transparency Deficit in the Secondary EV Market
- Dashboard range figures are often based on ideal factory conditions.
- Buyers cannot easily see how mileage, age, fast charging and climate may affect a pack.
- Battery replacement costs are high, so a misleading health claim is a financial risk.
- Most sellers do not provide a recent independent battery certificate.

### 1.3 Value Proposition
1. **Estimated Battery Health:** Estimate SoH %, usable kWh, projected remaining cycles to 70% SoH, and a `Buy / Negotiate / Avoid` verdict with a reserve buffer.
2. **Real-World Range Simulation:** Model temperature, HVAC, highway share and payload effects on range.
3. **Explainable Drivers:** Show the mileage/model baseline and each stress adjustment.
4. **Practical Buyer Workflow:** Presets, OBD upload, saved history, comparison and a printable report.

**Positioning rule:** VoltCheck AI is a **risk-screening estimate**, not a capacity measurement or a substitute for a physical battery test. All UI and docs state this.

---

## 2. Target Users

| Persona | Goal | Main workflow |
| :--- | :--- | :--- |
| Private used-EV buyer | Screen a car before travelling to see it; estimate winter range and negotiation room. | Choose preset or enter mileage/age/charging/climate; run estimate; try range scenarios; print report. |
| Dealership appraiser / fleet inspector | Standardise a first-pass battery check across several cars. | Upload OBD log or enter data; save evaluations; compare 2–3 cars side by side. |
| Hackathon judge | Check real data, model quality, explainability and a live demo in 2–3 minutes. | Open the app, run the default preset, open Model Benchmark, change range sliders, export report. |

---

## 3. Core Functional Requirements

### FR-1: Telemetry Input and Presets
- 5 preset EV profiles with factory capacity, range, consumption, chemistry, replacement cost and wear archetypes.
- Manual entry of `nominal_capacity_kwh`, `factory_claimed_range_km`, `base_wh_per_km`, `odometer_km`, `age_months`, `dc_fast_charge_ratio`, `avg_ambient_temp_c`, `avg_depth_of_discharge`, location and optional chemistry.
- Static preset fallback when PostgreSQL is offline so the demo still runs.

### FR-2: OBD-II CSV / JSON Upload
- Accept `.csv` and `.json` exports up to 5 MB.
- Extract odometer, energy throughput, DC/AC energy, temperature, SoC, pack size, DC share, depth of discharge and equivalent cycles.
- Drop rows with impossible temperature, SoC or odometer values and report the count.
- Let the user review parsed values before running the estimate.

### FR-3: SoH Estimation Engine
- **Definition:** SoH % = current usable capacity / nominal factory capacity × 100.
- **Serving model:** LightGBM (best explainable tree model by cross-validated RMSE) trained on 3,022 real used-EV certificates. Features: mileage, sqrt(mileage), training-fold vehicle-model offset.
- **Stress adjustment:** bounded terms for DC fast-charge share, ambient heat/cold, depth of discharge, calendar age above expected age for mileage, and chemistry.
- **Output:** estimated SoH %, usable kWh, projected remaining cycles to 70% SoH, verdict, buffer, driver shares and TreeSHAP terms for the base model.
- **Validation status:** meets the declared field tolerance gate (RMSE ≤ 3.5 pp, MAE ≤ 3.0 pp, R² ≥ 0.25, skill ≥ 10%). The original stretch target (RMSE < 1.5, R² > 0.94) is **not met** and is shown as not met in the app and reports.

### FR-4: Explainability
- Base-model TreeSHAP values are computed for every estimate and returned by the ML service.
- UI driver percentages combine base-model loss (mileage + model) with the stress terms.
- UI and report label the difference between the validated base model and the unvalidated stress adjustments.

### FR-5: Physics Range Simulator
- Range = usable kWh × 1000 / (base Wh/km × temperature factor × HVAC factor × speed factor × payload factor).
- Presets and sliders: ambient temperature, HVAC on/off, highway share, payload.
- Return range, retention vs factory claim, consumption and decomposed penalties.
- The range model is deterministic and transparent. It is not learned from the certificate dataset and is labelled as a physics model.

### FR-6: Live Context
- Open-Meteo for current and historical local temperature, with manual fallback.
- Open Charge Map for local charger counts when `OPEN_CHARGE_MAP_API_KEY` is set, with graceful fallback.

### FR-7: Verdict and Buffer
- `Avoid` if estimated SoH < 80% or projected remaining cycles < 300.
- `Negotiate` if estimated SoH < 88%, DC share ≥ 55%, or average ambient ≥ 30°C.
- `Buy` otherwise.
- The reserve buffer is a rule-based heuristic shown to the user; it is not a market valuation.

### FR-8: History and Comparison
- Save estimates to PostgreSQL when signed in with Google/Firebase.
- Search, filter by verdict, delete, open, print and compare 2–3 saved vehicles.

### FR-9: Printable Inspection Report
- Print / Save-as-PDF layout with estimate notice, verdict, driver table, range scenarios and methodology note.

---

## 4. Non-Functional Requirements

| Category | Target | Status |
| :--- | :--- | :--- |
| Model honesty | Show real metrics and limits | Implemented in app, PDF and docs |
| ML inference latency | < 200 ms p95 for one sample | Met in local tests |
| External API resilience | Diagnosis completes if weather/charger API fails | Implemented with fallbacks |
| Demo without database | Preview diagnosis, range and benchmark work | Implemented with static presets |
| Security | Zod/Pydantic validation, rate limit, parameterized SQL, no secrets in client | Implemented |
| Reproducibility | Pinned deps, training script, included artifacts, tests | Implemented |

---

## 5. Datasets and Validation

### 5.1 Included Data
1. **Used EV Battery Health Q4 2026 single-car certificates** — 3,022 cars, 95 models, CC BY 4.0. Used for the serving base model.
2. **NASA PCoE lithium-ion aging dataset** — 34 lab cells, 22 comparable cells used for a separate leave-one-cell-out cycle/temperature check.

Not included and not used: CALCE data, a real fleet telemetry export with per-car DC/climate/age, or any synthetic pack data.

### 5.2 Current Results
- **Pack 5-fold by car:** LightGBM RMSE 2.777, MAE 1.832, R² 0.4375, skill 25.0% (served). All four models pass the field gate.
- **Unseen vehicle model:** RMSE 3.382, MAE 2.405, R² 0.166, skill 9.1%.
- **NASA leave-one-cell-out:** best RMSE 7.040, XGBoost 7.236; stretch target not met.
- Full method and limits: `VALIDATION_REPORT.md`.

### 5.3 Known Limits
- Age, DC share, ambient temperature and depth of discharge are not present per car in the certificate dataset. Their adjustments are bounded and transparent, not validated.
- Most certificates are 90–100% SoH, so the model has a narrow target range.
- Test methods differ (independent test, BMS certificate, owner report, capacity test).
- An unseen vehicle model has higher error and no model-specific offset.
- A verified purchase decision should use a live BMS/OBD reading or a physical battery test.

---

## 6. Out of Scope for This Version

- A trained separate RUL model (projected cycles use a transparent heuristic).
- Chemistry-specific sub-models trained on per-car chemistry data.
- Automated OEM telematics or Bluetooth OBD pairing.
- Real-money valuation, loans, insurance or legal certification.
- Batch fleet uploads.

---

## 7. Demo and Verification

- 2–3 minute demo: `DEMO_SCRIPT.md`.
- Commands: `npm run lint`, `npm run test`, `npm run build`, and `pytest -q` in `ml-service`.
