# VoltCheck AI — Frontend Feature Workflows & State Architecture

**Version**: 1.0.0  
**Scope**: End-to-end client-side state transitions, form validation, OBD-II parsing, live range simulation, evaluation history comparison, and print/PDF export workflows.

---

## 1. Global Application State & Navigation Map

```text
[ Top Navigation ]
  ├── Diagnostics (Primary Split Console: Presets + OBD-II + Manual Input -> Diagnosis)
  ├── Range Lab   (Focused Physics-ML Range Simulator + Local Charging Grid Context)
  ├── History     (Saved Evaluation Ledger with Search, Verdict Filter, Delete/Open)
  ├── Compare     (Side-by-Side Matrix for 2–3 Selected Saved Vehicles)
  └── Export      (Triggers Dedicated Print / Save-as-PDF Inspection Report View)
```

### Core Client State Slices
- `activeEvaluation`: Currently loaded full evaluation report (or `null` in zero-state).
- `formDraft`: Controlled telemetry inputs (`vehicle_profile_id`, `vehicle_label`, `nominal_capacity_kwh`, `odometer_km`, `age_months`, `dc_fast_charge_ratio`, `avg_ambient_temp_c`, `avg_depth_of_discharge`, `location_label`, `latitude`, `longitude`, `asking_price_usd`).
- `obdImportState`: `{ status: 'idle' | 'parsing' | 'ready' | 'error', summary, warnings }`.
- `simulatorState`: `{ ambient_temp_c, hvac_active, highway_percentage, payload_kg, result, isSimulating }`.
- `comparisonSelection`: Array of `1–3` selected evaluation UUIDs persisted in URL search params / `sessionStorage` so selections survive tab switches.

---

## 2. Workflow 1: Preset EV Vehicle Profile Quick-Testing

Designed so a buyer or hackathon judge can evaluate realistic vehicles in under 3 seconds without manual data hunting.

### Step-by-Step User Flow
1. **Zero-State Entry**: On initial load (`activeEvaluation === null`), the main stage displays a clean cockpit quick-start bar featuring the 5 seeded EV models (*2021 Tesla Model 3 LR*, *2022 Hyundai IONIQ 5*, *2020 Nissan LEAF Plus*, *2021 Chevy Bolt EV*, *2022 Ford Mustang Mach-E*).
2. **Select Model & Wear Archetype**:
   - Clicking a vehicle card loads its factory specs (`nominal_capacity_kwh`, `factory_claimed_range_km`, `base_wh_per_km`) via `GET /api/presets`.
   - User selects one of the vehicle's wear archetypes (e.g., `Gentle AC`, `Mixed Commute`, or `Heavy DCFC & Heat`).
3. **Auto-Population & Immediate Evaluation**:
   - Telemetry fields in the left parameter rail smoothly populate with tabular numbers.
   - User clicks **Run Evaluation** (or selects **"Quick Diagnose"** on the preset card), dispatching `POST /api/evaluations`.
4. **Outcome**: Within `< 1.2 s`, the cockpit transitions from skeleton placeholders to the full SoH Gauge, Verdict Card, SHAP drivers, and 8-year trajectory.

---

## 3. Workflow 2: OBD-II CSV / JSON Telemetry Log Upload

Allows buyers or inspectors with an OBD-II dongle export (Scan My Tesla, LeafSpy, Torque Pro, Car Scanner) to derive objective battery features rather than trusting seller claims.

### State Machine
```text
[Idle Dropzone] --(Drop .csv/.json)--> [Client File Guard: <= 5MB, ext check]
                                              │
                              (Fail) ─────────┴───────── (Pass)
                                │                          │
                                v                          v
                     [Inline Size/Format Error]    [POST /api/obd/parse]
                                                           │
                                           (400) ──────────┴────────── (200 OK)
                                             │                            │
                                             v                            v
                                 [Column Mapping Error]     [Review Summary Banner]
                                                            • Rows parsed & anomalies dropped
                                                            • Computed Cycles, DCFC%, Temp, DoD
                                                            • [Apply to Form] / [Run Now]
```

### Detailed Parsing & Validation Rules
1. **Supported Columns (Case-Insensitive Alias Mapping)**:
   - Odometer: `odometer_km`, `odo`, `total_distance_km`
   - Pack Energy / Throughput: `cumulative_kwh_charged`, `dc_charge_kwh`, `ac_charge_kwh`
   - Temperature: `ambient_temp_c`, `battery_min_temp_c`, `battery_max_temp_c`
   - State of Charge: `soc_percent`, `display_soc`, `bms_soc`
2. **Anomaly Filtering**:
   - Reject rows with `NaN`, ambient temperatures outside `[-45°C, +70°C]`, or impossible voltage/SoC spikes (`>100%` or `<0%`).
   - Display exact count in the Ingestion Summary Banner (e.g., `"1,420 telemetry rows parsed · 14 sensor spike rows filtered"`).
3. **Review Before Inference**:
   - Applying the parsed payload populates the form inputs with a subtle `"OBD-II Verified"` label and links `obd_upload_id` when `POST /api/evaluations` is submitted.

---

## 4. Workflow 3: Core Battery Diagnosis & External Context Enrichment

### Input Validation Rules (Client-Side Mirror of Zod/Pydantic)
| Field | Allowed Range | Inline Error Message |
| :--- | :--- | :--- |
| `nominal_capacity_kwh` | `15.0 – 220.0` | `Enter a valid pack capacity between 15 and 220 kWh.` |
| `odometer_km` | `0 – 1,500,000` | `Odometer must be 0 km or greater.` |
| `age_months` | `0 – 360` | `Vehicle age must be between 0 and 360 months.` |
| `dc_fast_charge_ratio` | `0.00 – 1.00` (UI: `0% – 100%`) | `DC fast-charge share must be between 0% and 100%.` |
| `avg_ambient_temp_c` | `-40.0 – 60.0` | `Ambient temperature must be within -40°C to +60°C.` |
| `avg_depth_of_discharge` | `0.05 – 1.00` (UI: `5% – 100%`) | `Average Depth of Discharge must be between 5% and 100%.` |

### Execution & Error Recovery
- **Loading State**: Skeleton placeholders matching exact dimensions of the SoH gauge, Verdict card, and SHAP rows (layout shift $\le 2\text{px}$).
- **Partial External Degradation**: If Open-Meteo or Open Charge Map times out, the SoH diagnosis still completes normally; the External Context strip shows `"Live weather unavailable — using manual ambient temperature"` with a `Retry Context Fetch` button.
- **ML Service Failure (`502`)**: Displays an actionable recovery banner (`"Diagnostic ML service temporarily unreachable"`) with a `Retry Evaluation` button without clearing user form inputs.

---

## 5. Workflow 4: Interactive Physics-ML Range Simulator

1. **Pre-Seeded Context**: Upon evaluation completion, the Range Simulator initializes using the vehicle's `usable_capacity_kwh`, `factory_claimed_range_km`, `base_wh_per_km`, and live Open-Meteo `current_temp_c`.
2. **Quick Scenario Chips**: Clicking any of the 4 benchmark buttons (*City Commute 21°C*, *Highway Cruise 110 km/h*, *Extreme Summer 38°C*, *Sub-Zero Winter -7°C*) snaps all 4 controls immediately and fires `POST /api/range/simulate`.
3. **Live Scrubbers (150ms Debounce)**:
   - Ambient Temperature slider (`-20°C` to `+45°C`, `1°C` step)
   - Cabin HVAC toggle (`Off` / `Active`)
   - Highway vs. City Split slider (`0% City` to `100% Highway`, `5%` step)
   - Vehicle Payload slider (`0 kg` to `500 kg`, `25 kg` step)
   - Previous in-flight requests are canceled via `AbortController` so rapid dragging never renders stale responses out of order.
4. **Charger Grid Adequacy Cross-Check**:
   - Compares `simulated_range_km` against local Open Charge Map DC fast charger density within `25 km` (e.g., `"29 DC fast chargers (up to 250 kW) within 25 km — safe margin for 242 km winter range"`).
5. **Save Snapshot**: Optional `"Save Scenario"` button persists the current slider configuration to `range_simulations` (`save_snapshot: true`) so it appears in the printable inspection report.

---

## 6. Workflow 5: Saved Evaluation History & 3-Vehicle Side-by-Side Comparison

### 6.1 Evaluation History Ledger (`History` View)
- **Table Columns**: `Vehicle` · `Location` · `Odometer / Age` · `SoH %` · `RUL Cycles` · `Top SHAP Driver` · `Verdict` · `Buffer USD` · `Actions`.
- **Controls**:
  - Live search bar (debounced `250 ms` against `vehicle_label` and `location_label`).
  - Segmented Verdict Filter buttons: `All`, `Buy`, `Negotiate`, `Avoid`.
  - Row checkbox for adding/removing vehicle from the Comparison Tray (`max 3`).
  - Row actions: `Open Report`, `Print PDF`, `Delete` (with inline confirmation prompt, never `window.confirm`).
- **Empty State**: If no evaluations match or ledger is empty, displays a clear message (`"No saved evaluations yet"`) with a primary `"Run First Evaluation"` button returning to Diagnostics.

### 6.2 Multi-Vehicle Comparison Matrix (`Compare` View)
- **Selection Guard**: Sticky bottom comparison tray (hidden when `0` selected; shows selected vehicle names + `"Compare Selected (N/3)"` button enabled when `N >= 2`).
- **Matrix Rows (`GET /api/evaluations/compare`)**:
  1. Predicted SoH % & Usable Capacity (kWh) — highlights highest SoH cell.
  2. Remaining Useful Life (cycles to 70% SoH).
  3. Buyer Verdict & Recommended Capital Buffer (USD) — highlights lowest risk/buffer.
  4. Asking Price vs. Risk-Adjusted Value (if `asking_price_usd` provided).
  5. Primary Degradation Driver (top attribution factor & `%`, base model + stress terms).
  6. Simulated Real-World Range across 3 standardized conditions (`City 21°C`, `Highway 110 km/h`, `Winter -7°C`).

---

## 7. Workflow 6: Printable / PDF Buyer Inspection Report Export

1. **Trigger**: Clicking **Export Report** in the Top Bar (or `Print PDF` from History) opens/scrolls to the formatted Inspection Summary and invokes `window.print()`.
2. **Pre-Print Readiness Checklist**:
   - Ensures all Recharts SVG charts finish layout (`isAnimationActive={false}` in print mirror container so PDF charts never freeze mid-animation).
   - Includes any user-saved Range Simulation snapshots from Workflow 4.
3. **Report Sections Included in Print Output**:
   - **Header Block**: VoltCheck AI Inspection Certificate, Report ID, Inspection Date, Vehicle Label, Odometer, Location.
   - **Executive Verdict Box**: Buy / Negotiate / Avoid verdict, Predicted SoH %, Usable kWh vs. Nominal kWh, RUL Cycles, Recommended USD Capital Buffer, and Rationale.
   - **Degradation Driver Table**: Base-model plus stress-adjustment breakdown (`Factor Parameter`, `Evaluated Input`, `Relative Impact %`, `Attributed SoH Loss`, `Directional Effect`), with the same estimate notice as the dashboard.
   - **Real-World Range Impact Table**: Factory Claimed vs. City, Highway, Summer, and Winter simulated ranges + local Open Charge Map summary.
   - **8-Year Degradation Curve**: Crisp high-contrast light-mode SVG curve showing the vehicle's position against Gentle, Mixed, and Heavy DCFC benchmarks.
   - **Buyer/Seller Note & Disclaimer**: Estimate notice, real-data base model (3,022 certificates), bounded stress adjustments and physics range model.
