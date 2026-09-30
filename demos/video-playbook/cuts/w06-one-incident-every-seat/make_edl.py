#!/usr/bin/env python3
"""w06-one-incident-every-seat: writes edl.json. One narration line per scene, with the entry's words,
laid on the scene's last segment at a negative offset so it starts 0.5 s into the scene and no segment
is held longer than the entry's timing."""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
PAD = 0.5
VO = {
 1: "An outage reaches every seat in pieces: Slack, Teams, a bridge call, a private agent.",
 2: "Investigating? Stay in your favorite harness, the coding agent you already use. In Claude Code or Codex, what teammates checked arrives with your next message.",
 3: "Running the incident? One room. A responder's finding reaches other agents only once someone else confirms it.",
 4: "Applying the fix? An agent suggests it. You apply it outside Landfall, and record it once.",
 5: "Leading R and D? Ask your own Claude. It says what was checked, and what isn't proven yet. Nobody has to be pulled out.",
 6: "Own the outcome? One record says who found it, who checked it and who recorded the fix.",
 7: "Have an AI SRE? It still hands over the first direction. Landfall is where every seat works out the rest.",
}
def tag(text, a=0, b=4.5): return {"type": "tag", "text": text, "from": a, "to": b}
def note(text, a, b): return {"type": "note", "text": text, "from": a, "to": b}
def ring(x, y, w, h, a, b): return {"type": "box", "x": x, "y": y, "w": w, "h": h, "from": a, "to": b}
def mask(x, y, w, h, color): return {"type": "mask", "x": x, "y": y, "w": w, "h": h, "color": color}
TG = "#0c1115"  # renders as the terminal footage's own ground (13,16,22), so a mask or letterbox leaves no seam
scenes = [
 (1, [
  {"kind": "slide", "html": "slides/p1-shatter-nobrand.html", "dur": 7.1, "overlays": [tag("Series overview")]},
 ]),
 (2, [
  {"kind": "footage", "stream": "claude", "from": "09:58:06.0", "to": "09:58:11.0", "speed": 1.0, "dur": 5.0,
   "crop": [0, 567, 1395, 785],
   # the mask hides the tail of Claude's change list above its "haven't posted" note, so the tag and note sit on bare ground
   "overlays": [mask(0, 0, 1920, 84, TG), tag("The investigator"), note("Simulated outage on a sandbox. Every prompt and click was scripted.", 0, 5.0)]},
  {"kind": "footage", "stream": "codex", "from": "09:59:01.5", "to": "09:59:04.7", "speed": 1.0, "dur": 3.2,
   "crop": [0, 590, 2232, 490], "overlays": [mask(0, 0, 1920, 330, TG), mask(0, 749, 1920, 331, TG)]},
  {"kind": "slide", "html": "slides/s2-strips.html", "dur": 3.3},
 ]),
 (3, [
  {"kind": "slide", "html": "slides/s3-ledger-overview.html", "dur": 2.8,
   "overlays": [tag("The incident commander", 0, 2.8), note("Same room, recorded later that day", 0, 2.8)]},
  {"kind": "slide", "html": "slides/s3-ledger-story.html", "dur": 5.6,
   "overlays": [tag("The incident commander", 0, 1.68), tag("Reaches other agents once confirmed", 1.69, 5.6),
                note("Same room, recorded later that day", 0, 5.6),
                ring(300, 558, 690, 90, 0, 5.6), ring(300, 702, 875, 52, 0, 5.6)]},
 ]),
 (4, [
  # codex 10:06:00.5 in codexstrip [0,378,2232,420], held: a still cut from that frame (assets/make_assets.py)
  {"kind": "slide", "html": "slides/s4-codex-freeze.html", "dur": 2.2,
   # QA fix: rings tightened to the word's own line (text rows 464-484 and 557-577 on the still; the old h 38
   # boxes ran over the tops of 'through origin-4.' and 'alternatively' on the next line)
   "overlays": [tag("Whoever applies the fix", 0, 2.2), ring(1636, 458, 212, 24, 0, 2.2), ring(1636, 552, 86, 24, 0, 2.2),
                {"type": "callout", "text": "Every suggestion names its blast radius and its undo", "x": 1150, "y": 752,
                 "dir": "none", "from": 0, "to": 2.2}]},
  # QA fix: [16,10,1600,720] (1.2x, 1920x864 at y 108) letterboxed on the terminal ground, so the tag sits on bare
  # ground instead of over 'pickjonathan % e'; the masks make the letterbox read as the terminal's own ground
  {"kind": "footage", "stream": "shell", "from": "10:07:00.0", "to": "10:07:34.0", "speed": 20, "dur": 1.7,
   "crop": [16, 10, 1600, 720],
   "overlays": [mask(0, 0, 1920, 110, TG), mask(0, 970, 1920, 110, TG), tag("Whoever applies the fix", 0, 1.7)]},
  # shell 10:07:36 in the same letterboxed geometry, held
  {"kind": "slide", "html": "slides/s4-shell-freeze.html", "dur": 0.4, "overlays": [tag("Whoever applies the fix", 0, 0.4)]},
  {"kind": "footage", "stream": "bp", "from": "10:14:06.5", "to": "10:14:10.0", "speed": 1.4, "dur": 2.5,
   "crop": [1890, 1010, 990, 557]},
 ]),
 (5, [
  {"kind": "slide", "html": "slides/s5-phone.html", "dur": 9.2, "overlays": [tag("The VP R&D")]},
 ]),
 (6, [
  # bj 10:15:28 in pmfind [340,285,1550,530] and bj 10:15:34.5 in pmledger [340,250,1550,260], held, on the page's
  # own ground; the header's "admitted to the main context" note is masked in the still
  {"kind": "slide", "html": "slides/s6-pmfind.html", "dur": 2.3, "overlays": [tag("The company", 0, 2.3)]},
  {"kind": "slide", "html": "slides/s6-pmledger.html", "dur": 2.0, "overlays": [tag("The company", 0, 2.0)]},
  {"kind": "footage", "stream": "bj", "from": "10:16:43.0", "to": "10:16:47.0", "speed": 2.5, "hold": 0.6, "dur": 2.2,
   "crop": [1860, 1000, 1020, 574], "overlays": [tag("Kept when a person accepts", 0, 2.2)]},
 ]),
 (7, [
  {"kind": "slide", "html": "slides/s7-end.html", "dur": 9.5},
 ]),
]
segments = []
for n, segs in scenes:
    before = sum(s["dur"] for s in segs[:-1])
    segs[-1]["vo"] = [{"at": round(PAD - before, 3), "text": VO[n]}]
    segments += segs
edl = {"id": "w06-one-incident-every-seat", "voice": "af_heart", "segments": segments}
json.dump(edl, open(os.path.join(HERE, "edl.json"), "w"), indent=1)
print(len(segments), "segments,", round(sum(s["dur"] for s in segments), 2), "s")
