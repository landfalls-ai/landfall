#!/usr/bin/env python3
"""Regenerate pitch/LandfallExtendedBrief.pdf in the ORIGINAL brief's design.

Layout, fonts, palette and the two pixel-map illustrations are reproduced from
the original investor brief; the copy carries the panel + operator corrections:
"shared chat and voice" (voice rooms are live product), "harness" replaced with
plain language, "the context lake" renamed "incident memory", the inline bio
(the "page 2" pointer dangled), "Pre-seed brief" labeling, the tagline made
identical to the one-pager's, and the neutrality moat stated in Where We Win.

Style rule (binding): no em dashes, arrows, or decorative symbols beyond the
middot separators the original design already used.

Usage: python3 pitch/one_pager/generate_extended_brief.py [output.pdf]
"""
import sys
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]

for name, fname in [
    ("Silkscreen", "Silkscreen-Regular.ttf"),
    ("Silkscreen-Bold", "Silkscreen-Bold.ttf"),
    ("PlexSans", "IBMPlexSans-Regular.ttf"),
    ("PlexSans-SemiBold", "IBMPlexSans-SemiBold.ttf"),
    ("PlexMono", "IBMPlexMono-Regular.ttf"),
]:
    pdfmetrics.registerFont(TTFont(name, str(HERE / "fonts" / fname)))
pdfmetrics.registerFontFamily("PlexSans", normal="PlexSans", bold="PlexSans-SemiBold",
                              italic="PlexSans", boldItalic="PlexSans-SemiBold")

INK = HexColor("#04122E")
BLUE = HexColor("#0043CE")
BAND = HexColor("#EDF5FF")
PALE = HexColor("#EEF4FF")
LINK = HexColor("#D0E2FF")
RED = HexColor("#FA4D56")
GREEN = HexColor("#0E6027")
CYAN = HexColor("#3DDBD9")
WHITE = HexColor("#FFFFFF")

W, H = letter
MX = 30


def st(name, font, size, leading, color=INK, **kw):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=leading,
                          textColor=color, **kw)


BODY = st("body", "PlexSans", 8.4, 11.6)
CAP = st("cap", "PlexSans", 7.9, 10.8)
BOX = st("box", "PlexSans", 8.0, 10.8)
BAND_BODY = st("bandbody", "PlexSans", 8.5, 11.8)
COLBODY = st("colbody", "PlexSans", 7.9, 10.7)
FOOT_BODY = st("footbody", "PlexSans", 8.1, 11.2, color=WHITE)
VALID = st("valid", "PlexSans", 7.4, 9.8)


def para(c, text, style, x, y_top, width):
    p = Paragraph(text, style)
    _, h = p.wrap(width, 2000)
    p.drawOn(c, x, y_top - h)
    return y_top - h


def stext(c, text, x, y, font, size, color, charspace=0.7):
    c.setFillColor(color)
    t = c.beginText(x, y)
    t.setFont(font, size)
    t.setCharSpace(charspace)
    t.textOut(text)
    t.setCharSpace(0)
    c.drawText(t)


def label(c, text, x, y, color=BLUE, size=8.0):
    stext(c, text, x, y, "Silkscreen", size, color)


def silk_wrap(text, size, width, charspace=0.4):
    words = text.split()
    lines, cur = [], ""
    for w_ in words:
        cand = (cur + " " + w_).strip()
        if pdfmetrics.stringWidth(cand, "Silkscreen-Bold", size) + charspace * len(cand) <= width or not cur:
            cur = cand
        else:
            lines.append(cur)
            cur = w_
    if cur:
        lines.append(cur)
    return lines


def draw_silk(c, text, size, x, y_top, width, color=INK, leading=None):
    leading = leading or size * 1.35
    y = y_top
    for line in silk_wrap(text, size, width):
        y -= leading
        stext(c, line, x, y, "Silkscreen-Bold", size, color, 0.4)
    return y - 2


def pixel_anchor(c, x, y, s=2.4):
    """The Landfall mark: a diamond split into a land triangle (top) over its
    water reflection (bottom). Dark-background-safe coloring (PALE/CYAN) for
    use on the navy header band."""
    d = 8.6 * s
    cx, top, bot = x + d / 2, y + d, y
    left, right, mid = x, x + d, y + d / 2
    c.setFillColor(PALE)
    p = c.beginPath()
    p.moveTo(cx, top); p.lineTo(right, mid); p.lineTo(left, mid); p.close()
    c.drawPath(p, stroke=0, fill=1)
    c.setFillColor(CYAN)
    p = c.beginPath()
    p.moveTo(left, mid); p.lineTo(right, mid); p.lineTo(cx, bot); p.close()
    c.drawPath(p, stroke=0, fill=1)


def main(out_path):
    c = canvas.Canvas(str(out_path), pagesize=letter)
    c.setTitle("Landfall Pre-seed Brief (Extended)")
    c.setAuthor("Jonathan Pick")

    # ================= Header band =================
    BAND_H = 68
    c.setFillColor(INK)
    c.rect(0, H - BAND_H, W, BAND_H, stroke=0, fill=1)
    pixel_anchor(c, MX, H - 30)
    t = c.beginText(MX + 26, H - 27)
    t.setFont("Silkscreen-Bold", 17)
    t.setCharSpace(2.2)
    t.setFillColor(WHITE)
    t.textOut("LANDFALL")
    t.setCharSpace(0)
    c.drawText(t)
    para(c, "An incident scatters your team across five surfaces and five AI agents. "
            "Landfall pulls the whole response into one live war room.",
         st("tag", "PlexSans", 9.0, 12.2, color=PALE), MX, H - 34, 330)
    c.setFont("PlexMono", 8.2)
    c.setFillColor(PALE)
    c.drawRightString(W - MX - 52, H - 20, "Pre-seed brief · August 2026")
    c.setFillColor(LINK)
    c.drawRightString(W - MX - 52, H - 32, "landfalls.ai")
    c.drawRightString(W - MX - 52, H - 44, "jhonny@landfalls.ai")
    c.drawImage(ImageReader(str(REPO / "beacon-org-icon-dark.png")), W - MX - 44,
                H - BAND_H + 8, width=48, height=48, mask="auto", preserveAspectRatio=True)

    # ================= Problem: left text, right maps =================
    y0 = H - BAND_H - 18
    LEFTW = 262
    RXX = MX + LEFTW + 26
    RW = W - MX - RXX

    y = y0
    label(c, "THE PROBLEM", MX, y)
    y -= 6
    y = draw_silk(c, "ONE INCIDENT. FIVE INVESTIGATIONS. NOBODY SEES THE OTHER FOUR.",
                  10.2, MX, y, LEFTW + 6)
    y -= 8
    y = para(c, "AI didn't fix incident fragmentation. It multiplied it. An alert fires "
                "and within minutes there is a Slack channel, a Zoom bridge, and five "
                "responders each opening the AI assistant they already work in: Claude "
                "Code, Cursor, Copilot. Each one investigates in its own private "
                "session, and what it learns is shared by paste, screenshot, and DM.",
             BODY, MX, y, LEFTW)
    y -= 7
    y = para(c, "The state of the incident lives nowhere: two responders chase the same "
                "hypothesis without knowing it, and a manager chasing status pulls an "
                "investigator out of the flow for a picture that is already stale. "
                "Afterward the postmortem is archaeology, and none of it carries to the "
                "next incident. In the agent era, context sharing <i>is</i> the "
                "coordination problem.",
             BODY, MX, y, LEFTW)

    # Right: two maps with captions
    map_gap = 12
    mw = (RW - map_gap) / 2 - 4
    mh = mw * 360 / 504
    my = y0 - 4
    for i, (img, lab_txt, lab_color, cap_txt) in enumerate([
        ("map-today.png", "TODAY", RED,
         " · Five responders, five investigations. Nobody sees the other four."),
        ("map-with.png", "WITH LANDFALL", GREEN,
         " · One war room, every human and agent on the same live context."),
    ]):
        x = RXX + i * (mw + map_gap)
        c.setStrokeColor(INK)
        c.setLineWidth(1.4)
        c.rect(x, my - mh, mw, mh, stroke=1, fill=0)
        c.drawImage(ImageReader(str(HERE / "assets" / img)), x, my - mh,
                    width=mw, height=mh)
        cy = my - mh - 13
        stext(c, lab_txt, x, cy, "Silkscreen", 6.6, lab_color, 0.4)
    # captions wrap below the label line
    cap_y = my - mh - 18
    cap1 = para(c, "Five responders, five investigations. Nobody sees the other four.",
                CAP, RXX, cap_y, mw)
    cap2 = para(c, "One war room, every human and agent on the same live context.",
                CAP, RXX + mw + map_gap, cap_y, mw)

    wy = min(cap1, cap2) - 14
    c.setStrokeColor(INK)
    c.setLineWidth(1.4)
    c.line(RXX, wy, W - MX, wy)
    wy -= 14
    label(c, "WHO IT'S FOR", RXX, wy, size=7.2)
    wy -= 6
    wy = para(c, "SREs, on-call engineers, and incident responders, plus the managers "
                 "and stakeholders pulled in. Bought by engineering leadership; lands "
                 "freemium via an open-source connector; Premium security tier; "
                 "Enterprise, self-hosted.",
              CAP, RXX, wy, RW)

    # ================= Product band =================
    band_top = min(y, wy) - 10
    lede_txt = ("When something breaks, Landfall spins up a war room: shared chat and "
                "voice where humans and AI agents are first-class crew, synchronized "
                "on one live timeline. Beacon, the "
                "diagnosis agent, investigates out loud and materializes a live "
                "dashboard from the evidence it finds; anyone in the room reshapes it "
                "with a prompt. Leads branch into sub-investigations with their own "
                "dashboards, artifacts upload straight into the room, and everything "
                "the room learns flows into the incident memory. Slack and Teams stay "
                "wired in: alerts and join links land there, briefs post back.")
    CW = W - 2 * MX
    lede = Paragraph(lede_txt, BAND_BODY)
    _, lede_h = lede.wrap(CW, 2000)

    boxes = [
        ("GENERATIVE CANVAS",
         "Live queries against whatever is connected when the incident opens. A "
         "renamed metric or new log shape breaks nothing: nothing is pre-built."),
        ("BRING YOUR OWN AGENT",
         "An open-source connector wires each responder's own AI into the room. No "
         "more pasting output into chat."),
        ("INCIDENT MEMORY",
         "The org's second brain: every closed incident leaves corroborated context, "
         "so the next crew through rough sea knows where the obstacles are."),
        ("HUMAN IN THE LOOP",
         "Agents propose; a permitted human executes. Landfall never touches "
         "production, and the timeline compiles itself into the postmortem."),
    ]
    gap = 12
    bw = (CW - 3 * gap) / 4
    pad = 8
    wrapped, max_box = [], 0
    for title, body in boxes:
        bp = Paragraph(body, BOX)
        _, bh = bp.wrap(bw - 2 * pad, 2000)
        tlines = silk_wrap(title, 6.8, bw - 2 * pad)
        th = len(tlines) * 9.2
        wrapped.append((tlines, th, bp, bh))
        max_box = max(max_box, th + bh + 2 * pad + 5)

    band_h = 12 + 13 + 6 + lede_h + 8 + max_box + 10
    c.setFillColor(BAND)
    c.setStrokeColor(INK)
    c.setLineWidth(2)
    c.rect(-2, band_top - band_h, W + 4, band_h, stroke=1, fill=1)

    by = band_top - 18
    label(c, "THE PRODUCT", MX, by)
    lx = MX + pdfmetrics.stringWidth("THE PRODUCT", "Silkscreen", 8.0) + 0.7 * 11 + 14
    stext(c, "ONE LIVE WAR ROOM, FROM FIRST ALERT TO ALL-CLEAR.", lx, by,
          "Silkscreen-Bold", 10.6, INK, 0.4)
    by -= 12
    by = para(c, lede_txt, BAND_BODY, MX, by, CW)
    by -= 10
    for i, (tlines, th, bp, bh) in enumerate(wrapped):
        x = MX + i * (bw + gap)
        c.setFillColor(WHITE)
        c.setStrokeColor(BLUE)
        c.setLineWidth(1)
        c.rect(x, by - max_box, bw, max_box, stroke=1, fill=1)
        ty = by - pad - 6.8
        for line in tlines:
            stext(c, line, x + pad, ty, "Silkscreen", 6.8, BLUE, 0.4)
            ty -= 9.2
        bp.drawOn(c, x + pad, ty + 9.2 - 5 - bh)

    y = band_top - band_h - 12

    # ================= Three-column lower section =================
    cgap = 22
    colw = (CW - 2 * cgap) / 3
    C1, C2, C3 = MX, MX + colw + cgap, MX + 2 * (colw + cgap)

    # Column 1: WHY NOW + TAM/SAM box
    label(c, "WHY NOW", C1, y, size=7.6)
    y1 = y - 8
    y1 = para(c, "Every responder now has an AI agent holding its own private slice of "
                 "the incident; nothing was built for where the coordination problem "
                 "moved.", COLBODY, C1, y1, colw) - 6
    y1 = para(c, "The AI SREs are validated and well funded: Resolve.ai is a $1B "
                 "company, and Datadog shipped Bits AI SRE. They find the issue first "
                 "and hand over the first context; the human investigation that follows "
                 "is what nobody owns.", COLBODY, C1, y1, colw) - 6
    y1 = para(c, "And teams don't hand AI the fix: production changes stop for review "
                 "and approval before a permitted human executes. Keeping everyone "
                 "synchronized through that loop is our home turf.", COLBODY, C1, y1,
              colw) - 10
    # market box (mono)
    mb_h = 30
    c.setStrokeColor(BLUE)
    c.setLineWidth(1)
    c.setFillColor(WHITE)
    c.rect(C1, y1 - mb_h, colw, mb_h, stroke=1, fill=1)
    c.setFont("PlexMono", 7.4)
    c.setFillColor(BLUE)
    c.drawString(C1 + 8, y1 - 12, "MARKET   ~$4.5B IT incident software")
    c.drawString(C1 + 8, y1 - 23, "ADJACENT ~$19B AIOps, 20%+ CAGR")
    y1 -= mb_h

    # Column 2: WHERE WE WIN
    label(c, "WHERE WE WIN", C2, y, size=7.6)
    y2 = y - 8
    y2 = para(c, "incident.io and Rootly own today's Slack-channel room, where an AI is "
                 "one more solo investigator. Landfall is built on primitives a chat "
                 "stream can't express: a live canvas as shared state, findings the "
                 "crew corroborates or contests, a timeline every agent can query.",
              COLBODY, C2, y2, colw) - 6
    y2 = para(c, "The AI SREs find the issue; we don't compete on detection, and "
                 "Landfall never changes production itself. Every incumbent ships its "
                 "own agent, so none can be neutral about the one a responder brings; "
                 "resolution belongs to responders, validating a root cause once "
                 "instead of five times.",
              COLBODY, C2, y2, colw) - 6
    y2 = para(c, "And the moat compounds: every closed incident feeds the incident "
                 "memory, exactly what that outage's postmortem was missing. Every "
                 "action is audited and human-approved: the room regulated teams can "
                 "use.", COLBODY, C2, y2, colw)

    # Column 3: WHAT'S BUILT with FIELD VALIDATION box
    label(c, "WHAT'S BUILT", C3, y, size=7.6)
    y3 = y - 10
    fv_txt = ("The incident response team at a global-scale tech company confirmed the "
              "pain and is attempting an internal build, a spend only their scale "
              "affords. That same week their highest-severity outage took the company "
              "down for hours, and the postmortem couldn't reconstruct what had fixed "
              "it.")
    fvp = Paragraph(fv_txt, VALID)
    _, fvh = fvp.wrap(colw - 16, 2000)
    fb_h = fvh + 24
    c.setStrokeColor(BLUE)
    c.setLineWidth(1)
    c.setFillColor(WHITE)
    c.rect(C3, y3 - fb_h, colw, fb_h, stroke=1, fill=1)
    stext(c, "FIELD VALIDATION", C3 + 8, y3 - 13, "Silkscreen", 6.6, BLUE, 0.4)
    fvp.drawOn(c, C3 + 8, y3 - fb_h + 7)
    y3 -= fb_h + 9
    for b in [
        "· Two design-partner conversations active, two more queued.",
        "· A war room live today: voice and chat in one thread, timeline captured "
        "as it happens.",
        "· Multi-tenant: SSO/SCIM, RBAC, audit trail, realtime rooms, billing.",
        "· Beacon investigates connected AWS and observability accounts, "
        "read-only.",
    ]:
        y3 = para(c, b, COLBODY, C3, y3, colw) - 3

    # ================= Footer band =================
    foot_top = min(y1, y2, y3) - 14
    c.setFillColor(INK)
    c.rect(0, 0, W, foot_top, stroke=0, fill=1)
    fy = foot_top - 16

    label(c, "TEAM", MX, fy, color=CYAN, size=7.4)
    para(c, "Jonathan Pick, founder &amp; CEO: infrastructure architect, a decade on "
            "call. Built a regulated fintech's NOC and SOC and took it through EY and "
            "BDO audits.", FOOT_BODY, MX, fy - 7, 235)

    label(c, "THE ASK", MX + 262, fy, color=CYAN, size=7.4)
    para(c, "Raising $2M: four design partners to production, first paid teams.",
         FOOT_BODY, MX + 262, fy - 7, 128)

    vx = MX + 424
    stext(c, "TWO LANDFALLS,", vx, fy - 1, "Silkscreen-Bold", 7.6, WHITE, 0.5)
    stext(c, "ONE VOYAGE.", vx, fy - 12, "Silkscreen-Bold", 7.6, WHITE, 0.5)
    para(c, "The storm hits the coast. The sailor sights the shore. We live in "
            "between.", st("voy", "PlexSans", 7.4, 10.0, color=LINK), vx, fy - 17, W - MX - vx)

    print(f"footer band top: {foot_top:.0f}pt (cols ended {y1:.0f} / {y2:.0f} / {y3:.0f})")
    if foot_top < 58:
        print("WARNING: footer band too short")

    c.showPage()
    c.save()
    print(f"wrote {out_path}")


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "pitch" / "LandfallExtendedBrief.pdf"
    main(out)
