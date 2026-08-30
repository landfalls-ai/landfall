#!/usr/bin/env python3
"""Regenerate pitch/LandfallOnePager.pdf in the ORIGINAL one-pager's design.

Layout, fonts and palette are reproduced from the original investor one-pager
(dark navy header/footer bands, Silkscreen display + IBM Plex Sans/Mono, IBM
Carbon palette, light-blue solution band with four bordered boxes); the copy is
the panel-corrected version from pitch/ONE_PAGER_REVISED.md.

Fonts (OFL-licensed, vendored in ./fonts): Silkscreen, IBM Plex Sans, IBM Plex
Mono. The lighthouse mascot is the repo's own beacon-org-icon.png.

Style rule (binding): no em dashes, arrows, or decorative symbols beyond the
middot separators the original design already used.

Usage: python3 pitch/one_pager/generate_one_pager.py [output.pdf]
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

INK = HexColor("#04122E")       # navy bands + body ink
BLUE = HexColor("#0043CE")      # section labels, box borders
BAND = HexColor("#EDF5FF")      # solution band background
BOXBLUE = HexColor("#EDF5FF")   # traction box fill
PALE = HexColor("#EEF4FF")      # near-white text on navy
LINK = HexColor("#D0E2FF")      # mono metadata on navy
RED = HexColor("#FA4D56")       # TODAY label
GREEN = HexColor("#0E6027")     # WITH LANDFALL label
CYAN = HexColor("#3DDBD9")      # labels on navy bands
WHITE = HexColor("#FFFFFF")

W, H = letter  # 612 x 792
MX = 30        # side margin (matches original ~47px)


def st(name, font, size, leading, color=INK, **kw):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=leading,
                          textColor=color, **kw)


BODY = st("body", "PlexSans", 8.5, 11.2)
BODY_SB = st("bodysb", "PlexSans-SemiBold", 8.5, 11.2)
SIDE = st("side", "PlexSans", 8.0, 11.0)
BOX = st("box", "PlexSans", 8.0, 10.8)
BAND_BODY = st("bandbody", "PlexSans", 8.5, 11.2)
FOOT_BODY = st("footbody", "PlexSans", 8.1, 11.2, color=WHITE)
TRACTION = st("traction", "PlexSans-SemiBold", 8.3, 11.6)


def para(c, text, style, x, y_top, width):
    p = Paragraph(text, style)
    _, h = p.wrap(width, 2000)
    p.drawOn(c, x, y_top - h)
    return y_top - h


def label(c, text, x, y, color=BLUE, size=8.2, font="Silkscreen"):
    c.setFillColor(color)
    c.setFont(font, size)
    t = c.beginText(x, y)
    t.setFont(font, size)
    t.setCharSpace(0.7)
    t.textOut(text)
    t.setCharSpace(0)
    c.drawText(t)


def silk_wrap(text, size, width, charspace=0.0):
    """Wrap uppercase Silkscreen-Bold text to width; returns lines."""
    words = text.split()
    lines, cur = [], ""
    for w_ in words:
        cand = (cur + " " + w_).strip()
        wpt = pdfmetrics.stringWidth(cand, "Silkscreen-Bold", size) + charspace * len(cand)
        if wpt <= width or not cur:
            cur = cand
        else:
            lines.append(cur)
            cur = w_
    if cur:
        lines.append(cur)
    return lines


def draw_silk(c, text, size, x, y_top, width, color=INK, leading=None, charspace=0.4):
    leading = leading or size * 1.35
    c.setFillColor(color)
    y = y_top
    for line in silk_wrap(text, size, width, charspace):
        y -= leading
        t = c.beginText(x, y)
        t.setFont("Silkscreen-Bold", size)
        t.setCharSpace(charspace)
        t.textOut(line)
        t.setCharSpace(0)
        c.drawText(t)
    return y - 2


def pixel_anchor(c, x, y, s=2.6):
    """The Landfall mark: a diamond split into a land triangle (top) over its
    water reflection (bottom). Dark-background-safe coloring (PALE/CYAN) for
    use on the navy header band."""
    d = 8.6 * s          # diamond width/height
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
    c.setTitle("Landfall Pre-seed Brief")
    c.setAuthor("Jonathan Pick")

    # ================= Header band =================
    BAND_H = 68
    c.setFillColor(INK)
    c.rect(0, H - BAND_H, W, BAND_H, stroke=0, fill=1)

    pixel_anchor(c, MX, H - 30, 2.4)
    t = c.beginText(MX + 26, H - 27)
    t.setFont("Silkscreen-Bold", 17)
    t.setCharSpace(2.2)
    t.setFillColor(WHITE)
    t.textOut("LANDFALL")
    t.setCharSpace(0)
    c.drawText(t)

    tag = st("tag", "PlexSans", 9.0, 12.2, color=PALE)
    para(c, "An incident scatters your team across five surfaces and five AI agents. "
            "Landfall pulls the whole response into one live war room.",
         tag, MX, H - 34, 330)

    c.setFont("PlexMono", 8.2)
    c.setFillColor(PALE)
    c.drawRightString(W - MX - 52, H - 20, "Pre-seed brief · August 2026")
    c.setFillColor(LINK)
    c.drawRightString(W - MX - 52, H - 32, "landfalls.ai")
    c.drawRightString(W - MX - 52, H - 44, "jhonny@landfalls.ai")

    mascot = ImageReader(str(REPO / "beacon-org-icon-dark.png"))
    c.drawImage(mascot, W - MX - 44, H - BAND_H + 8, width=48, height=48,
                mask="auto", preserveAspectRatio=True)

    # ================= Problem section =================
    y = H - BAND_H - 20
    LEFTW = 372                      # problem body column width
    SIDE_X = MX + LEFTW + 28         # sidebar x
    SIDEW = W - MX - SIDE_X

    label(c, "THE PROBLEM", MX, y)
    y -= 6
    y = draw_silk(c, "ONE INCIDENT. FIVE INVESTIGATIONS. NOBODY SEES THE OTHER FOUR.",
                  11.2, MX, y, LEFTW + 40)
    y -= 8
    y = para(c, "AI didn't fix incident fragmentation. It multiplied it.",
             st("deck", "PlexSans-SemiBold", 9.6, 12.6), MX, y, LEFTW)
    y -= 7

    y = para(c, "An alert fires and the response shatters: a Slack channel, a Zoom "
                "bridge, and five responders each opening the AI they already work in "
                "(Claude Code, Cursor, Copilot). Each investigates in a private session "
                "nobody else can see; findings travel by paste, screenshot, and DM. Two "
                "responders chase the same hypothesis without knowing it.",
             BODY, MX, y, LEFTW)
    y -= 5
    y = para(c, "Every manager who needs status breaks an investigator's focus for a "
                "picture that is stale by the time it is relayed upward, and every "
                "layer of management pays that tax again. Afterward the postmortem is "
                "archaeology, dug out of scrollback and five private AI transcripts "
                "that closed with five laptops. None of it carries to the next "
                "incident.",
             BODY, MX, y, LEFTW)
    y -= 6
    y = para(c, "In the agent era, context sharing is the coordination problem.",
             BODY_SB, MX, y, LEFTW)
    y -= 8

    # TODAY / WITH LANDFALL caption line (kept from the original design)
    tx = c.beginText(MX, y - 8)
    tx.setFont("Silkscreen", 7.6)
    tx.setCharSpace(0.5)
    tx.setFillColor(RED)
    tx.textOut("TODAY")
    tx.setFont("PlexSans", 9.0)
    tx.setCharSpace(0)
    tx.setFillColor(INK)
    tx.textOut(" · Five invisible investigations.   ")
    tx.setFont("Silkscreen", 7.6)
    tx.setCharSpace(0.5)
    tx.setFillColor(GREEN)
    tx.textOut("WITH LANDFALL")
    tx.setFont("PlexSans", 9.0)
    tx.setCharSpace(0)
    tx.setFillColor(INK)
    tx.textOut(" · One room, one live context.")
    tx.setCharSpace(0)
    c.drawText(tx)
    y -= 18

    # Sidebar: WHO IT'S FOR
    sy = H - BAND_H - 40
    c.setStrokeColor(INK)
    c.setLineWidth(1.6)
    c.line(SIDE_X, sy, W - MX, sy)
    sy -= 16
    label(c, "WHO IT'S FOR", SIDE_X, sy, size=7.4)
    sy -= 6
    sy = para(c, "<b>Buys:</b> the VP Engineering or Head of SRE who pays the status "
                 "tax and owns the postmortem.", SIDE, SIDE_X, sy, SIDEW)
    sy -= 5
    sy = para(c, "<b>Uses:</b> SREs, on-call engineers, and incident commanders, plus "
                 "the AI agents they already bring.", SIDE, SIDE_X, sy, SIDEW)
    sy -= 5
    sy = para(c, "<b>Lands:</b> freemium, with the first responders, via an "
                 "open-source connector.", SIDE, SIDE_X, sy, SIDEW)

    # ================= Solution band =================
    band_top = min(y, sy) - 8

    # Measure band contents first
    lede_txt = ("Humans and AI agents work as one crew, in the open. Talk or type: "
                "voice conversation is built into every room alongside chat, and "
                "both feed one timeline. Leads branch into sub-investigations with their "
                "own dashboards, artifacts upload straight into the room, and Slack, "
                "Teams and Zoom stay wired in. <b>Detection tools find the issue; "
                "Landfall keeps everyone, human and agent, synchronized on one timeline "
                "while they resolve it.</b> It never changes "
                "production itself: agents propose, a permitted human executes. The "
                "room opens itself from the alert you already have, so <b>responders "
                "never have to remember a new tool in the middle of an outage.</b>")
    lede = Paragraph(lede_txt, BAND_BODY)
    CW = W - 2 * MX
    _, lede_h = lede.wrap(CW, 2000)

    boxes = [
        ("BRING YOUR OWN AGENT",
         "One open-source connector brings each responder's own AI (Claude Code, "
         "Cursor, Copilot) into the room. Nobody changes tools."),
        ("STATUS WITHOUT THE INTERRUPT",
         "Managers read live impact, hypothesis, fixes and ETA straight from the "
         "room, and the timeline compiles into the postmortem draft."),
        ("GENERATIVE CANVAS",
         "The incident dashboard materializes from the signals this incident "
         "touches, read-only. Every sub-investigation gets its own."),
        ("INCIDENT MEMORY",
         "Findings are corroborated (agents can never outvote the humans), then "
         "kept. The next crew starts ahead."),
    ]
    gap = 12
    bw = (CW - 3 * gap) / 4
    pad = 8
    wrapped = []
    max_box = 0
    for title, body in boxes:
        bp = Paragraph(body, BOX)
        _, bh = bp.wrap(bw - 2 * pad, 2000)
        # Silkscreen titles wrap at 6.8pt
        tlines = silk_wrap(title, 6.8, bw - 2 * pad, 0.4)
        th = len(tlines) * 9.2
        wrapped.append((tlines, th, bp, bh))
        max_box = max(max_box, th + bh + 2 * pad + 5)

    band_h = 10 + 12 + 5 + lede_h + 7 + max_box + 8
    c.setFillColor(BAND)
    c.setStrokeColor(INK)
    c.setLineWidth(2)
    c.rect(-2, band_top - band_h, W + 4, band_h, stroke=1, fill=1)

    by = band_top - 18
    label(c, "THE SOLUTION", MX, by)
    lx = MX + pdfmetrics.stringWidth("THE SOLUTION", "Silkscreen", 8.2) + 0.7 * 12 + 14
    t = c.beginText(lx, by)
    t.setFont("Silkscreen-Bold", 10.6)
    t.setCharSpace(0.4)
    t.setFillColor(INK)
    t.textOut("ONE LIVE WAR ROOM, FROM FIRST ALERT TO ALL-CLEAR.")
    t.setCharSpace(0)
    c.drawText(t)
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
        c.setFillColor(BLUE)
        for line in tlines:
            tt = c.beginText(x + pad, ty)
            tt.setFont("Silkscreen", 6.8)
            tt.setCharSpace(0.4)
            tt.textOut(line)
            tt.setCharSpace(0)
            c.drawText(tt)
            ty -= 9.2
        bp.drawOn(c, x + pad, ty + 9.2 - 5 - bh)

    y = band_top - band_h - 14

    # ================= Lower two-column section =================
    COLW = (CW - 34) / 2
    LX, RX = MX, MX + COLW + 34

    def block(x, y_top, lab, text, style=BODY, width=COLW):
        label(c, lab, x, y_top, size=7.6)
        yy = para(c, text, style, x, y_top - 7, width)
        return yy - 9

    yl = y
    yl = block(LX, yl, "WHY NOW",
               "The AI SREs (Resolve.ai at a $1B valuation, Datadog's Bits AI) find "
               "the issue first, and every responder now arrives with their own agent. "
               "<b>The resolution that follows is what nobody owns.</b>")
    yl = block(LX, yl, "WHY WE WIN",
               "incident.io and Rootly own the Slack-channel room, where an AI is one "
               "more solo investigator, and a chat stream can't hold resolution's "
               "shared state: live canvas, corroborated findings, queryable timeline. "
               "Every incumbent ships its own investigation agent, so none can be "
               "neutral about the agent a responder brings; that neutrality is the "
               "product.")
    yl = block(LX, yl, "MARKET & BUSINESS MODEL",
               "~$4.5B incident-management software, priced per responder: the wedge "
               "expands with AI-agent adoption, not telemetry volume. Freemium up to a "
               "seat and incident threshold; Premium unlocks the security tier "
               "(SSO/SCIM, RBAC, audit); Enterprise adds self-hosted deployment. "
               "Landed bottom-up by an open-source connector.")

    yr = y
    # Traction box
    label(c, "TRACTION", RX, yr, size=7.6)
    trac_txt = ("Live and demoable today: a war room with voice and chat in one "
                "thread, where Beacon and responders' own agents investigate one "
                "incident in shared context on connected AWS and observability "
                "accounts, read-only. Two design-partner conversations active, two "
                "more queued.")
    tp = Paragraph(trac_txt, TRACTION)
    _, th = tp.wrap(COLW - 2 * 10, 2000)
    tb_h = th + 20
    ty0 = yr - 7
    c.setFillColor(BOXBLUE)
    c.setStrokeColor(INK)
    c.setLineWidth(1.2)
    c.rect(RX, ty0 - tb_h, COLW, tb_h, stroke=1, fill=1)
    tp.drawOn(c, RX + 10, ty0 - tb_h + 10)
    yr = ty0 - tb_h - 15

    yr = block(RX, yr, "FIELD VALIDATION",
               "The incident-response team at a global-scale tech company confirmed "
               "the pain: their highest-severity outage took the company down for "
               "hours, and the postmortem couldn't reconstruct what fixed it. They are "
               "attempting an internal build, a spend only their scale affords.")
    yr = para(c, "Shipped: multi-tenant, SSO/SCIM, RBAC, hash-chained audit, realtime "
                 "rooms. Agents propose; a permitted human executes.",
              BODY, RX, yr, COLW)

    # ================= Footer band =================
    foot_top = min(yl, yr) - 14
    c.setFillColor(INK)
    c.rect(0, 0, W, foot_top, stroke=0, fill=1)

    fy = foot_top - 12
    label(c, "TEAM", MX, fy, color=CYAN, size=7.6)
    para(c, "Jonathan Pick, founder &amp; CEO. Architected a regulated fintech's "
            "multi-region AWS footprint and built its NOC and SOC: SIEM, incident "
            "management, escalation, runbooks. Took the company through EY and BDO "
            "audits. A decade on call.",
         FOOT_BODY, MX, fy - 7, 318)

    ask_x = MX + 330
    ask_w = W - MX - ask_x
    c.setFillColor(CYAN)
    c.setFont("Silkscreen", 7.6)
    tt = c.beginText(0, 0)  # right-aligned label
    lbl_w = pdfmetrics.stringWidth("THE ASK", "Silkscreen", 7.6) + 0.7 * 7
    t = c.beginText(W - MX - lbl_w, fy)
    t.setFont("Silkscreen", 7.6)
    t.setCharSpace(0.7)
    t.textOut("THE ASK")
    t.setCharSpace(0)
    c.drawText(t)
    ask = st("ask", "PlexSans", 8.6, 12.4, color=WHITE, alignment=2)
    ay = para(c, "Raising $2M · 24 months: four design partners in production, first "
                 "paid teams, and 80% of incident work happening inside the room.",
              ask, ask_x, fy - 8, ask_w)
    c.setFont("PlexMono", 8.2)
    c.setFillColor(CYAN)
    c.drawRightString(W - MX, max(ay - 11, 7), "jhonny@landfalls.ai")

    if foot_top < 74:
        print(f"WARNING: footer band very short (top at {foot_top:.0f})")
    print(f"footer band top: {foot_top:.0f}pt (left col ended {yl:.0f}, right {yr:.0f})")

    c.showPage()
    c.save()
    print(f"wrote {out_path}")


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "pitch" / "LandfallOnePager.pdf"
    main(out)
