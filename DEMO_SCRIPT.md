# VoltCheck AI — 2–3 Minute Judge Demo Script

**Before the demo:** start FastAPI on port 8000 and the web app on port 3000.

```bash
# terminal 1
cd ml-service && uvicorn app:app --host 127.0.0.1 --port 8000
# terminal 2 (repo root)
ML_SERVICE_URL=http://127.0.0.1:8000 npm run dev
```

Open http://localhost:3000. The app auto-runs the first preset, so the cockpit is populated on load. PostgreSQL is optional for the preview; sign-in, history and compare need PostgreSQL.

---

## Script

### 0:00–0:25 — Problem
> "Used-EV buyers cannot easily tell how much battery health is left. Dashboard range is optimistic, and a replacement pack is expensive. VoltCheck gives a fast, honest first estimate and a real-world range check."

### 0:25–1:05 — Read the default vehicle
1. The app auto-loads the **2020 Nissan LEAF SL Plus** with the heavy-CHAdeMO, warm-climate archetype (105,000 km, 62 months, 64% DC fast charging, 30.5°C, 82% depth of discharge).
2. Point to the result: **85.0% estimated SoH**, **52.7 kWh usable**, **327 projected cycles to 70%**, **Negotiate** verdict with a **$2,100** reserve, and the drivers: mileage/model aging (74%), ambient heat (14%), DC fast charging (8%).
3. Read the amber **Estimate notice**: it is an estimate, not a capacity measurement; typical error is about ±2.8% SoH.

### 1:05–1:35 — Healthy comparison
1. Choose **2021 Tesla Model 3 (75 kWh)** from the Quick Preset dropdown and click **Run Evaluation**.
2. Point to the result: about **91.6% estimated SoH**, **68.7 kWh usable**, **412 projected cycles to 70%**, **Buy** verdict, and the driver breakdown.
3. Say: "The base comes from real certificates. Age, DC share, heat and depth of discharge are bounded stress adjustments. We show both parts clearly."

### 1:35–2:00 — Range simulator
1. In the Range Simulator, click **City Commute 21°C**, then **Sub-Zero Winter -7°C**.
2. Point to the drop in range and the temperature / HVAC / speed penalties.
3. Say: "This part is a transparent physics model, not a learned black box."

### 2:00–2:30 — Real validation
1. Click **Model Benchmark** in the top bar.
2. Show the real pack table: **3,022 cars, 95 models**, served LightGBM **RMSE 2.78 pp, MAE 1.83 pp, R² 0.44, 25% better than a naive mean**.
3. Point out the **unseen-model check** (RMSE 3.38) and the **original stretch target marked NOT MET**.
4. Say: "The proposal originally asked for RMSE under 1.5 and R² above 0.94. We did not hit that. We kept the target visible, added a realistic field gate declared up front, and report the stricter unseen-model number too."

### 2:30–2:50 — OBD and report
1. Click **Load 1-Click Sample OBD-II Log** (if present) or drop a CSV; show parsed cycles/temperature and dropped spikes; apply to form.
2. Click **Export Report** to show the printable inspection sheet with the estimate notice, driver table and range scenarios.

### Closing line
> "VoltCheck is a working full-stack prototype with a real-data model, honest limits, a range simulator and a buyer report. Next step: collect per-car age, DC share and climate labels so the stress adjustments can be validated too."

---

## Likely Judge Questions

**Q: Is the model trained on real data?**  
Yes. The serving base model is trained on 3,022 real used-EV battery certificates. NASA lab cells are a separate check.

**Q: Why is R² 0.44 and not 0.94?**  
Most used cars in the certificate data are 90–100% SoH, so the spread is narrow. The original target was too optimistic for mileage-only prediction. RMSE 2.78 pp and MAE 1.83 pp are the useful numbers. The unseen-model RMSE is 3.38 pp.

**Q: Are the stress adjustments validated?**  
No. The certificate dataset does not publish age, DC share, climate or depth of discharge per car. Those adjustments are bounded and transparent. We state this in the app and report.

**Q: Is this a replacement for a battery test?**  
No. It is a screening estimate. A verified purchase decision should use a live BMS/OBD reading or a physical battery test.
