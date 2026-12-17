# VoltCheck AI — Training Datasets Directory

The zip includes two real datasets. No synthetic training data is generated.

## Included Files

- `used_ev_health_q4_2026_single_car.csv` — **3,022 single-car battery certificates** across 95 EV models. Columns: `record_id`, `vehicle_model`, `soh_percent`, `mileage_km`, `measurement`, `source`, `source_published`, `source_url`. Source: Used EV Battery Health, Q4 2026 dataset, CC BY 4.0. See `../../DATA_SOURCES.md`.
- `nasa_pcoe_clean_soh.csv` — **2,568 raw rows across 34 lab cells** from the NASA PCoE lithium-ion aging dataset. Used only for the separate cycle/temperature support check.

## Optional Files (not included)

- `calce_umd_battery.csv` — optional CALCE lab export, if you add it later.
- `ev_fleet_telemetry.csv` — optional real-world fleet export with DC share, climate, age and SoH, if you add it later.

## Recognized Columns

- **Pack file** (`used_ev_health*.csv`): `vehicle_model`, `soh_percent`, `mileage_km`, optional `record_id`.
- **Lab file** (other `.csv`): `battery_id` / `cell_id`, `cycle` / `equivalent_full_cycles`, `ambient_temperature` / `avg_ambient_temp_c`, `capacity` / `soh`, optional `internal_resistance`, `charge_transfer_resistance`.

## Run

```bash
cd ml-service
python train_benchmark.py --data-dir ./data --strict-real-data
```
