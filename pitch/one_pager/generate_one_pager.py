#!/usr/bin/env python3
"""Generate the Landfall executive one-pager PDF (pitch/LandfallOnePager.pdf).

Implements the panel-corrected copy in pitch/ONE_PAGER_REVISED.md.
Style rule (binding): no em dashes, arrows, or decorative symbols anywhere.

Usage: python3 pitch/one_pager/generate_one_pager.py [output.pdf]
"""
import sys
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

INK = HexColor("#16232E")
SOFT = HexColor("#46565F")
ACCENT = HexColor("#0F7B76")
ACCENT_SOFT = HexColor("#E9F3F1")
QUOTE_BG = HexColor("#F4F2EA")
LINE = HexColor("#D4DDDA")
WHITE = HexColor("#FFFFFF")

W, H = letter  # 612 x 792
MX = 40        # page margin
CW = W - 2 * MX  # content width (532)


def style(name, size, leading, color=INK, font="Helvetica", **kw):
    return ParagraphStyle(name, fontName=font, fontSize=size, leading=leading,
                          textColor=color, **kw)


S_LOGO = style("logo", 23, 25, font="Helvetica-Bold")
S_KICK = style("kick", 8, 10, color=ACCENT, font="Helvetica-Bold")
S_TAG = style("tag", 10, 13, color=SOFT, font="Helvetica-Oblique")
S_SECT = style("sect", 9, 11, color=ACCENT, font="Helvetica-Bold")
S_HEAD = style("head", 14.5, 17, font="Helvetica-Bold")
S_DECK = style("deck", 10, 12, color=INK, font="Helvetica-Bold")
S_BODY = style("body", 7.6, 9.9, color=SOFT)
S_BODYI = style("bodyi", 7.6, 9.9, color=SOFT, font="Helvetica-Oblique")
S_BOXT = style("boxt", 7.6, 9.2, color=ACCENT, font="Helvetica-Bold")
S_BOXB = style("boxb", 6.9, 8.7, color=SOFT)
S_ASK = style("ask", 9.2, 12.6, color=WHITE)
S_ASKT = style("askt", 9.5, 12, color=WHITE, font="Helvetica-Bold")


def para(c, text, st, x, y_top, width):
    """Draw a paragraph with its top edge at y_top; return the y below it."""
    p = Paragraph(text, st)
    _, h = p.wrap(width, 1000)
    p.drawOn(c, x, y_top - h)
    return y_top - h


def sect_label(c, text, x, y_top, width):
    y = para(c, text, S_SECT, x, y_top, width)
    return y - 3


def main(out_path):
    c = canvas.Canvas(str(out_path), pagesize=letter)
    c.setTitle("Landfall Pre-seed Brief")
    c.setAuthor("Jonathan Pick")

    y = H - 34

    # ---------- Masthead ----------
    para(c, "LANDFALL", S_LOGO, MX, y, 300)
    p = Paragraph("PRE-SEED BRIEF", S_KICK)
    w, h = p.wrap(200, 100)
    p.drawOn(c, W - MX - w, y - h - 6)
    y -= 26
    y = para(c, "An incident scatters your team across five surfaces and five AI agents. "
                "Landfall pulls the whole response into one live war room.",
             S_TAG, MX, y, CW)
    y -= 7
    c.setStrokeColor(ACCENT)
    c.setLineWidth(1.6)
    c.line(MX, y, W - MX, y)
    y -= 11

    # ---------- Problem ----------
    y = sect_label(c, "THE PROBLEM", MX, y, CW)
    y = para(c, "One incident. Five investigations. Nobody sees the other four.",
             S_HEAD, MX, y, CW)
    y -= 2
    y = para(c, "AI didn't fix incident fragmentation. It multiplied it.",
             S_DECK, MX, y, CW)
    y -= 5

    col_w = (CW - 16) / 2
    left = [
        "An alert fires and the response shatters: a Slack channel, a Zoom bridge, and "
        "five responders each opening the AI they already work in, whether that is Claude "
        "Code, Cursor, or Copilot. Each one investigates in a private session nobody else "
        "can see, and what it learns is shared by paste, screenshot, and DM. Two "
        "responders chase the same hypothesis without knowing it, and the check that "
        "would have ended it goes unrun.",
        "Every manager who needs status has to break an investigator's focus to get it: "
        "impact, short-term fix, long-term fix, ETA. They relay a snapshot upward that "
        "was already stale when they got it, and every layer of management pays that tax "
        "again, twenty minutes later.",
    ]
    right = [
        "Afterward the postmortem is archaeology: Slack scrollback, a Zoom recording "
        "nobody watches, undated screenshots, and the reasoning that mattered locked in "
        "five private AI transcripts that closed when five laptops closed.",
        "And none of it carries. The next time the same thing breaks, the room starts "
        "from zero.",
    ]
    yl = y
    for t in left:
        yl = para(c, t, S_BODY, MX, yl, col_w) - 3
    yr = y
    for t in right:
        yr = para(c, t, S_BODY, MX + col_w + 16, yr, col_w) - 3

    # Pull quote in the right column, under its shorter text
    q = ("At a global-scale tech company, the highest-severity outage of the quarter "
         "took the company down for hours, and the postmortem couldn't reconstruct what "
         "had fixed it.")
    qp = Paragraph(q, S_BODYI)
    _, qh = qp.wrap(col_w - 18, 1000)
    box_h = qh + 12
    c.setFillColor(QUOTE_BG)
    c.setStrokeColor(LINE)
    c.setLineWidth(0.7)
    c.roundRect(MX + col_w + 16, yr - box_h, col_w, box_h, 3, stroke=1, fill=1)
    c.setFillColor(ACCENT)
    c.rect(MX + col_w + 16, yr - box_h, 2.2, box_h, stroke=0, fill=1)
    qp.drawOn(c, MX + col_w + 16 + 12, yr - box_h + 6)
    yr -= box_h

    y = min(yl, yr) - 8

    # ---------- Solution ----------
    y = sect_label(c, "THE SOLUTION", MX, y, CW)
    y = para(c,
             "One war room per incident, where every human and every AI agent works in "
             "the open. Talk or type: every room has a live voice conversation built in "
             "alongside the chat thread, and both feed the same timeline. Every responder "
             "brings the agent they already use, and Landfall makes all of them visible "
             "in one live context. When a lead needs deeper digging, it branches into a "
             "sub-investigation with its own dedicated dashboard, and responders upload "
             "artifacts (logs, configs, screenshots) straight into the room, so evidence "
             "lives in the incident instead of in DMs. <b>We don't race the AI SREs on "
             "detection, and we never touch production.</b> The room opens from the alert "
             "you already have, join links land in Slack, and briefs post back to the "
             "channel. <b>Nothing new to open at 3am.</b>",
             S_BODY, MX, y, CW)
    y -= 6

    pillars = [
        ("BRING YOUR OWN AGENT",
         "One open-source connector wires each responder's own AI (Claude Code, Cursor, "
         "Copilot and three more) into the room. Findings land in the shared, queryable "
         "trail; code and credentials never leave your machine. Nobody changes tools."),
        ("STATUS WITHOUT THE INTERRUPT",
         "Managers and execs read the live picture straight from the room: impact, "
         "hypothesis, short and long-term fix, ETA. Briefs draft themselves from a "
         "deterministic projection of the timeline, so nothing is invented, and the "
         "timeline compiles itself into the postmortem draft."),
        ("GENERATIVE CANVAS",
         "The diagnosis agent investigates out loud and materializes the incident's "
         "dashboard from the signals this incident actually touches, sandboxed and "
         "read-only. Each sub-investigation gets its own dedicated dashboard, and you "
         "can pin the dashboards you already know beside it."),
        ("INCIDENT MEMORY",
         "A finding enters shared context only when distinct actors back it and at least "
         "one is human: an agent quorum can never outvote the humans. Kept in your "
         "tenant; we never copy your telemetry. The next crew starts where the last one "
         "finished."),
    ]
    gap = 10
    bw = (CW - 3 * gap) / 4
    pad = 6
    heights = []
    wrapped = []
    for title, body in pillars:
        tp = Paragraph(title, S_BOXT)
        bp = Paragraph(body, S_BOXB)
        _, th = tp.wrap(bw - 2 * pad, 1000)
        _, bh = bp.wrap(bw - 2 * pad, 1000)
        wrapped.append((tp, th, bp, bh))
        heights.append(th + bh + 2 * pad + 4)
    bh_max = max(heights)
    for i, (tp, th, bp, bhh) in enumerate(wrapped):
        x = MX + i * (bw + gap)
        c.setFillColor(ACCENT_SOFT)
        c.setStrokeColor(LINE)
        c.setLineWidth(0.7)
        c.roundRect(x, y - bh_max, bw, bh_max, 3, stroke=1, fill=1)
        tp.drawOn(c, x + pad, y - pad - th)
        bp.drawOn(c, x + pad, y - pad - th - 4 - bhh)
    y -= bh_max + 10

    # ---------- Lower grid ----------
    col_w2 = (CW - 18) / 2
    lx, rx = MX, MX + col_w2 + 18

    def block(x, y_top, label, text, st=S_BODY, width=col_w2):
        yy = sect_label(c, label, x, y_top, width)
        yy = para(c, text, st, x, yy, width)
        return yy - 7

    yl = y
    yl = block(lx, yl, "WHY NOW",
               "In eighteen months the median responder went from no AI agent to one of "
               "their own. Five agents now show up to every incident, and none of them "
               "can see the other four. The AI SREs are funded and shipping (Resolve.ai "
               "at a $1B valuation, Datadog's Bits AI), and they hand off the first "
               "context. <b>The resolution that follows is what nobody owns.</b>")
    yl = block(lx, yl, "WHY WE WIN",
               "incident.io and Rootly own today's Slack-channel room, where an AI is one "
               "more solo investigator. A chat stream can't hold what resolution needs as "
               "shared state: a live canvas, findings the room corroborates or contests, "
               "a timeline every agent can query. And every incumbent ships its own "
               "investigation agent, so none of them can be neutral about the agent a "
               "responder actually brings. <b>That neutrality is the product</b>, and "
               "copying it means cannibalizing their own agent.")
    yl = block(lx, yl, "MARKET &amp; BUSINESS MODEL",
               "Priced per responder, per month: the wedge expands with AI-agent "
               "adoption, not telemetry volume. Category comp: ~$4.5B incident-management "
               "software. <b>We price the room, not the data.</b> Lands free with an "
               "open-source connector and one responder; expands with the on-call "
               "rotation; converts to an org plan on SSO/SCIM, RBAC and audit; retains "
               "because the incident memory only exists where the incidents ran.")

    yr = y
    yr = block(rx, yr, "WHO IT'S FOR",
               "<b>Buys:</b> the VP Engineering or Head of SRE who pays the status tax "
               "and owns the postmortem. <b>Uses:</b> SREs, on-call engineers, and "
               "incident commanders, plus the AI agents they already bring. "
               "<b>Lands:</b> free, with one responder, via an open-source connector.")

    # Proof box
    proof = ("Two design-partner conversations active, two more queued. Live today: a "
             "real war room with voice and chat in one thread, where the diagnosis agent "
             "and responders' own agents investigate one incident in shared context "
             "against connected AWS and observability accounts, <b>read-only</b>, with "
             "the timeline captured as it happens. Shipped: multi-tenant, SSO/SCIM, "
             "RBAC, hash-chained audit trail, realtime rooms. Every agent action is "
             "audited and human-approved. Field validation: the incident-response team "
             "at a global-scale tech company confirmed the pain and is attempting an "
             "internal build, a spend only their scale affords. Teams below that scale "
             "have no build option.")
    lp = Paragraph("PROOF", S_BOXT)
    pp = Paragraph(proof, S_BOXB)
    _, lh = lp.wrap(col_w2 - 2 * pad, 1000)
    _, ph = pp.wrap(col_w2 - 2 * pad, 1000)
    pbh = lh + ph + 2 * pad + 4
    c.setFillColor(ACCENT_SOFT)
    c.setStrokeColor(ACCENT)
    c.setLineWidth(1)
    c.roundRect(rx, yr - pbh, col_w2, pbh, 3, stroke=1, fill=1)
    lp.drawOn(c, rx + pad, yr - pad - lh)
    pp.drawOn(c, rx + pad, yr - pad - lh - 4 - ph)
    yr -= pbh + 7

    yr = block(rx, yr, "TEAM",
               "<b>Jonathan Pick.</b> Architected a regulated fintech's multi-region AWS "
               "footprint and built its NOC and SOC: SIEM, incident management, "
               "escalation, runbooks. Took the company through EY and BDO audits. A "
               "decade on call.")

    y = min(yl, yr)

    # ---------- Ask footer ----------
    ask = ("Raising <b>$2M pre-seed</b>. 24 months of runway to four design partners in "
           "production and first paid teams, with the target that the share of incident "
           "work happening inside the room passes 80% at every design partner.")
    ap = Paragraph(ask, S_ASK)
    _, ah = ap.wrap(CW - 140 - 20, 1000)
    fh = max(ah, 26) + 16
    fy = 26
    c.setFillColor(INK)
    c.roundRect(MX, fy, CW, fh, 4, stroke=0, fill=1)
    tp = Paragraph("THE ASK", ParagraphStyle("askl", parent=S_BOXT, textColor=HexColor("#7FD4CC")))
    _, th = tp.wrap(120, 100)
    tp.drawOn(c, MX + 12, fy + fh - 12 - th)
    cp = Paragraph("jhonny@landfalls.ai", ParagraphStyle("mail", parent=S_ASKT, fontSize=8, leading=10))
    cw_, ch_ = cp.wrap(150, 100)
    cp.drawOn(c, MX + 12, fy + 10)
    ap.drawOn(c, MX + 140, fy + (fh - ah) / 2)

    if y < fy + fh + 8:
        print(f"WARNING: content overlaps footer (content bottom {y:.0f}, footer top {fy + fh:.0f})")
    else:
        print(f"OK: {y - (fy + fh):.0f}pt of slack above footer")

    c.showPage()
    c.save()
    print(f"wrote {out_path}")


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "LandfallOnePager.pdf"
    main(out)
