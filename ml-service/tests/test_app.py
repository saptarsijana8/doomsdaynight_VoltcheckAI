import json
from pathlib import Path

from fastapi.testclient import TestClient

from app import app

BASE = {
    "nominal_capacity_kwh": 75.0,
    "odometer_km": 68000,
    "age_months": 42,
    "dc_fast_charge_ratio": 0.45,
    "avg_ambient_temp_c": 24.5,
    "avg_depth_of_discharge": 0.75,
    "battery_chemistry": "NCA",
    "vehicle_model": "2021 Tesla Model 3 Long Range AWD",
}


def test_health_reports_loaded_real_model():
    with TestClient(app) as client:
        body = client.get("/health").json()
    assert body["status"] == "ready"
    assert body["model_loaded"] is True
    assert body["model_name"] in {"XGBoost", "LightGBM"}
    assert "v2" in body["model_version"]


def test_evaluate_battery_returns_real_model_result_and_drivers():
    with TestClient(app) as client:
        res = client.post("/api/v1/evaluate-battery", json=BASE)
    assert res.status_code == 200
    body = res.json()
    assert 50.0 <= body["predicted_soh_percent"] <= 99.6
    assert body["usable_capacity_kwh"] > 0
    assert body["verdict"] in {"Buy", "Negotiate", "Avoid"}
    assert body["matched_vehicle_model"] == "Tesla Model 3"
    assert body["model_version"].startswith("voltcheck-real-tree")
    drivers = body["shap_top_drivers"]
    assert len(drivers) == 5
    assert abs(sum(d["impact_pct"] for d in drivers) - 100.0) < 0.7
    assert drivers[0]["factor"] == "Mileage & Model Aging"
    assert body["tree_shap_terms"]


def test_higher_mileage_and_stress_lower_soh():
    with TestClient(app) as client:
        low = client.post("/api/v1/evaluate-battery", json={**BASE, "odometer_km": 30000}).json()
        high = client.post(
            "/api/v1/evaluate-battery",
            json={
                **BASE,
                "odometer_km": 160000,
                "dc_fast_charge_ratio": 0.75,
                "avg_ambient_temp_c": 33.0,
                "avg_depth_of_discharge": 0.9,
            },
        ).json()
    assert high["predicted_soh_percent"] < low["predicted_soh_percent"]


def test_invalid_input_is_rejected():
    with TestClient(app) as client:
        res = client.post("/api/v1/evaluate-battery", json={**BASE, "odometer_km": -5})
    assert res.status_code == 422


def test_range_simulator_cold_winter_is_shorter_than_city():
    with TestClient(app) as client:
        city = client.post(
            "/api/v1/simulate-range",
            json={
                "usable_capacity_kwh": 66.0,
                "ambient_temp_c": 21.0,
                "hvac_active": False,
                "highway_percentage": 0.0,
                "payload_kg": 75,
            },
        ).json()
        winter = client.post(
            "/api/v1/simulate-range",
            json={
                "usable_capacity_kwh": 66.0,
                "ambient_temp_c": -7.0,
                "hvac_active": True,
                "highway_percentage": 1.0,
                "payload_kg": 150,
            },
        ).json()
    assert winter["simulated_range_km"] < city["simulated_range_km"]
    assert winter["consumption_wh_per_km"] > city["consumption_wh_per_km"]


def test_benchmark_report_is_honest_and_field_gate_passes():
    report_path = Path(__file__).parents[1] / "artifacts" / "benchmark_report.json"
    report = json.loads(report_path.read_text())
    assert report["dataset_mode"] == "real_used_ev_pack_certificates"
    assert report["pack_rows"] >= 3000
    serving = next(r for r in report["benchmarks"] if r["model"] == report["selected_serving_model"])
    assert serving["meets_acceptance_gate"] is True
    assert serving["rmse_soh"] <= report["acceptance_criteria"]["max_rmse_soh"]
    assert report["stretch_criteria"]["met"] is False
    assert report["unseen_model_benchmark"]["rmse_soh"] > serving["rmse_soh"]
    assert len(report["lab_benchmarks"]) == 4
