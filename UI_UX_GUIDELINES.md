# VoltCheck AI — UI/UX Design Guidelines

**Theme Direction**: Dark Automotive Cockpit Instrument  
**Target Viewport**: `1440px` desktop baseline (responsive down to `375px` mobile + `@media print` report mode)  
**Framework**: React 19 + Tailwind CSS v4 (`@import "tailwindcss";`) + Recharts + Lucide Icons  

---

## 1. Visual Identity & Aesthetic Principles

VoltCheck AI's interface evokes **automotive instrument-cluster precision and electrochemical laboratory authority**. Every panel must read like a calibrated diagnostic console—high contrast, mathematically aligned, and free of decorative clutter.

### 1.1 60-30-10 Color System & CSS Theme Tokens

```css
@import "tailwindcss";

:root {
  /* 60% Dominant Cockpit Canvas */
  --bg-obsidian: #07090E;
  --bg-instrument: #0B0E17;

  /* 30% Structural Panels & Hairline Grids */
  --surface-panel: #111827;
  --surface-elevated: #161F30;
  --border-hairline: #1E293B;
  --border-subtle: #334155;

  /* Typography */
  --text-primary: #F8FAFC;
  --text-secondary: #94A3B8;
  --text-muted: #64748B;

  /* 10% Calibrated Telemetry Accent */
  --accent-cyan: #06B6D4;
  --accent-cyan-hover: #22D3EE;

  /* Semantic Verdict & Health States (Always paired with explicit text + glyph) */
  --status-buy: #10B981;
  --status-negotiate: #F59E0B;
  --status-avoid: #EF4444;
}
```

### 1.2 Non-Hue-Only State Signaling
Never communicate battery health or buyer verdicts using color alone (critical for color-vision deficiency):
- **Buy Verdict**: `#10B981` + CheckCircle glyph + `"Buy — Nominal Pack Health"`
- **Negotiate Verdict**: `#F59E0B` + AlertTriangle glyph + `"Negotiate — Accelerated Wear"`
- **Avoid Verdict**: `#EF4444` + XOctagon glyph + `"Avoid — Below 80% EoL Threshold"`

---

## 2. Typography & Tabular Discipline (2 + 1 Font Rule)

| Role | Font Family | Weights | Sizing & Rules |
| :--- | :--- | :--- | :--- |
| **Display & Cockpit Headers** | `Chakra Petch` | `600` (SemiBold), `700` (Bold) | Hero/Primary Gauge: `32px–48px`; Section Titles: `18px–22px`; apply `text-wrap: balance` and `+0.01em` optical tracking on dark surfaces. |
| **Body & Interactive Controls** | `DM Sans` | `400` (Regular), `500` (Medium) | Body prose: `14px–15px` (`leading-relaxed`); Form labels: `13px`; Plain human-readable verbs (`Run Evaluation`, `Upload OBD-II Log`, `Export PDF`). |
| **Telemetry & Numeric Data** | `JetBrains Mono` | `500`, `600` | Enforce `font-variant-numeric: tabular-nums` (`font-mono tabular-nums`) on **all** SoH %, kWh, km, Wh/km, cycles, °C, USD buffers, and timestamps so values never jitter during slider scrubs. |

### Metric Display Hierarchy
```text
STATE OF HEALTH (SOH)           <- text-xs tracking-wider text-slate-400 (Sentence/Title Case, no shouting)
88.4 %                          <- text-4xl font-mono font-bold tabular-nums text-slate-50 + unit text-sm text-slate-400
66.3 / 75.0 kWh usable          <- text-xs font-mono text-slate-400
```

---

## 3. Structural Layout & Top Bar Contract

### 3.1 Single-Row Three-Zone Top Bar
Strictly three horizontal zones separated by `gap-8` (`height: 60px`):
1. **Brand Zone**: Single-line wordmark `VoltCheck AI` (`whitespace-nowrap shrink-0`, no attached badges or subtext).
2. **Navigation Zone**: 4 concise single-line text links (`Diagnostics`, `Range Lab`, `History`, `Compare`) with subtle underline hover states.
3. **Primary Action Zone**: Single primary CTA button (`Export Report` or `New Evaluation`, `whitespace-nowrap shrink-0`).

### 3.2 Asymmetric Split Console (Desktop `1440px`)
```text
┌────────────────────────────────────────────────────────────────────────────┐
│ VoltCheck AI          Diagnostics · Range Lab · History · Compare   [Export]│
├──────────────────────┬─────────────────────────────────────────────────────┤
│ LEFT PARAMETER RAIL  │ MAIN COCKPIT STAGE (flex-1)                         │
│ (340px fixed width)  │                                                     │
│                      │ ┌───────────────────────┐ ┌───────────────────────┐ │
│ • Quick EV Presets   │ │ SoH Arc Gauge (88.4%) │ │ Buyer Verdict &       │ │
│ • OBD-II Dropzone    │ │ + RUL Cycles (850)    │ │ Capital Buffer ($1200)│ │
│ • Telemetry Inputs   │ └───────────────────────┘ └───────────────────────┘ │
│   - Nominal kWh      │ ┌─────────────────────────────────────────────────┐ │
│   - Odometer km      │ │ Degradation Attribution Bars                    │ │
│   - Age (months)     │ └─────────────────────────────────────────────────┘ │
│   - DCFC Ratio       │ ┌─────────────────────────────────────────────────┐ │
│   - Avg Temp / DoD   │ │ 8-Year Degradation Trajectory vs Fleet Baselines  │ │
│   - City / Coords    │ └─────────────────────────────────────────────────┘ │
│                      │ ┌─────────────────────────────────────────────────┐ │
│ [Run Evaluation]     │ │ Interactive Physics-ML Range Simulator & Grid   │ │
│                      │ └─────────────────────────────────────────────────┘ │
└──────────────────────┴─────────────────────────────────────────────────────┘
```

### 3.3 Spatial Math & Elevation Rules
- **Single-Elevation Depth**: All panels sit directly on `--bg-obsidian` using `--surface-panel` (`#111827`) and a crisp `1px solid #1E293B` hairline border. **Never** nest bordered rounded cards inside other bordered cards; separate internal sections using whitespace (`gap-6`, `p-6`) and `1px` horizontal hairline dividers.
- **Outer >= Inner Padding**: Panel outer padding (`24px`) must always equal or exceed inner element gaps (`16px`–`20px`).
- **Button Proportions**: Horizontal padding $\approx 2\times$ vertical padding (`px-4 py-2`), minimum touch target `40px` (`44px` on mobile).

---

## 4. Visual Restraint & Anti-Slop Discipline

1. **Zero-Pill Metadata**: Render metadata (`2021 · NCA · 75.0 kWh · 68,000 km`) as unboxed text separated by `·` or `/`. Reserve pill-like segments strictly for interactive filter/tab buttons (`All` / `Buy` / `Negotiate` / `Avoid`).
2. **No Thick Left Accent Borders**: Prohibit `border-l-4` or `border-l-2` colored callout stripes on verdict boxes or cards.
3. **No Mechanical Code-Comment Headers**: Never prefix headers with `// 01_DIAGNOSTICS` or `>_ TELEMETRY`. Use clean editorial titles (`Battery Health Diagnosis`, `Degradation Attribution`).
4. **No Ornamental Pulsing Dots or Telemetry Tickers**: Do not place glowing/pulsing green dots next to titles or render fake latency/engine status footers.
5. **No Unsolicited Neon Glow**: Use `--accent-cyan` (`#06B6D4`) strictly for active chart series, slider thumbs, focus rings, and primary CTAs—avoid heavy `box-shadow` neon blooms.

---

## 5. Data Visualization Specifications

### 5.1 Chart 1: Primary SoH Radial Cockpit Arc Gauge
- **Geometry**: `240°` sweeping semi-radial SVG arc (`stroke-width: 14px`, rounded caps).
- **Track**: `#1E293B` background arc with a crisp hairline tick mark at `80.0%` labeled `80% EoL Floor`.
- **Center Readout**: Large `40px` tabular `JetBrains Mono` SoH percentage + `kWh usable / nominal` sub-label.
- **Color Coding**: `#10B981` ($\ge 88\%$), `#F59E0B` ($80\text{–}87.9\%$), `#EF4444` ($< 80\%$).

### 5.2 Chart 2: Degradation Factor Attribution Horizontal Bars (base model + stress terms)
- Horizontal stacked/ranked bar chart ordered by `relative_impact_pct` descending.
- Each row shows: `Factor Label` (`DC Fast Charge Ratio`), `Evaluated Input` (`68% sessions`), proportional bar in `#06B6D4` / `#F59E0B` / `#EF4444` depending on severity, and right-aligned tabular `-7.11% SoH (38.2%)`.

### 5.3 Chart 3: 8-Year SoH Degradation Trajectory
- **Type**: Multi-series SVG/Recharts LineChart (`X`: Equivalent Cycles `0` to `2,000` / Years `0` to `8`; `Y`: SoH `60%` to `100%`).
- **Series Distinction**:
  - *Gentle AC Reference*: Dashed Emerald (`#10B981`, `strokeDasharray="4 4"`)
  - *Mixed Charging Reference*: Dashed Slate (`#94A3B8`, `strokeDasharray="4 4"`)
  - *Heavy DCFC & Heat Reference*: Dashed Rose (`#EF4444`, `strokeDasharray="4 4"`)
  - *Evaluated Vehicle Trajectory*: Solid Cyan (`#06B6D4`, `strokeWidth={2.5}`) with highlighted current-age marker dot.
- **Reference Line**: Horizontal hairline at `80.0%` labeled `Automotive End-of-First-Life (80%)`.
- **Interactive Crosshair**: Snaps to cycle intervals (`250, 500, 750, 1000, 1500, 2000`) displaying exact tabular values in a dark `#161F30` tooltip.

### 5.4 Chart 4: Real-World Range Scenario & Penalty Breakdown
- Grouped horizontal comparison bars contrasting `Factory Claimed (480 km)` against `City 21°C`, `Highway 110 km/h`, `Summer 38°C`, `Winter -7°C`, and the user's `Live Simulated Range`.
- Decomposed penalty strip beneath showing exact `Temperature (-km)`, `HVAC (-km)`, and `Aerodynamic Speed (-km)` impacts in `tabular-nums`.

---

## 6. Motion, Responsiveness & Print Inspection Mode

### 6.1 Motion & Latency Budgets
- **Interaction Response**: Hover/focus/button press transitions settle in `150ms` (`cubic-bezier(0.16, 1, 0.3, 1)`).
- **Compositor-Only**: Animate only `transform` and `opacity` (e.g., panel reveal, drawer transitions); never animate layout geometry during slider drags.
- **Reduced Motion**: Respect `@media (prefers-reduced-motion: reduce)` by disabling arc sweep animations and transitions.

### 6.2 Mobile & Tablet Breakpoints (`< 1024px`)
- Left `340px` parameter rail collapses into a clean top collapsible accordion or tabbed drawer (`Inputs` | `Diagnosis` | `Range Lab`).
- Aggregate height of sticky mobile header/action bars must never exceed `15%` of viewport height.

### 6.3 `@media print` Buyer Inspection Report Stylesheet
When the user triggers **Export Report / Print PDF**, print CSS automatically transforms the cockpit into a clean, ink-efficient dealership-grade inspection certificate:
- Force background `#FFFFFF` and body text `#0F172A`; override dark panel backgrounds with `1px solid #CBD5E1` borders.
- Hide interactive controls (`<header>` nav links, parameter input rail, range sliders, delete/bookmark buttons).
- Render a dedicated **Print Report Header** (VoltCheck AI wordmark, Evaluation UUID, timestamp, vehicle label, location) and a **Buyer & Seller Sign-Off Footer**.
- Enforce `break-inside: avoid` on the Verdict Card, SHAP Attribution Table, and Degradation Trajectory Chart so pages never split mid-visual.
