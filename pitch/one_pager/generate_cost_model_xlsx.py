#!/usr/bin/env python3
"""Generate pitch/LandfallIncidentCostModel.xlsx, the parameterized calculator
behind pitch/INCIDENT_COST_MODEL.md.

Blue-text yellow-fill cells are inputs; every output is a live formula, so the
founder can plug in a prospect's real numbers.

Usage: python3 pitch/one_pager/generate_cost_model_xlsx.py
"""
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "pitch" / "LandfallIncidentCostModel.xlsx"

INPUT_FONT = Font(name="Arial", size=10, color="0000FF")
BOLD = Font(name="Arial", size=10, bold=True)
TITLE = Font(name="Arial", size=13, bold=True)
SECTION = Font(name="Arial", size=10, bold=True, color="04122E")
BODY = Font(name="Arial", size=10)
NOTE = Font(name="Arial", size=9, italic=True, color="555555")
YELLOW = PatternFill("solid", fgColor="FFFF00")
MONEY = "$#,##0;($#,##0);-"
PCT = "0%"

wb = Workbook()
ws = wb.active
ws.title = "Cost Model"
ws.column_dimensions["A"].width = 58
ws.column_dimensions["B"].width = 14
ws.column_dimensions["C"].width = 62

def put(cell, value, font=BODY, fmt=None, fill=None):
    c = ws[cell]
    c.value = value
    c.font = font
    if fmt:
        c.number_format = fmt
    if fill:
        c.fill = fill
    return c

put("A1", "Landfall: the cost of a fragmented incident", TITLE)
put("A2", "Blue cells on yellow are inputs: edit them. Everything else is a live "
          "formula. Companion narrative: pitch/INCIDENT_COST_MODEL.md.", NOTE)

# ---------------- Inputs ----------------
put("A4", "INPUTS", SECTION)
inputs = [
    ("A5",  "Responders per incident", 5, None,
     "Typical war-room crew for a serious incident."),
    ("A6",  "Average incident duration (minutes)", 90, None, ""),
    ("A7",  "Incidents per month (all severities worked as incidents)", 15, None, ""),
    ("A8",  "Fully loaded engineer cost ($/hour)", 120, MONEY,
     "~$240k/yr fully loaded. Set your own."),
    ("A9",  "Fully loaded manager cost ($/hour)", 150, MONEY, ""),
    ("A10", "Status interruptions per incident", 4, None,
     "Times an investigator is pulled out for status."),
    ("A11", "Minutes lost per status interruption", 28, None,
     "~5 min to answer + ~23 min to refocus (Gloria Mark, UC Irvine)."),
    ("A12", "Manager minutes chasing/relaying status per incident", 45, None, ""),
    ("A13", "Share of responder time lost to duplication + switching", 0.30, PCT,
     "Parallel private AI sessions duplicate hypotheses; each refocus ~23 min."),
    ("A14", "Postmortems written per month", 4, None, ""),
    ("A15", "Hours per postmortem", 4, None, ""),
    ("A16", "Share of postmortem spent reconstructing the timeline", 0.60, PCT,
     "The archaeology share, vs actual analysis."),
    ("A17", "Repeat-incident rate", 0.35, PCT,
     "Industry estimates 35-50% of incidents are repeats."),
    ("A18", "Time saved on a repeat incident with full prior context", 0.40, PCT, ""),
    ("A19", "Downtime cost ($/minute)", 2400, MONEY,
     "Mid-market avg ~$2,400/min; ITIC 2025 enterprise median ~$9,000/min."),
    ("A20", "Sev-1 (downtime-visible) incidents per month", 2, None, ""),
    ("A21", "MTTR minutes saved per sev-1 with one shared room", 10, None,
     "Conservative: one un-duplicated hypothesis or one uninterrupted investigator."),
]
for row, (cell, label, value, fmt, note) in enumerate(inputs):
    put(cell, label, BODY)
    b = "B" + cell[1:]
    put(b, value, INPUT_FONT, fmt, YELLOW)
    if note:
        put("C" + cell[1:], note, NOTE)

# ---------------- Tier 1 ----------------
put("A23", "TIER 1: ENGINEERING HOURS BURNED (per month)", SECTION)
put("A24", "1. Context switching + duplicated investigation", BODY)
put("B24", "=B5*B6*B13*(B8/60)*B7", BOLD, MONEY)
put("C24", "responders x duration x waste share x eng $/min x incidents", NOTE)

put("A25", "2. Manager status tax (investigator refocus + manager relay)", BODY)
put("B25", "=(B10*B11*(B8/60)+B12*(B9/60))*B7", BOLD, MONEY)
put("C25", "(interrupts x minutes lost x eng $/min + relay min x mgr $/min) x incidents", NOTE)

put("A26", "3. Postmortem archaeology (timeline reconstruction)", BODY)
put("B26", "=B14*B15*B16*B8", BOLD, MONEY)
put("C26", "postmortems x hours x archaeology share x eng $/hr", NOTE)

put("A27", "4. Missing-memory tax (repeat incidents restart from zero)", BODY)
put("B27", "=B17*B7*B5*B6*(B8/60)*B18", BOLD, MONEY)
put("C27", "repeat rate x incidents x responders x duration x eng $/min x speedup", NOTE)

put("A28", "Tier 1 total, per month", BOLD)
put("B28", "=SUM(B24:B27)", BOLD, MONEY)
put("A29", "Tier 1 total, per year", BOLD)
put("B29", "=B28*12", BOLD, MONEY)

# ---------------- Tier 2 ----------------
put("A31", "TIER 2: DOWNTIME LEVERAGE (per month)", SECTION)
put("A32", "Downtime avoided by one shared room on sev-1s", BODY)
put("B32", "=B20*B21*B19", BOLD, MONEY)
put("C32", "sev-1s x MTTR minutes saved x downtime $/min", NOTE)
put("A33", "Tier 2 total, per year", BOLD)
put("B33", "=B32*12", BOLD, MONEY)

# ---------------- Roll-up ----------------
put("A35", "TOTAL VALUE AT STAKE, PER YEAR", SECTION)
put("B35", "=B29+B33", TITLE, MONEY)
put("A36", "vs Landfall subscription (edit price and seats below)", BODY)
put("A37", "Responder seats", BODY)
put("B37", 30, INPUT_FONT, None, YELLOW)
put("A38", "Price per responder per month ($)", BODY)
put("B38", 50, INPUT_FONT, MONEY, YELLOW)
put("C38", "Placeholder price: founder to set.", NOTE)
put("A39", "Landfall cost per year", BODY)
put("B39", "=B37*B38*12", BOLD, MONEY)
put("A40", "Value at stake / subscription (x)", BOLD)
put("B40", '=IF(B39=0,0,B35/B39)', BOLD, "0.0x")

put("A42", "Sources: Gloria Mark (UC Irvine) interruption research; ITIC 2025 hourly "
           "cost of downtime survey; Splunk/Cisco downtime report; New Relic 2025 "
           "Observability Forecast; repeat-incident benchmarks (Opsera). Verify before "
           "external use; full links in pitch/INCIDENT_COST_MODEL.md.", NOTE)

for row in ws.iter_rows(min_row=1, max_row=42, min_col=1, max_col=3):
    for c in row:
        c.alignment = Alignment(vertical="top", wrap_text=(c.column_letter in "AC"))

wb.save(OUT)
print(f"wrote {OUT}")
