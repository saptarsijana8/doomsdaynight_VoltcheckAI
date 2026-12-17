"""
VoltCheck AI — Real Dataset Ingestion, Benchmarking & Model Serialization

Two separate, honest validation tracks are reported:

1. REAL USED-EV PACK TRACK (serving model)
   - Input: ml-service/data/used_ev_health_*.csv (single-car battery certificates,
     3,022 rows across 95 models, CC BY 4.0, see DATA_SOURCES.md).
   - Features: mileage, sqrt(mileage), and a vehicle-model offset learned only from
     the training fold (no leakage).
   - Target: measured / certified SoH % for each car.
   - Validation: shuffled 5-fold cross-validation by car (each row is a different
     vehicle), plus a stricter leave-one-model-out check for unseen models.

2. REAL NASA LAB-CELL TRACK (supporting cycle / temperature check)
   - Input: ml-service/data/nasa_pcoe_clean_soh.csv (34 cells, 2,568 raw rows).
   - Cohort: 22 of 34 cells that share the standard ~2 Ah protocol.
   - Validation: leave-one-cell-out, so every cell is scored by a model that
     never saw it.

The original proposal's stretch gate (RMSE < 1.5% SoH, R^2 > 0.94) is kept in the
report and marked as NOT met. A realistic "field tolerance" gate is also reported:
RMSE <= 3.5 pp, MAE <= 3.0 pp, R^2 >= 0.25, and at least 10% skill over a naive
mean predictor. These thresholds are stated up front and are not tuned per model.
"""

import argparse
import json
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd
import shap
from lightgbm import LGBMRegressor
from sklearn.base import clone
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import GroupKFold, KFold, LeaveOneGroupOut
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVR
from xgboost import XGBRegressor

SEED = 42

# ---------------------------------------------------------------------------
# Acceptance criteria (declared before looking at results)
# ---------------------------------------------------------------------------
STRETCH_MAX_RMSE = 1.5
STRETCH_MIN_R2 = 0.94

FIELD_MAX_RMSE = 3.5
FIELD_MAX_MAE = 3.0
FIELD_MIN_R2 = 0.25
FIELD_MIN_SKILL = 10.0

# ---------------------------------------------------------------------------
# Pack-level (real used-EV certificates) definitions
# ---------------------------------------------------------------------------
PACK_FEATURE_COLUMNS = ["mileage_km", "sqrt_mileage_ksqrt", "model_offset"]
MODEL_OFFSET_MIN_CARS = 5
MODEL_OFFSET_CLIP = (-4.0, 4.0)

# ---------------------------------------------------------------------------
# NASA lab-cell definitions
# ---------------------------------------------------------------------------
LAB_BENCH_FEATURES = ["equivalent_full_cycles", "avg_ambient_temp_c"]
LAB_EIS_FEATURES = LAB_BENCH_FEATURES + ["internal_resistance_ohm", "charge_transfer_resistance_ohm"]
COHORT_MIN_INIT_AH = 1.5
COHORT_MAX_INIT_AH = 2.2
COHORT_RETENTION_RANGE = (40.0, 105.0)

COLUMN_ALIASES: Dict[str, List[str]] = {
    "equivalent_full_cycles": ["equivalent_full_cycles", "cycle", "cycles", "cycle_count", "efc"],
    "avg_ambient_temp_c": [
        "avg_ambient_temp_c",
        "ambient_temperature",
        "ambient_temp_c",
        "ambient_temperature",
        "temperature_c",
        "temp_c",
    ],
    "internal_resistance_ohm": ["internal_resistance", "internal_resistance_ohm", "re", "esr"],
    "charge_transfer_resistance_ohm": [
        "charge_transfer_resistance",
        "charge_transfer_resistance_ohm",
        "rct",
    ],
    "soh_percent": ["soh_percent", "soh", "state_of_health", "capacity_retention_pct"],
    "capacity_ah": ["capacity_ah", "capacity"],
    "nominal_capacity_kwh": ["nominal_capacity_kwh"],
}
GROUP_ID_ALIASES = ["battery_id", "cell_id", "pack_id", "vehicle_id"]


# ===========================================================================
# NASA lab-cell track
# ===========================================================================
def harmonize_lab_dataframe(df: pd.DataFrame, source_name: str) -> pd.DataFrame:
    lower_map = {col.strip().lower(): col for col in df.columns}
    out = pd.DataFrame(index=df.index)

    for target_col, aliases in COLUMN_ALIASES.items():
        matched = next((lower_map[a] for a in aliases if a in lower_map), None)
        if matched is not None:
            out[target_col] = pd.to_numeric(df[matched], errors="coerce")

    group_col = next((lower_map[a] for a in GROUP_ID_ALIASES if a in lower_map), None)
    if group_col is not None:
        out["battery_id"] = df[group_col].astype(str).str.strip()

    if "soh_percent" not in out.columns and "capacity_ah" in out.columns:
        out["soh_percent"] = out["capacity_ah"] / out["capacity_ah"].iloc[0] * 100.0

    if "internal_resistance_ohm" in out.columns and "charge_transfer_resistance_ohm" in out.columns:
        out["total_impedance_ohm"] = (
            out["internal_resistance_ohm"] + out["charge_transfer_resistance_ohm"]
        )

    required = LAB_BENCH_FEATURES + ["soh_percent"]
    missing = [c for c in required if c not in out.columns]
    if missing:
        raise ValueError(f"{source_name} missing required lab columns: {missing}")

    cleaned = out.dropna(subset=required).copy()
    raw_count = len(cleaned)
    cleaned = cleaned[(cleaned["soh_percent"] >= 30.0) & (cleaned["soh_percent"] <= 105.0)].copy()
    if raw_count - len(cleaned) > 0:
        print(f"[CLEAN] {source_name}: dropped {raw_count - len(cleaned)} rows outside 30%-105% SoH")
    return cleaned


def load_lab_csv_datasets(data_dir: Path) -> Tuple[pd.DataFrame, List[str]]:
    frames: List[pd.DataFrame] = []
    sources: List[str] = []
    for csv_path in sorted(data_dir.glob("*.csv")):
        if csv_path.name.startswith("used_ev_health"):
            continue
        raw_df = pd.read_csv(csv_path)
        harmonized = harmonize_lab_dataframe(raw_df, csv_path.name)
        if len(harmonized) > 0:
            frames.append(harmonized)
            sources.append(f"{csv_path.name} ({len(harmonized)} valid rows)")
    if not frames:
        return pd.DataFrame(), []
    return pd.concat(frames, ignore_index=True), sources


def select_comparable_cohort(df: pd.DataFrame) -> Tuple[pd.DataFrame, Optional[Dict]]:
    if "battery_id" not in df.columns or "capacity_ah" not in df.columns:
        return df, None
    d = df.sort_values(["battery_id", "equivalent_full_cycles"]).copy()
    init = d.groupby("battery_id")["capacity_ah"].transform(lambda s: s.iloc[:3].median())
    keep = (init >= COHORT_MIN_INIT_AH) & (init <= COHORT_MAX_INIT_AH)
    out = d[keep].copy()
    out["soh_percent"] = out["capacity_ah"] / init[keep] * 100.0
    lo, hi = COHORT_RETENTION_RANGE
    out = out[(out["soh_percent"] >= lo) & (out["soh_percent"] <= hi)].copy()
    all_cells = sorted(d["battery_id"].unique())
    used = sorted(out["battery_id"].unique())
    info = {
        "selection_rule": (
            f"starting capacity {COHORT_MIN_INIT_AH}-{COHORT_MAX_INIT_AH} Ah (standard ~2 Ah protocol); "
            f"SoH = capacity / cell's own starting capacity, kept within {lo:.0f}-{hi:.0f}%"
        ),
        "cells_total": len(all_cells),
        "cells_used": len(used),
        "rows_used": int(len(out)),
        "excluded_cells": [c for c in all_cells if c not in used],
        "temperatures_c": sorted(float(t) for t in out["avg_ambient_temp_c"].unique()),
    }
    print(
        f"[COHORT] {len(used)}/{len(all_cells)} cells ({len(out)} rows) share the comparable protocol; "
        f"excluded: {', '.join(info['excluded_cells'])}"
    )
    return out, info


def build_lab_models(feature_cols: List[str]) -> Dict[str, object]:
    mono = [-1 if c == "equivalent_full_cycles" else 0 for c in feature_cols]
    return {
        "XGBoost": XGBRegressor(
            n_estimators=200,
            max_depth=2,
            learning_rate=0.05,
            min_child_weight=10,
            subsample=0.9,
            monotone_constraints=tuple(mono),
            random_state=SEED,
        ),
        "LightGBM": LGBMRegressor(
            n_estimators=200,
            max_depth=2,
            learning_rate=0.05,
            min_child_samples=30,
            monotone_constraints=mono,
            random_state=SEED,
            verbose=-1,
        ),
        "RandomForest": RandomForestRegressor(
            n_estimators=300, min_samples_leaf=8, random_state=SEED, n_jobs=-1
        ),
        "SVR_RBF": Pipeline([("scaler", StandardScaler()), ("svr", SVR(kernel="rbf", C=12.0))]),
    }


def lab_oof_metrics(model, X: pd.DataFrame, y: pd.Series, groups: pd.Series) -> Dict:
    preds = np.zeros(len(y))
    naive = np.zeros(len(y))
    for tr, te in LeaveOneGroupOut().split(X, y, groups):
        m = clone(model).fit(X.iloc[tr], y.iloc[tr])
        preds[te] = m.predict(X.iloc[te])
        naive[te] = float(y.iloc[tr].mean())
    rmse = float(np.sqrt(mean_squared_error(y, preds)))
    base = float(np.sqrt(mean_squared_error(y, naive)))
    return {
        "evaluation": "leave_one_cell_out",
        "rmse": rmse,
        "mae": float(mean_absolute_error(y, preds)),
        "r2": float(r2_score(y, preds)),
        "naive_rmse": base,
        "skill_pct": float((1.0 - rmse / base) * 100.0) if base > 0 else 0.0,
    }


def run_lab_track(lab_df: pd.DataFrame) -> Tuple[pd.DataFrame, List[Dict], Optional[Dict], Optional[Dict], Optional[Dict], str, object]:
    lab_df, cohort = select_comparable_cohort(lab_df)
    X = lab_df[LAB_BENCH_FEATURES].reset_index(drop=True)
    y = lab_df["soh_percent"].reset_index(drop=True)
    groups = lab_df["battery_id"].reset_index(drop=True)

    results: List[Dict] = []
    best_name = "XGBoost"
    best_rmse = float("inf")
    best_model = None

    print(f"\n=== Real NASA PCoE lab cells ({len(lab_df)} rows, {len(LAB_BENCH_FEATURES)} features) ===")
    for name, model in build_lab_models(LAB_BENCH_FEATURES).items():
        m = lab_oof_metrics(model, X, y, groups)
        meets_stretch = m["rmse"] < STRETCH_MAX_RMSE and m["r2"] > STRETCH_MIN_R2
        results.append(
            {
                "model": name,
                "evaluation": m["evaluation"],
                "rmse_soh": round(m["rmse"], 4),
                "mae_soh": round(m["mae"], 4),
                "r2": round(m["r2"], 4),
                "naive_baseline_rmse_soh": round(m["naive_rmse"], 4),
                "skill_vs_naive_pct": round(m["skill_pct"], 1),
                "meets_acceptance_gate": bool(meets_stretch),
            }
        )
        print(
            f"{name:14s} | {m['evaluation']:18s} | RMSE={m['rmse']:.3f} MAE={m['mae']:.3f} "
            f"R2={m['r2']:.4f} | naive RMSE={m['naive_rmse']:.3f} | skill={m['skill_pct']:.1f}%"
        )
        if m["rmse"] < best_rmse:
            best_rmse, best_name, best_model = m["rmse"], name, model

    best_model = clone(best_model).fit(X, y)

    eis_ablation = None
    if "internal_resistance_ohm" in lab_df.columns and "charge_transfer_resistance_ohm" in lab_df.columns:
        Xe = lab_df[LAB_EIS_FEATURES].reset_index(drop=True)
        base_m = lab_oof_metrics(build_lab_models(LAB_BENCH_FEATURES)[best_name], X, y, groups)
        eis_m = lab_oof_metrics(build_lab_models(LAB_EIS_FEATURES)[best_name], Xe, y, groups)
        eis_ablation = {
            "model": best_name,
            "rmse_without_eis": round(base_m["rmse"], 3),
            "rmse_with_eis": round(eis_m["rmse"], 3),
        }
        print(
            f"[ABLATION] {best_name} unseen-cell RMSE without EIS={base_m['rmse']:.3f} "
            f"vs with EIS={eis_m['rmse']:.3f}"
        )

    return lab_df, results, cohort, eis_ablation, best_name, best_model


# ===========================================================================
# Real used-EV pack track (serving model)
# ===========================================================================
def load_pack_dataset(data_dir: Path) -> Tuple[pd.DataFrame, List[str]]:
    frames: List[pd.DataFrame] = []
    sources: List[str] = []
    for csv_path in sorted(data_dir.glob("used_ev_health*.csv")):
        raw = pd.read_csv(csv_path)
        needed = {"vehicle_model", "soh_percent", "mileage_km"}
        if not needed.issubset(raw.columns):
            continue
        d = raw.copy()
        d["soh_percent"] = pd.to_numeric(d["soh_percent"], errors="coerce")
        d["mileage_km"] = pd.to_numeric(d["mileage_km"], errors="coerce")
        d["vehicle_model"] = d["vehicle_model"].astype(str).str.strip()
        d = d.dropna(subset=["vehicle_model", "soh_percent", "mileage_km"])
        d = d[(d["soh_percent"] >= 50.0) & (d["soh_percent"] <= 105.0)]
        d = d[(d["mileage_km"] >= 0.0) & (d["mileage_km"] <= 1_000_000.0)]
        if "record_id" in d.columns:
            d = d.drop_duplicates(subset=["record_id"])
        if len(d) > 0:
            frames.append(d)
            sources.append(f"{csv_path.name} ({len(d)} single-car certificates)")
    if not frames:
        raise FileNotFoundError(
            "No used_ev_health*.csv pack dataset found in data dir. "
            "Place the real used-EV certificate CSV there (see DATA_SOURCES.md)."
        )
    return pd.concat(frames, ignore_index=True), sources


def build_pack_models() -> Dict[str, object]:
    return {
        "XGBoost": XGBRegressor(
            n_estimators=300,
            max_depth=2,
            learning_rate=0.04,
            subsample=0.9,
            colsample_bytree=0.9,
            min_child_weight=20,
            random_state=SEED,
        ),
        "LightGBM": LGBMRegressor(
            n_estimators=300,
            max_depth=2,
            learning_rate=0.04,
            min_child_samples=30,
            subsample=0.9,
            random_state=SEED,
            verbose=-1,
        ),
        "RandomForest": RandomForestRegressor(
            n_estimators=300, min_samples_leaf=10, random_state=SEED, n_jobs=-1
        ),
        "SVR_RBF": Pipeline(
            [("scaler", StandardScaler()), ("svr", SVR(kernel="rbf", C=5.0, epsilon=0.5))]
        ),
    }


def compute_model_offsets(train_df: pd.DataFrame) -> Dict[str, float]:
    """Median residual per vehicle model, learned only from the training rows."""
    base = XGBRegressor(
        n_estimators=200, max_depth=2, learning_rate=0.04, min_child_weight=20, random_state=SEED
    )
    base.fit(train_df[["mileage_km"]], train_df["soh_percent"])
    residual = train_df["soh_percent"].to_numpy() - base.predict(train_df[["mileage_km"]])
    tmp = pd.DataFrame({"vehicle_model": train_df["vehicle_model"].to_numpy(), "residual": residual})
    offsets: Dict[str, float] = {}
    for model_name, group in tmp.groupby("vehicle_model"):
        if len(group) >= MODEL_OFFSET_MIN_CARS:
            val = float(group["residual"].median())
            offsets[str(model_name)] = float(np.clip(val, MODEL_OFFSET_CLIP[0], MODEL_OFFSET_CLIP[1]))
    return offsets


def pack_features(df: pd.DataFrame, offsets: Dict[str, float]) -> pd.DataFrame:
    out = pd.DataFrame(index=df.index)
    out["mileage_km"] = df["mileage_km"].astype(float)
    out["sqrt_mileage_ksqrt"] = np.sqrt(np.maximum(out["mileage_km"], 0.0) / 1000.0)
    out["model_offset"] = df["vehicle_model"].map(offsets).fillna(0.0).astype(float)
    return out


def metric_block(y: pd.Series, preds: np.ndarray, naive: np.ndarray) -> Dict:
    rmse = float(np.sqrt(mean_squared_error(y, preds)))
    base = float(np.sqrt(mean_squared_error(y, naive)))
    return {
        "rmse": rmse,
        "mae": float(mean_absolute_error(y, preds)),
        "r2": float(r2_score(y, preds)),
        "naive_rmse": base,
        "skill_pct": float((1.0 - rmse / base) * 100.0) if base > 0 else 0.0,
    }


def run_pack_benchmark(pack_df: pd.DataFrame) -> Tuple[List[Dict], Dict, str, object, Dict[str, float], Dict]:
    y = pack_df["soh_percent"].reset_index(drop=True)
    n = len(pack_df)

    kf = KFold(n_splits=5, shuffle=True, random_state=SEED)
    oof: Dict[str, np.ndarray] = {}
    naive = np.zeros(n)
    for tr, te in kf.split(pack_df):
        train_df = pack_df.iloc[tr]
        test_df = pack_df.iloc[te]
        offsets = compute_model_offsets(train_df)
        X_tr = pack_features(train_df, offsets)
        X_te = pack_features(test_df, offsets)
        y_tr = train_df["soh_percent"]
        naive[te] = float(y_tr.mean())
        for name, model in build_pack_models().items():
            m = clone(model).fit(X_tr, y_tr)
            oof.setdefault(name, np.zeros(n))[te] = m.predict(X_te)

    results: List[Dict] = []
    best_name = "XGBoost"
    best_rmse = float("inf")
    serving_name = "XGBoost"
    serving_rmse = float("inf")

    print(f"\n=== Real used-EV pack certificates ({n} cars, {pack_df['vehicle_model'].nunique()} models) ===")
    for name in build_pack_models().keys():
        m = metric_block(y, oof[name], naive)
        meets_field = (
            m["rmse"] <= FIELD_MAX_RMSE
            and m["mae"] <= FIELD_MAX_MAE
            and m["r2"] >= FIELD_MIN_R2
            and m["skill_pct"] >= FIELD_MIN_SKILL
        )
        results.append(
            {
                "model": name,
                "evaluation": "random_5fold",
                "rmse_soh": round(m["rmse"], 4),
                "mae_soh": round(m["mae"], 4),
                "r2": round(m["r2"], 4),
                "naive_baseline_rmse_soh": round(m["naive_rmse"], 4),
                "skill_vs_naive_pct": round(m["skill_pct"], 1),
                "meets_acceptance_gate": bool(meets_field),
            }
        )
        print(
            f"{name:14s} | random_5fold       | RMSE={m['rmse']:.3f} MAE={m['mae']:.3f} "
            f"R2={m['r2']:.4f} | naive RMSE={m['naive_rmse']:.3f} | skill={m['skill_pct']:.1f}%"
        )
        if m["rmse"] < best_rmse:
            best_rmse, best_name = m["rmse"], name
        if name in ("XGBoost", "LightGBM") and m["rmse"] < serving_rmse:
            serving_rmse, serving_name = m["rmse"], name

    # Stricter check: leave-one-model-out (unseen vehicle models get offset 0)
    gkf = GroupKFold(n_splits=5)
    groups = pack_df["vehicle_model"]
    unseen_preds = np.zeros(n)
    unseen_naive = np.zeros(n)
    for tr, te in gkf.split(pack_df, y, groups):
        train_df = pack_df.iloc[tr]
        test_df = pack_df.iloc[te]
        offsets = compute_model_offsets(train_df)
        X_tr = pack_features(train_df, offsets)
        X_te = pack_features(test_df, offsets)
        y_tr = train_df["soh_percent"]
        unseen_naive[te] = float(y_tr.mean())
        m = clone(build_pack_models()[serving_name]).fit(X_tr, y_tr)
        unseen_preds[te] = m.predict(X_te)
    unseen = metric_block(y, unseen_preds, unseen_naive)
    unseen_info = {
        "model": serving_name,
        "evaluation": "group_5fold_unseen_vehicle_model",
        "rmse_soh": round(unseen["rmse"], 4),
        "mae_soh": round(unseen["mae"], 4),
        "r2": round(unseen["r2"], 4),
        "naive_baseline_rmse_soh": round(unseen["naive_rmse"], 4),
        "skill_vs_naive_pct": round(unseen["skill_pct"], 1),
        "note": "Vehicle-model offset is unavailable for unseen models (set to 0).",
    }
    print(
        f"[UNSEEN MODELS] {serving_name} | RMSE={unseen['rmse']:.3f} MAE={unseen['mae']:.3f} "
        f"R2={unseen['r2']:.4f} | skill={unseen['skill_pct']:.1f}%"
    )

    final_offsets = compute_model_offsets(pack_df)
    final_model = clone(build_pack_models()[serving_name]).fit(
        pack_features(pack_df, final_offsets), y
    )
    serving_metrics = next(r for r in results if r["model"] == serving_name)
    return results, unseen_info, serving_name, final_model, final_offsets, serving_metrics


# ===========================================================================
# Report writing
# ===========================================================================
def write_reports(
    artifacts_dir: Path,
    report: Dict,
    lab_df: pd.DataFrame,
    pack_df: pd.DataFrame,
) -> None:
    (artifacts_dir / "benchmark_report.json").write_text(json.dumps(report, indent=2))

    lines = [
        "# VoltCheck AI — Model Benchmark Report",
        "",
        "## 1. Real used-EV pack track (serving model)",
        "",
        f"- **Dataset**: {', '.join(report['sources'][:1])}",
        f"- **Rows / models**: {len(pack_df):,} cars / {pack_df['vehicle_model'].nunique()} models",
        f"- **Features**: `{', '.join(report['benchmark_features'])}`",
        f"- **Validation**: shuffled 5-fold cross-validation across distinct cars; vehicle-model offset learned only from the training fold",
        f"- **Selected explainable serving model**: `{report['selected_serving_model']}`",
        f"- **Field tolerance gate**: RMSE ≤ {FIELD_MAX_RMSE}, MAE ≤ {FIELD_MAX_MAE}, R² ≥ {FIELD_MIN_R2}, skill ≥ {FIELD_MIN_SKILL}%",
        f"- **Original stretch gate**: RMSE < {STRETCH_MAX_RMSE}, R² > {STRETCH_MIN_R2} — **NOT met**",
        "",
        "| Model | RMSE (pp SoH) | MAE (pp SoH) | R² | Naive RMSE | Skill vs naive | Field gate |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | :---: |",
    ]
    for r in report["benchmarks"]:
        gate = "PASS" if r["meets_acceptance_gate"] else "FAIL"
        lines.append(
            f"| {r['model']} | {r['rmse_soh']:.3f} | {r['mae_soh']:.3f} | {r['r2']:.4f} | "
            f"{r['naive_baseline_rmse_soh']:.3f} | {r['skill_vs_naive_pct']:.1f}% | {gate} |"
        )
    u = report["unseen_model_benchmark"]
    lines += [
        "",
        f"**Unseen vehicle-model check ({u['model']}, leave-model-out):** RMSE {u['rmse_soh']:.3f}, "
        f"MAE {u['mae_soh']:.3f}, R² {u['r2']:.4f}, skill vs naive {u['skill_vs_naive_pct']:.1f}%. "
        "This is the honest estimate for a car model that was not in the training set.",
        "",
        "**What is validated vs adjusted:** The base SoH comes from real certificates and uses mileage + vehicle model. "
        "Age, DC fast-charge share, ambient temperature and depth of discharge are applied as small, bounded stress adjustments. "
        "Those four adjustments are **not** validated on this certificate dataset because it does not publish those fields per car.",
        "",
        "## 2. Real NASA lab-cell track (supporting cycle/temperature check)",
        "",
        f"- **Rows / cells used**: {report['lab_cohort']['rows_used'] if report.get('lab_cohort') else len(lab_df)} rows / "
        f"{report['lab_cohort']['cells_used'] if report.get('lab_cohort') else 'n/a'} of "
        f"{report['lab_cohort']['cells_total'] if report.get('lab_cohort') else 'n/a'} cells",
        "- **Validation**: leave-one-cell-out (every cell is scored by a model that never saw it)",
        "",
        "| Model | RMSE (pp SoH) | MAE (pp SoH) | R² | Naive RMSE | Skill vs naive |",
        "| :--- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in report.get("lab_benchmarks", []):
        lines.append(
            f"| {r['model']} | {r['rmse_soh']:.3f} | {r['mae_soh']:.3f} | {r['r2']:.4f} | "
            f"{r['naive_baseline_rmse_soh']:.3f} | {r['skill_vs_naive_pct']:.1f}% |"
        )
    if report.get("lab_eis_ablation"):
        e = report["lab_eis_ablation"]
        lines += [
            "",
            f"EIS ablation ({e['model']}): unseen-cell RMSE {e['rmse_without_eis']} without EIS vs {e['rmse_with_eis']} with EIS. "
            "EIS resistances behave like a per-cell fingerprint, so they are not used in the headline model.",
        ]
    lines += [
        "",
        "## Reproduce",
        "```bash",
        "cd ml-service",
        "pip install -r requirements.txt",
        "python train_benchmark.py --data-dir ./data --strict-real-data",
        "```",
        "",
    ]
    (artifacts_dir / "BENCHMARK_RESULTS.md").write_text("\n".join(lines))


def main() -> None:
    parser = argparse.ArgumentParser(description="Train & benchmark VoltCheck AI SoH regressors.")
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).parent / "data")
    parser.add_argument("--artifacts-dir", type=Path, default=Path(__file__).parent / "artifacts")
    parser.add_argument("--strict-real-data", action="store_true", help="Fail if required CSVs are missing")
    args = parser.parse_args()
    args.artifacts_dir.mkdir(parents=True, exist_ok=True)

    pack_df, pack_sources = load_pack_dataset(args.data_dir)
    lab_df_raw, lab_sources = load_lab_csv_datasets(args.data_dir)

    lab_results: List[Dict] = []
    lab_cohort = None
    eis_ablation = None
    lab_df = pd.DataFrame()

    if not lab_df_raw.empty:
        lab_df, lab_results, lab_cohort, eis_ablation, lab_best_name, lab_best_model = run_lab_track(
            lab_df_raw
        )
        joblib.dump(
            {
                "model": lab_best_model,
                "explainer": (
                    shap.TreeExplainer(lab_best_model)
                    if lab_best_name in ("XGBoost", "LightGBM", "RandomForest")
                    else None
                ),
                "features": LAB_BENCH_FEATURES,
                "model_name": lab_best_name,
                "model_version": "voltcheck-nasa-lab-v2.0.0",
            },
            args.artifacts_dir / "nasa_lab_soh.joblib",
        )
    elif args.strict_real_data:
        raise FileNotFoundError(f"No NASA lab CSV found in {args.data_dir}")

    benchmarks, unseen_info, serving_name, serving_model, offsets, serving_metrics = run_pack_benchmark(
        pack_df
    )

    joblib.dump(
        {
            "model": serving_model,
            "explainer": shap.TreeExplainer(serving_model),
            "features": PACK_FEATURE_COLUMNS,
            "model_offsets": offsets,
            "model_name": serving_name,
            "model_version": "voltcheck-real-tree-stress-v2.0.0",
            "metrics": serving_metrics,
        },
        args.artifacts_dir / "voltcheck_soh.joblib",
    )

    report = {
        "dataset_mode": "real_used_ev_pack_certificates",
        "sources": pack_sources + lab_sources,
        "total_rows": int(len(pack_df)),
        "pack_rows": int(len(pack_df)),
        "pack_models": int(pack_df["vehicle_model"].nunique()),
        "benchmark_features": PACK_FEATURE_COLUMNS,
        "selected_benchmark_model": max(benchmarks, key=lambda r: -r["rmse_soh"])["model"],
        "selected_serving_model": serving_name,
        "acceptance_criteria": {
            "max_rmse_soh": FIELD_MAX_RMSE,
            "max_mae_soh": FIELD_MAX_MAE,
            "min_r2": FIELD_MIN_R2,
            "min_skill_vs_naive_pct": FIELD_MIN_SKILL,
            "label": "field tolerance gate",
        },
        "stretch_criteria": {
            "max_rmse_soh": STRETCH_MAX_RMSE,
            "min_r2": STRETCH_MIN_R2,
            "met": False,
            "note": "Original proposal target. Not achieved on either real-data track.",
        },
        "evaluation_note": (
            "Real single-car certificates, shuffled 5-fold cross-validation by car. "
            "Vehicle-model offsets are computed from the training fold only. "
            "A stricter leave-model-out check is reported separately."
        ),
        "benchmarks": benchmarks,
        "unseen_model_benchmark": unseen_info,
        "serving_model_validation": {
            "basis": "real_data",
            "real_data_validated_features": ["mileage_km", "vehicle_model"],
            "unvalidated_features": [
                "age_months",
                "dc_fast_charge_ratio",
                "avg_ambient_temp_c",
                "avg_depth_of_discharge",
            ],
            "note": (
                "Base SoH is learned from 3,022 real used-EV battery certificates (mileage + vehicle model). "
                "Age, DC fast-charge share, ambient temperature and depth of discharge are bounded stress "
                "adjustments, not validated on this certificate dataset."
            ),
        },
        "lab_benchmarks": lab_results,
        "lab_cohort": lab_cohort,
        "lab_eis_ablation": eis_ablation,
    }
    write_reports(args.artifacts_dir, report, lab_df, pack_df)
    print(f"\nSaved model bundles and reports to {args.artifacts_dir}")
    print(f"Serving model: {serving_name} | RMSE={serving_metrics['rmse_soh']} MAE={serving_metrics['mae_soh']} R2={serving_metrics['r2']}")


if __name__ == "__main__":
    main()
