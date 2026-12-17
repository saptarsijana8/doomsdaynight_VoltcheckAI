"""Build the revised VoltCheck AI hackathon proposal PDF (v2, real-data aligned)."""
from pathlib import Path

from PIL import Image as PILImage
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    Image,
    KeepTogether,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "VoltCheck_AI_Proposal_Revised.pdf"
SHOTS = ROOT / "docs" / "screenshots"

NAVY = colors.HexColor("#0B1220")
CYAN = colors.HexColor("#0891B2")
SLATE = colors.HexColor("#334155")
MUTED = colors.HexColor("#64748B")
LIGHT = colors.HexColor("#F1F5F9")
AMBER = colors.HexColor("#B45309")
GREEN = colors.HexColor("#047857")
RED = colors.HexColor("#B91C1C")

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="CoverTitle", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=30, leading=34, textColor=NAVY, alignment=TA_LEFT, spaceAfter=8))
styles.add(ParagraphStyle(name="CoverSub", parent=styles["Normal"], fontName="Helvetica", fontSize=13, leading=18, textColor=SLATE, spaceAfter=14))
styles.add(ParagraphStyle(name="H1x", parent=styles["Heading1"], fontName="Helvetica-Bold", fontSize=17, leading=21, textColor=NAVY, spaceBefore=8, spaceAfter=8))
styles.add(ParagraphStyle(name="H2x", parent=styles["Heading2"], fontName="Helvetica-Bold", fontSize=12, leading=15, textColor=CYAN, spaceBefore=8, spaceAfter=4))
styles.add(ParagraphStyle(name="Bodyx", parent=styles["BodyText"], fontName="Helvetica", fontSize=9.6, leading=13.8, textColor=SLATE, spaceAfter=6))
styles.add(ParagraphStyle(name="Bulletx", parent=styles["BodyText"], fontName="Helvetica", fontSize=9.6, leading=13.6, textColor=SLATE, leftIndent=12, bulletIndent=2, spaceAfter=3))
styles.add(ParagraphStyle(name="Smallx", parent=styles["BodyText"], fontName="Helvetica", fontSize=8, leading=11, textColor=MUTED, spaceAfter=3))
styles.add(ParagraphStyle(name="Note", parent=styles["BodyText"], fontName="Helvetica", fontSize=9.2, leading=13.2, textColor=colors.HexColor("#78350F"), backColor=colors.HexColor("#FFFBEB"), borderColor=colors.HexColor("#FDE68A"), borderWidth=0.6, borderPadding=7, spaceBefore=5, spaceAfter=8))
styles.add(ParagraphStyle(name="Quote", parent=styles["BodyText"], fontName="Helvetica-Oblique", fontSize=10, leading=14, textColor=NAVY, leftIndent=8, borderColor=CYAN, borderWidth=0, spaceAfter=6))
styles.add(ParagraphStyle(name="KPIValue", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=17, leading=20, textColor=NAVY, alignment=TA_CENTER))
styles.add(ParagraphStyle(name="KPILabel", parent=styles["Normal"], fontName="Helvetica", fontSize=7.6, leading=10, textColor=MUTED, alignment=TA_CENTER))
styles.add(ParagraphStyle(name="Cell", parent=styles["Normal"], fontName="Helvetica", fontSize=8.4, leading=11, textColor=SLATE))
styles.add(ParagraphStyle(name="CellBold", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8.4, leading=11, textColor=NAVY))
styles.add(ParagraphStyle(name="CellHead", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8.2, leading=10.5, textColor=colors.white))


def P(text, style="Bodyx"):
    return Paragraph(text, styles[style])


def bullet(text):
    return Paragraph(text, styles["Bulletx"], bulletText="•")


def table(data, widths, align_right=None, header_bg=NAVY, zebra=True, font=8.4):
    rows = []
    for r_idx, row in enumerate(data):
        out_row = []
        for c_idx, cell in enumerate(row):
            if r_idx == 0:
                out_row.append(Paragraph(str(cell), styles["CellHead"]))
            else:
                st = "Cell"
                align = "RIGHT" if align_right and c_idx in align_right else "LEFT"
                out_row.append(Paragraph(str(cell), ParagraphStyle(name=f"c{r_idx}{c_idx}", parent=styles[st], alignment=1 if align == "CENTER" else (2 if align == "RIGHT" else 0))))
        rows.append(out_row)
    t = Table(rows, colWidths=widths, repeatRows=1, hAlign="LEFT")
    cmds = [
        ("BACKGROUND", (0, 0), (-1, 0), header_bg),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("LINEBELOW", (0, 0), (-1, -2), 0.35, colors.HexColor("#CBD5E1")),
        ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
    ]
    if zebra:
        for i in range(1, len(rows)):
            if i % 2 == 0:
                cmds.append(("BACKGROUND", (0, i), (-1, i), colors.HexColor("#F8FAFC")))
    t.setStyle(TableStyle(cmds))
    return t


def image_flow(path, width_mm=170):
    w_px, h_px = PILImage.open(path).size
    width = width_mm * mm
    return Image(str(path), width=width, height=width * h_px / w_px)


class ProposalDoc(BaseDocTemplate):
    def __init__(self, filename):
        super().__init__(
            filename,
            pagesize=A4,
            leftMargin=18 * mm,
            rightMargin=18 * mm,
            topMargin=18 * mm,
            bottomMargin=16 * mm,
            title="VoltCheck AI - Hackathon Proposal (Revised)",
            author="VoltCheck AI Team",
        )
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height, id="normal")
        self.addPageTemplates([PageTemplate(id="main", frames=frame, onPage=self._decorate)])

    def _decorate(self, canv, doc):
        canv.saveState()
        w, h = A4
        canv.setFillColor(NAVY)
        canv.rect(0, h - 9 * mm, w, 9 * mm, stroke=0, fill=1)
        canv.setFillColor(colors.white)
        canv.setFont("Helvetica-Bold", 8)
        canv.drawString(18 * mm, h - 6 * mm, "VOLTCHECK AI  |  Revised Hackathon Proposal  |  Real-Data Edition v2.0")
        canv.setFillColor(MUTED)
        canv.setFont("Helvetica", 8)
        canv.drawRightString(w - 18 * mm, 9 * mm, f"Page {doc.page}")
        canv.drawString(18 * mm, 9 * mm, "Estimate, not a capacity measurement. Limits are stated in this document.")
        canv.restoreState()


def build():
    doc = ProposalDoc(str(OUT))
    story = []

    # Cover
    story.append(Spacer(1, 10 * mm))
    story.append(P("VOLTCHECK AI", "CoverTitle"))
    story.append(P("Used EV Battery Health &amp; Real-World Range Estimator", "CoverSub"))
    story.append(P("Hackathon Proposal - Revised for Real-Data Validation<br/>Doomsnight 2026 · Tier 2: Intermediate · Version 2.0", "Smallx"))
    story.append(Spacer(1, 5 * mm))

    kpi = [
        ["3,022", "95", "2.78 pp", "1.83 pp", "0.44"],
        ["real used-EV certificates", "vehicle models covered", "RMSE (5-fold by car)", "MAE (5-fold by car)", "R² (field baseline)"],
    ]
    kt = Table(
        [
            [P(kpi[0][i], "KPIValue") for i in range(5)],
            [P(kpi[1][i], "KPILabel") for i in range(5)],
        ],
        colWidths=[34 * mm] * 5,
        hAlign="LEFT",
    )
    kt.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), LIGHT),
        ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#E2E8F0")),
        ("TOPPADDING", (0, 0), (-1, 0), 10),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
        ("TOPPADDING", (0, 1), (-1, 1), 0),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 9),
    ]))
    story.append(kt)
    story.append(Spacer(1, 7 * mm))

    story.append(P("<b>One-line pitch.</b> VoltCheck AI estimates battery health and real-world range for pre-owned EVs, then turns the estimate into an explainable buyer report. The base model is trained on real used-EV battery certificates. The system states its error, its limits and what it does not know."))
    story.append(P("<b>Positioning rule.</b> VoltCheck AI is a screening estimate. It is not a capacity measurement and not a replacement for a live BMS/OBD reading or a physical battery test. This rule is shown in the app, the printable report and every data document.", "Note"))

    story.append(P("Revision summary: what changed after judge review", "H2x"))
    story.append(table(
        [
            ["Earlier issue", "What changed in this version"],
            ["Serving model learned synthetic data", "Replaced with a real-data LightGBM model trained on 3,022 used-EV certificates. No synthetic training data is served."],
            ["High metrics came from re-learning a formula", "Headline metrics now come from grouped-by-car 5-fold validation on real certificates. The original stretch target is shown as NOT MET."],
            ["Only NASA lab data was included", "NASA is kept as a separate leave-one-cell-out cycle/temperature check. It is not mixed into the pack model."],
            ["App silently used a formula fallback", "Model files are included, so the FastAPI + TreeSHAP path runs by default. The fallback is clearly labelled if it is used."],
            ["Dataset claims (CALCE, fleet) were not backed by files", "Those claims are removed. CALCE and fleet data are explicitly listed as not included and not used."],
            ["'True SoH' overclaim", "All copy now says 'estimated SoH'. Error and unseen-model error are shown in the UI and report."],
            ["No tests, demo guide or screenshots", "Added 6 Python tests, 3 parser tests, a demo script, a validation report, data-source notes and two app screenshots."],
        ],
        widths=[58 * mm, 112 * mm],
    ))
    story.append(PageBreak())

    # 1. Problem
    story.append(P("1. Problem and Product", "H1x"))
    story.append(P("Used-EV buyers face a transparency gap. Dashboard range is often based on ideal factory conditions. Battery health depends on mileage, age, charging habits and climate. A weak pack can create a large replacement cost after purchase. Most sellers do not provide a recent independent battery certificate.", "Bodyx"))
    story.append(P("VoltCheck AI gives a buyer a fast first screen before travel or negotiation. The user picks a preset or enters vehicle data, optionally uploads an OBD-II log, and gets an estimated State of Health (SoH), usable energy, projected remaining cycles, a Buy / Negotiate / Avoid verdict, a reserve buffer and a range simulation under real weather conditions.", "Bodyx"))
    story.append(P("Target users and core value", "H2x"))
    story.append(bullet("<b>Private buyer:</b> screen a car remotely, test winter range and see the likely negotiation room."))
    story.append(bullet("<b>Dealer or fleet inspector:</b> standardise a first-pass check, save results and compare 2-3 cars side by side."))
    story.append(bullet("<b>Explainability:</b> show the mileage/model baseline separately from bounded stress adjustments, so the user can see what is data-driven and what is an assumption."))
    story.append(bullet("<b>Actionable output:</b> printable inspection report with the estimate notice, error range and scenario table."))

    story.append(P("2. Data Sources", "H1x"))
    story.append(table(
        [
            ["Dataset", "Use in this project", "Size", "Licence / credit"],
            ["Used EV Battery Health Q4 2026 single-car certificates", "Serving base model (mileage + vehicle model)", "3,022 cars, 95 models", "CC BY 4.0. Credit: Used EV Battery Health (usedevbatteryhealth.com)"],
            ["NASA PCoE lithium-ion aging data", "Separate lab cycle/temperature check only", "34 cells; 22 comparable cells (1,743 rows)", "NASA open data; cite NASA PCoE"],
            ["CALCE and real-world fleet telemetry", "Not included and not used", "-", "Listed as future work only"],
            ["Synthetic pack data", "Removed", "-", "Not generated, not served"],
        ],
        widths=[47 * mm, 44 * mm, 34 * mm, 45 * mm],
    ))
    story.append(Spacer(1, 3 * mm))
    story.append(P("The certificate dataset records certified or measured SoH and mileage for each car, plus the test method and source link. It does not publish per-car age, DC fast-charge share, climate history or depth of discharge for most cars. This limit drives the model design in the next section.", "Bodyx"))
    story.append(PageBreak())

    # 3. Model
    story.append(P("3. AI/ML Approach", "H1x"))
    story.append(P("The model has two explicitly separated layers.", "Bodyx"))
    story.append(P("Layer 1 - Real-data base model (validated)", "H2x"))
    story.append(bullet("<b>Model:</b> LightGBM regressor, selected as the lowest-RMSE explainable tree model. XGBoost is the runner-up."))
    story.append(bullet("<b>Target:</b> certified or measured SoH % for each car."))
    story.append(bullet("<b>Features:</b> mileage, sqrt(mileage) and a vehicle-model offset. The offset is the median residual for that model, learned only from the training fold (minimum 5 cars, clipped to ±4 pp)."))
    story.append(bullet("<b>Validation:</b> shuffled 5-fold cross-validation by car. Each row is a different vehicle. A stricter leave-model-out check is also reported for unseen models."))
    story.append(bullet("<b>Explainability:</b> TreeSHAP values are computed for the base model and returned by the ML service. The driver table combines the base-model loss with the stress terms."))
    story.append(P("Layer 2 - Transparent stress adjustments (not validated per car)", "H2x"))
    story.append(P("The base estimate is adjusted by bounded terms, clipped to [-6.0, +0.8] percentage points: DC fast-charge share above 25%, ambient heat above 22°C and cold below 5°C, depth of discharge above 60%, calendar age above the expected age for the mileage (odometer / 1250 months), and a chemistry multiplier for LFP and NCA. These terms are visible in code and in the response. They are not claimed as validated on the certificate dataset.", "Bodyx"))
    story.append(P("Why not a single end-to-end pack model on all inputs? The certificate dataset has no per-car labels for those inputs. Training a model on invented labels would recreate the synthetic-data problem. The hybrid design keeps the validated part real and labels the rest as an assumption.", "Bodyx"))

    story.append(P("4. Validation Results", "H1x"))
    story.append(P("Real used-EV pack track - 5-fold cross-validation by car", "H2x"))
    story.append(table(
        [
            ["Model", "RMSE (pp SoH)", "MAE (pp SoH)", "R²", "Skill vs naive", "Field gate"],
            ["LightGBM (served)", "2.777", "1.832", "0.4375", "25.0%", "PASS"],
            ["XGBoost", "2.783", "1.843", "0.4350", "24.9%", "PASS"],
            ["SVR_RBF", "2.793", "1.779", "0.4310", "24.6%", "PASS"],
            ["RandomForest", "2.810", "1.857", "0.4241", "24.1%", "PASS"],
        ],
        widths=[42 * mm, 28 * mm, 28 * mm, 20 * mm, 27 * mm, 25 * mm],
        align_right={1, 2, 3, 4, 5},
    ))
    story.append(Spacer(1, 2 * mm))
    story.append(P("Field tolerance gate (declared before results): RMSE ≤ 3.5 pp, MAE ≤ 3.0 pp, R² ≥ 0.25, skill vs naive ≥ 10%. Naive baseline RMSE is 3.704 pp. Original stretch target (RMSE &lt; 1.5, R² &gt; 0.94): <b>NOT MET</b>.", "Smallx"))
    story.append(P("Stricter check: unseen vehicle model (leave-model-out)", "H2x"))
    story.append(table(
        [
            ["Model", "RMSE (pp)", "MAE (pp)", "R²", "Skill vs naive"],
            ["LightGBM", "3.382", "2.405", "0.166", "9.1%"],
        ],
        widths=[42 * mm, 28 * mm, 28 * mm, 20 * mm, 27 * mm],
        align_right={1, 2, 3, 4},
    ))
    story.append(Spacer(1, 2 * mm))
    story.append(P("When a vehicle model is not in training, the model offset is set to 0. This table is the honest number for a new model and is shown in the app.", "Smallx"))
    story.append(P("Supporting NASA lab-cell check (leave-one-cell-out)", "H2x"))
    story.append(table(
        [
            ["Model", "RMSE (pp SoH)", "MAE (pp SoH)", "R²", "Skill vs naive"],
            ["SVR_RBF", "7.040", "5.005", "0.4654", "28.9%"],
            ["RandomForest", "7.186", "5.013", "0.4430", "27.4%"],
            ["XGBoost", "7.236", "4.948", "0.4351", "26.9%"],
            ["LightGBM", "7.240", "4.970", "0.4345", "26.9%"],
        ],
        widths=[42 * mm, 28 * mm, 28 * mm, 20 * mm, 27 * mm],
        align_right={1, 2, 3, 4},
    ))
    story.append(Spacer(1, 2 * mm))
    story.append(P("NASA cells test cycle/temperature direction on unseen cells only. They are not mixed into the serving model. EIS resistances worsen unseen-cell RMSE (7.04 to 10.90), so they are excluded as a cell fingerprint.", "Smallx"))
    story.append(PageBreak())

    # 5. Architecture
    story.append(P("5. Product and Architecture", "H1x"))
    story.append(P("Three layers, one clear fallback path:", "Bodyx"))
    story.append(table(
        [
            ["Layer", "Main parts", "Responsibility"],
            ["Presentation", "React 19, TypeScript, Vite, Tailwind, Recharts", "Presets, OBD upload, gauge, verdict, drivers, range simulator, history, compare, print report, benchmark modal."],
            ["Gateway", "Node.js, Express, Zod, PostgreSQL", "Validation, rate limit, static preset fallback, parallel weather/charger lookup, ML bridge, verdict rationale merge, saved reports."],
            ["ML service", "Python, FastAPI, LightGBM/XGBoost, TreeSHAP", "Base SoH from real certificates, stress adjustments, driver shares, projected cycles, physics range model."],
            ["External", "Open-Meteo, Open Charge Map", "Weather and charger context. Both have graceful fallbacks and never block the diagnosis."],
        ],
        widths=[28 * mm, 48 * mm, 94 * mm],
    ))
    story.append(Spacer(1, 3 * mm))
    story.append(P("What runs without PostgreSQL?", "H2x"))
    story.append(P("The server starts without a database. Presets fall back to static data, so the default preview, range simulator, benchmark modal and report export all work for a demo. Google sign-in, saved history, compare, delete and persistence still need PostgreSQL.", "Bodyx"))
    story.append(P("Security and reliability", "H2x"))
    story.append(bullet("Zod validation in Express and Pydantic validation in FastAPI. Rate limit of 90 requests per minute per IP on /api routes."))
    story.append(bullet("OBD uploads: 5 MB limit, CSV/JSON only, RFC-4180 parsing, formula-prefix sanitisation, no eval."))
    story.append(bullet("Parameterized SQL through pg and Drizzle. Secrets stay server-side. Firebase client config contains no server secret."))
    story.append(bullet("Model files are shipped in ml-service/artifacts. If the ML service is down, the gateway uses a fallback labelled voltcheck-formula-fallback-v2.0.0."))

    story.append(P("6. Practical Application and Demo Flow", "H1x"))
    story.append(P("A 2-3 minute judge demo is documented in DEMO_SCRIPT.md.", "Bodyx"))
    story.append(bullet("<b>0:00-0:25 Product:</b> show the default heavy-use Nissan LEAF preset: 85.0% estimated SoH, 52.7 kWh usable, Negotiate, $2,100 reserve."))
    story.append(bullet("<b>0:25-1:05 Healthy car:</b> switch to the Tesla Model 3 preset: about 91.6% SoH, Buy verdict, driver table."))
    story.append(bullet("<b>1:05-1:35 Range:</b> switch City 21°C to Sub-Zero Winter -7°C. Show range drop and penalty split."))
    story.append(bullet("<b>1:35-2:20 Validation:</b> open Model Benchmark. Show real table, unseen-model check and stretch target marked NOT MET."))
    story.append(bullet("<b>2:20-2:50 OBD and report:</b> load the sample OBD log, show parsed features, then Export Report."))
    story.append(PageBreak())

    # Screenshots
    story.append(P("7. Demonstration Screenshots", "H1x"))
    story.append(P("Captured from the running app with the FastAPI ML service on port 8000 and PostgreSQL offline. The app used the static preset fallback.", "Smallx"))
    story.append(image_flow(SHOTS / "dashboard.png", width_mm=168))
    story.append(PageBreak())
    story.append(P("Model Benchmark modal", "H2x"))
    story.append(P("The modal shows the real-data validation, field gate, original stretch target status, serving-model scope, unseen-model check and the separate NASA lab check.", "Smallx"))
    story.append(image_flow(SHOTS / "benchmark-modal.png", width_mm=168))
    story.append(PageBreak())

    # Limits and roadmap
    story.append(P("8. Limits and Next Steps", "H1x"))
    story.append(P("Limits we state openly", "H2x"))
    story.append(bullet("Stress adjustments (age, DC share, temperature, depth of discharge) are not validated per car because the certificate dataset does not publish those fields."))
    story.append(bullet("Most certificates are 90-100% SoH, so the target spread is narrow. R² is 0.44, not 0.94."))
    story.append(bullet("Unseen vehicle models have higher error (RMSE 3.38 pp) and no model-specific offset."))
    story.append(bullet("Projected remaining cycles use a heuristic, not a separately trained RUL model."))
    story.append(bullet("The range model is a deterministic physics formula and is not calibrated against real trip data."))
    story.append(bullet("Test methods differ across certificates (independent test, BMS certificate, owner report, capacity test). Method is not a model feature."))
    story.append(P("Roadmap", "H2x"))
    story.append(bullet("<b>Next data step:</b> collect per-car age, DC share, climate and depth of discharge with SoH labels, so the stress layer can be learned and validated."))
    story.append(bullet("<b>RUL:</b> train a separate survival or cycle-to-threshold model once longitudinal records are available."))
    story.append(bullet("<b>Range:</b> calibrate the physics factors with real trip logs and local weather."))
    story.append(bullet("<b>Verification:</b> add PostgreSQL integration tests and a live demo deployment with authorized Firebase domain."))

    story.append(P("9. Reproduce and Verify", "H1x"))
    story.append(P("Run the model benchmark:", "Bodyx"))
    story.append(P("<font name='Courier'>cd ml-service &amp;&amp; pip install -r requirements.txt &amp;&amp; python train_benchmark.py --data-dir ./data --strict-real-data</font>", "Smallx"))
    story.append(P("Run the app without PostgreSQL:", "Bodyx"))
    story.append(P("<font name='Courier'>cd ml-service &amp;&amp; uvicorn app:app --port 8000</font><br/><font name='Courier'>ML_SERVICE_URL=http://127.0.0.1:8000 npm run dev</font>", "Smallx"))
    story.append(P("Run checks:", "Bodyx"))
    story.append(P("<font name='Courier'>npm run lint &amp;&amp; npm run test &amp;&amp; npm run build</font><br/><font name='Courier'>cd ml-service &amp;&amp; pip install -r requirements-dev.txt &amp;&amp; pytest -q</font>", "Smallx"))
    story.append(Spacer(1, 3 * mm))
    story.append(P("Verification performed for this revision: 6 Python tests passed, 3 Node parser tests passed, TypeScript check passed, Vite build passed, and the live preview was checked with FastAPI running and PostgreSQL offline. Sign-in, saved history and compare were not tested with a live PostgreSQL instance.", "Smallx"))
    story.append(Spacer(1, 4 * mm))
    story.append(P("<b>Required credit:</b> Used EV Battery Health (2026). Used EV battery health dataset, Q4 2026 edition: published single-car battery certificates. usedevbatteryhealth.com/data/used-ev-battery-health-dataset-q4-2026/. Compilation licence CC BY 4.0. NASA PCoE Battery Data Set is cited for the lab check.", "Smallx"))

    doc.build(story)
    print("Wrote", OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    build()
