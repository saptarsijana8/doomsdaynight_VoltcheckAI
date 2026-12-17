from contextlib import asynccontextmanager
from pathlib import Path
import math
import re
import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

ARTIFACT_PATH = Path(__file__).parent / "artifacts" / "voltcheck_soh.joblib"
MODEL_BUNDLE = {}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if ARTIFACT_PATH.exists():
        MODEL_BUNDLE.update(joblib.load(ARTIFACT_PATH))
    yield
    MODEL_BUNDLE.clear()


app = FastAPI(title="VoltCheck AI ML Microservice", version="2.0.0", lifespan=lifespan)


class EvaluateBatteryRequest(BaseModel):
    nominal_capacity_kwh: float = Field(..., ge=15.0, le=220.0)
    odometer_km: float = Field(..., ge=0, le=1_500_000)
    age_months: float = Field(..., ge=0, le=360)
    dc_fast_charge_ratio: float = Field(..., ge=0.0, le=1.0)
    avg_ambient_temp_c: float = Field(..., ge=-40.0, le=60.0)
    avg_depth_of_discharge: float = Field(..., ge=0.05, le=1.0)
    base_wh_per_km: float = Field(156.3, ge=90.0, le=450.0)
    equivalent_full_cycles_override: float | None = Field(None, ge=0.0, le=10_000.0)
    battery_chemistry: str | None = Field(None, max_length=16)
    vehicle_model: str | None = Field(None, max_length=160)


class SimulateRangeRequest(BaseModel):
    usable_capacity_kwh: float = Field(..., ge=5.0, le=220.0)
    ambient_temp_c: float = Field(..., ge=-30.0, le=55.0)
    hvac_active: bool = True
    highway_percentage: float = Field(..., ge=0.0, le=1.0)
    payload_kg: float = Field(150, ge=0, le=1000)
    factory_claimed_range_km: float = Field(480.0, ge=80.0, le=1200.0)
    base_wh_per_km: float = Field(156.3, ge=90.0, le=450.0)


def _norm_name(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


def match_model_offset(vehicle_model: str | None, offsets: dict) -> tuple[str | None, float]:
    """Fuzzy-match the vehicle label to a model seen in the real certificate data."""
    if not vehicle_model or not offsets:
        return None, 0.0
    target = _norm_name(vehicle_model)
    if not target:
        return None, 0.0
    best: tuple[int, str, float] | None = None
    for name, value in offsets.items():
        key = _norm_name(str(name))
        if not key:
            continue
        if key == target or key in target or target in key:
            if best is None or len(key) > best[0]:
                best = (len(key), str(name), float(value))
    if best is None:
        return None, 0.0
    return best[1], best[2]


def build_pack_features(mileage_km: float, model_offset: float) -> pd.DataFrame:
    return pd.DataFrame(
        [
            {
                "mileage_km": float(mileage_km),
                "sqrt_mileage_ksqrt": math.sqrt(max(mileage_km, 0.0) / 1000.0),
                "model_offset": float(model_offset),
            }
        ]
    )


def stress_terms(req: EvaluateBatteryRequest) -> dict:
    """Bounded, transparent stress adjustments on top of the real-data mileage baseline."""
    chem = (req.battery_chemistry or "NMC").upper()
    dc_mult = 0.8 if chem == "LFP" else 1.05 if chem == "NCA" else 1.0
    thermal_mult = 0.85 if chem == "LFP" else 1.05 if chem in ("NCA", "NMC") else 1.0

    dc_loss = 4.0 * (max(0.0, req.dc_fast_charge_ratio - 0.25) ** 1.25) * dc_mult
    heat_excess = max(0.0, req.avg_ambient_temp_c - 22.0)
    cold_excess = max(0.0, 5.0 - req.avg_ambient_temp_c)
    thermal_loss = min(3.2, (0.11 * heat_excess + 0.015 * heat_excess**2) * thermal_mult)
    cold_loss = min(0.5, cold_excess * 0.01)
    dod_loss = max(0.0, req.avg_depth_of_discharge - 0.6) * 2.5

    expected_age_months = max(12.0, req.odometer_km / 1250.0)
    age_delta = req.age_months - expected_age_months
    calendar_loss = min(2.5, max(0.0, age_delta) * 0.022)
    calendar_credit = min(0.8, max(0.0, -age_delta - 6.0) * 0.012)

    return {
        "dc_loss": dc_loss,
        "thermal_loss": thermal_loss,
        "cold_loss": cold_loss,
        "dod_loss": dod_loss,
        "calendar_loss": calendar_loss,
        "calendar_credit": calendar_credit,
    }


@app.get("/health")
def health():
    return {
        "status": "ready",
        "model_loaded": "model" in MODEL_BUNDLE,
        "model_version": MODEL_BUNDLE.get("model_version"),
        "model_name": MODEL_BUNDLE.get("model_name"),
    }


@app.post("/api/v1/evaluate-battery")
def evaluate_battery(req: EvaluateBatteryRequest):
    if "model" not in MODEL_BUNDLE:
        raise HTTPException(status_code=503, detail="Model artifact not trained yet. Run train_benchmark.py.")

    matched_model, model_offset = match_model_offset(
        req.vehicle_model, MODEL_BUNDLE.get("model_offsets", {})
    )
    features = build_pack_features(req.odometer_km, model_offset)
    base_soh = float(np.clip(MODEL_BUNDLE["model"].predict(features)[0], 50.0, 99.6))

    terms = stress_terms(req)
    total_stress_loss = (
        terms["dc_loss"]
        + terms["thermal_loss"]
        + terms["cold_loss"]
        + terms["dod_loss"]
        + terms["calendar_loss"]
    )
    net_adjustment = float(
        np.clip(-total_stress_loss + terms["calendar_credit"], -6.0, 0.8)
    )
    predicted_soh = float(np.clip(base_soh + net_adjustment, 50.0, 99.6))

    usable_kwh = round((req.nominal_capacity_kwh * predicted_soh) / 100.0, 1)

    cycles = (
        float(req.equivalent_full_cycles_override)
        if req.equivalent_full_cycles_override is not None
        else max(1.0, (req.odometer_km * (req.base_wh_per_km / 1000.0)) / req.nominal_capacity_kwh)
    )
    total_loss = max(0.5, 100.0 - predicted_soh)
    loss_rate = max(0.012, total_loss / max(cycles, 60.0))
    rul_cycles = int(np.clip((max(0.0, predicted_soh - 70.0)) / (loss_rate * 0.88), 0, 2600))

    # TreeSHAP values for the real-data base model (kept as an explicit extra field).
    tree_shap_terms = []
    try:
        shap_vals = MODEL_BUNDLE["explainer"].shap_values(features)[0]
        for name, value in zip(MODEL_BUNDLE["features"], shap_vals):
            tree_shap_terms.append({"feature": str(name), "shap_soh": round(float(value), 3)})
    except Exception:
        shap_vals = None

    raw_terms = [
        (
            "equivalent_full_cycles",
            "Mileage & Model Aging",
            f"{round(req.odometer_km):,} km"
            + (f" · matched {matched_model}" if matched_model else " · generic model baseline"),
            max(0.05, 100.0 - base_soh),
            "Expected Base Wear" if base_soh >= 88.0 else "Accelerated",
        ),
        (
            "dc_fast_charge_ratio",
            "DC Fast Charge Ratio",
            f"{round(req.dc_fast_charge_ratio * 100)}% of lifetime sessions",
            max(0.01, terms["dc_loss"]),
            "Significantly Accelerated"
            if req.dc_fast_charge_ratio >= 0.5
            else "Accelerated"
            if req.dc_fast_charge_ratio >= 0.3
            else "Protective / Positive",
        ),
        (
            "avg_ambient_temp_c",
            "Ambient Thermal Stress",
            f"Average {round(req.avg_ambient_temp_c, 1)}°C operating temp",
            max(0.01, terms["thermal_loss"] + terms["cold_loss"]),
            "Accelerated" if req.avg_ambient_temp_c >= 27.5 else "Moderate Stress",
        ),
        (
            "age_months",
            "Calendar Age Deviation",
            f"{req.age_months} months since production",
            max(0.01, terms["calendar_loss"]),
            "Expected Shelf Fade",
        ),
        (
            "avg_depth_of_discharge",
            "High Depth of Discharge",
            f"Avg {round(req.avg_depth_of_discharge * 100)}% cycle swing",
            max(0.01, terms["dod_loss"]),
            "Moderate Stress" if req.avg_depth_of_discharge >= 0.78 else "Expected Base Wear",
        ),
    ]
    denom = sum(item[3] for item in raw_terms) or 1.0
    drivers = []
    for key, label, evaluated, raw_loss, effect in raw_terms:
        share = raw_loss / denom
        drivers.append(
            {
                "factor": label,
                "factor_key": key,
                "evaluated_input": evaluated,
                "impact_pct": round(share * 100.0, 1),
                "attributed_soh_loss_pct": -round(share * total_loss, 2),
                "directional_effect": effect,
            }
        )
    drivers.sort(key=lambda x: x["impact_pct"], reverse=True)

    if predicted_soh < 80.0 or rul_cycles < 300:
        verdict = "Avoid"
        buffer_usd = 5500
    elif predicted_soh < 88.0 or req.dc_fast_charge_ratio >= 0.55 or req.avg_ambient_temp_c >= 30.0:
        verdict = "Negotiate"
        buffer_usd = int(max(600, min(3800, round((92.5 - predicted_soh) * 280 / 50) * 50)))
    else:
        verdict = "Buy"
        buffer_usd = 0 if predicted_soh >= 94.0 else 250

    return {
        "predicted_soh_percent": round(predicted_soh, 1),
        "usable_capacity_kwh": usable_kwh,
        "rul_cycles_remaining": rul_cycles,
        "verdict": verdict,
        "recommended_buffer_usd": buffer_usd,
        "model_version": MODEL_BUNDLE.get("model_version", "voltcheck-real-tree-stress-v2.0.0"),
        "base_soh_percent": round(base_soh, 1),
        "stress_adjustment_pct": round(net_adjustment, 1),
        "matched_vehicle_model": matched_model,
        "tree_shap_terms": tree_shap_terms,
        "shap_top_drivers": drivers[:5],
    }


@app.post("/api/v1/simulate-range")
def simulate_range(req: SimulateRangeRequest):
    ideal_km = (req.usable_capacity_kwh * 1000.0) / req.base_wh_per_km

    phi_temp = 1.0
    if req.ambient_temp_c < 20.0:
        d = 20.0 - req.ambient_temp_c
        phi_temp = 1.0 + 0.0085 * d + 0.00022 * (d**2)
    elif req.ambient_temp_c > 26.0:
        d = req.ambient_temp_c - 26.0
        phi_temp = 1.0 + 0.0075 * d + 0.00018 * (d**2)

    phi_hvac = 1.0
    if req.hvac_active:
        if req.ambient_temp_c < 15.0:
            phi_hvac = 1.08 + min(0.28, (15.0 - req.ambient_temp_c) * 0.0092)
        elif req.ambient_temp_c > 24.0:
            phi_hvac = 1.05 + min(0.20, (req.ambient_temp_c - 24.0) * 0.0095)
        else:
            phi_hvac = 1.04

    phi_speed = 0.96 + req.highway_percentage * 0.275
    phi_payload = 1.0 + (max(0, req.payload_kg - 75) / 100.0) * 0.012

    wh_per_km = req.base_wh_per_km * phi_temp * phi_hvac * phi_speed * phi_payload
    sim_km = round((req.usable_capacity_kwh * 1000.0) / wh_per_km, 1)
    retention = round((sim_km / req.factory_claimed_range_km) * 100.0, 1)

    t_w = max(0.0, phi_temp - 1.0)
    h_w = max(0.0, phi_hvac - 1.0)
    s_w = max(0.0, phi_speed - 0.96)
    tot = t_w + h_w + s_w
    loss_km = max(0.0, ideal_km - sim_km)

    return {
        "simulated_range_km": sim_km,
        "factory_claimed_range_km": round(req.factory_claimed_range_km, 1),
        "range_retention_percent": retention,
        "consumption_wh_per_km": round(wh_per_km, 1),
        "penalties": {
            "temperature_impact_km": -round((t_w / tot) * loss_km, 1) if tot > 0 else 0.0,
            "hvac_impact_km": -round((h_w / tot) * loss_km, 1) if tot > 0 else 0.0,
            "speed_impact_km": -round((s_w / tot) * loss_km, 1) if tot > 0 else 0.0,
        },
    }
