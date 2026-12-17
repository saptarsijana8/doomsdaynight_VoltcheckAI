# Data Sources, Licences and Attribution

VoltCheck AI uses two real datasets in this zip. No synthetic training rows are created.

## 1. Used EV Battery Health Dataset — Q4 2026 (serving model)

- **File in project:** `ml-service/data/used_ev_health_q4_2026_single_car.csv`
- **Rows used:** 3,022 single-car certificates (from the published `single` records with a valid SoH and mileage, SoH 50–105%).
- **Models covered:** 95 vehicle models.
- **Fields used:** `vehicle_model`, `soh_percent`, `mileage_km`.
- **Fields kept for traceability:** `record_id`, `measurement` (AVILOO FLASH/PREMIUM, OptiLedger, owner-reported, capacity test, etc.), `source`, `source_published`, `source_url`.
- **Publisher:** Used EV Battery Health, `usedevbatteryhealth.com`.
- **Dataset page:** https://usedevbatteryhealth.com/data/used-ev-battery-health-dataset-q4-2026/
- **Original data file:** https://usedevbatteryhealth.com/data/datapoints.csv (retrieved 2026-12-17)
- **Licence of the compilation:** CC BY 4.0.
- **Required credit:** Used EV Battery Health (2026). Used EV battery health dataset, Q4 2026 edition: 2,612 published single-car battery certificates. usedevbatteryhealth.com/data/used-ev-battery-health-dataset-q4-2026/. Each underlying certificate belongs to the dealer, auction, tester or publisher named in its `source_url`.

### Known limits of this dataset

- It records mileage and SoH, but almost no calendar age, DC fast-charge share, climate or depth of discharge per car.
- It mixes test methods (independent AVILOO tests, BMS-based OptiLedger certificates, owner reports, capacity tests). The test method is not used as a model feature.
- Most cars are 90–100% SoH, so the spread is narrow. R² is naturally lower than on a wide-range lab dataset.
- It is a curated compilation of published certificates, not a random sample of all used EVs.

## 2. NASA PCoE Lithium-Ion Battery Aging Dataset (supporting lab check)

- **File in project:** `ml-service/data/nasa_pcoe_clean_soh.csv`
- **Rows:** 2,568 raw rows, 34 cells. Comparable cohort: 22 cells, 1,743 rows.
- **Source:** NASA Prognostics Center of Excellence (PCoE) Battery Data Set.
- **Use:** separate leave-one-cell-out cycle/temperature check. Not mixed into the pack model.
- **Licence / terms:** NASA open data; cite the NASA PCoE dataset and its documentation.

## What Is Not Included

- CALCE (University of Maryland) data is not included in this zip and is not used.
- A real-world fleet CSV with per-car DC share, climate, age and SoH is not included and is not used. If you add one, the training script supports the pack columns listed in `ml-service/data/README.md`.
- No synthetic training set is created or served.

## How the Serving Model Uses These Data

- **Learned from real certificates:** base SoH from mileage and vehicle-model offset (3,022 cars).
- **Bounded stress adjustments (not validated on this dataset):** age above/below expected age for the mileage, DC fast-charge share, ambient temperature, depth of discharge, and chemistry scaling.
- **NASA cells:** validate cycle/temperature direction and error on unseen cells only.

See `VALIDATION_REPORT.md` for numbers and limits.
