# VoltCheck AI — Model Benchmark Report

## 1. Real used-EV pack track (serving model)

- **Dataset**: used_ev_health_q4_2026_single_car.csv (3022 single-car certificates)
- **Rows / models**: 3,022 cars / 95 models
- **Features**: `mileage_km, sqrt_mileage_ksqrt, model_offset`
- **Validation**: shuffled 5-fold cross-validation across distinct cars; vehicle-model offset learned only from the training fold
- **Selected explainable serving model**: `LightGBM`
- **Field tolerance gate**: RMSE ≤ 3.5, MAE ≤ 3.0, R² ≥ 0.25, skill ≥ 10.0%
- **Original stretch gate**: RMSE < 1.5, R² > 0.94 — **NOT met**

| Model | RMSE (pp SoH) | MAE (pp SoH) | R² | Naive RMSE | Skill vs naive | Field gate |
| :--- | ---: | ---: | ---: | ---: | ---: | :---: |
| XGBoost | 2.784 | 1.843 | 0.4350 | 3.704 | 24.9% | PASS |
| LightGBM | 2.777 | 1.832 | 0.4375 | 3.704 | 25.0% | PASS |
| RandomForest | 2.810 | 1.857 | 0.4241 | 3.704 | 24.1% | PASS |
| SVR_RBF | 2.793 | 1.779 | 0.4310 | 3.704 | 24.6% | PASS |

**Unseen vehicle-model check (LightGBM, leave-model-out):** RMSE 3.382, MAE 2.405, R² 0.1660, skill vs naive 9.1%. This is the honest estimate for a car model that was not in the training set.

**What is validated vs adjusted:** The base SoH comes from real certificates and uses mileage + vehicle model. Age, DC fast-charge share, ambient temperature and depth of discharge are applied as small, bounded stress adjustments. Those four adjustments are **not** validated on this certificate dataset because it does not publish those fields per car.

## 2. Real NASA lab-cell track (supporting cycle/temperature check)

- **Rows / cells used**: 1743 rows / 22 of 34 cells
- **Validation**: leave-one-cell-out (every cell is scored by a model that never saw it)

| Model | RMSE (pp SoH) | MAE (pp SoH) | R² | Naive RMSE | Skill vs naive |
| :--- | ---: | ---: | ---: | ---: | ---: |
| XGBoost | 7.236 | 4.948 | 0.4351 | 9.904 | 26.9% |
| LightGBM | 7.240 | 4.970 | 0.4345 | 9.904 | 26.9% |
| RandomForest | 7.186 | 5.013 | 0.4430 | 9.904 | 27.4% |
| SVR_RBF | 7.040 | 5.005 | 0.4654 | 9.904 | 28.9% |

EIS ablation (SVR_RBF): unseen-cell RMSE 7.04 without EIS vs 10.902 with EIS. EIS resistances behave like a per-cell fingerprint, so they are not used in the headline model.

## Reproduce
```bash
cd ml-service
pip install -r requirements.txt
python train_benchmark.py --data-dir ./data --strict-real-data
```
