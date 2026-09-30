#!/usr/bin/env python3
"""deliver.py: copy the finished playbook videos to the Desktop, named for people, with transcripts and an index.

    python3 deliver.py <data dir>     (the assembled playbook data: entries, series.json, production.json)
"""
import json, os, re, shutil, sys

DATA = sys.argv[1]
H = os.path.expanduser("~/.landfall-demo")
OUT = os.path.expanduser("~/Desktop/Landfall videos 2026-09-30")
series = json.load(open(f"{DATA}/series.json"))
production = json.load(open(f"{DATA}/production.json"))
SERIES = [("feature", "1 Feature series"), ("wiifm", "2 What's in it for me")]

if os.path.isdir(OUT):
    shutil.rmtree(OUT)
os.makedirs(OUT)
index = ["Landfall videos, 2026-09-30", "=" * 27, "",
         "Short videos from the video playbook (demos/video-playbook in the repo). Each one opens on a piece of incident",
         "fragmentation and shows how Landfall consolidates it, with a real demo recorded on app.landfalls.ai. Every end",
         "card carries the disclosure: a simulated outage on a sandbox, two accounts driven by our team, prompts typed by",
         "a tool, narration synthesized. Each video was cut from its playbook entry and then checked frame by frame by a",
         "second, independent reviewer. Nothing was played aloud while making them, so nobody has listened to the",
         "narration yet.", ""]
missing = []
for kind, label in SERIES:
    d = f"{OUT}/{label}"
    os.makedirs(d)
    index += [label, "-" * len(label), ""]
    retired = set(series[kind].get("retired", []))
    for f in sorted(os.listdir(f"{DATA}/{kind}")):
        e = json.load(open(f"{DATA}/{kind}/{f}"))
        vid = e["id"]
        if vid in retired:
            continue
        src = f"{H}/final/{kind}/{vid}.mp4"
        p = production.get(vid)
        if not p or not os.path.exists(src):
            missing.append(vid)
            index += [f"  {vid}: not built", ""]
            continue
        num = vid.split("-")[0]
        title = re.sub(r"[/:]", "", e["title"]).strip()
        name = f"{num} {title}{' (pre-release cut)' if p['held'] else ''}"
        shutil.copy2(src, f"{d}/{name}.mp4")
        tr = f"{H}/final/{kind}/{vid}.transcript.txt"
        if os.path.exists(tr):
            shutil.copy2(tr, f"{d}/{name}.transcript.txt")
        who = (e.get("persona") or e.get("audience", "")).split(". ")[0].rstrip(".")
        index.append(f"  {name}.mp4  ({p['durationSec']:.0f} s)")
        index.append(f"      For: {who}.")
        index.append(f"      Remember: {e['oneLine']}")
        if p["held"]:
            index.append(f"      Pre-release cut, not for publishing: {p['heldReason'].rstrip('.')}.")
        index.append(f"      Checked: {'passed the independent frame-by-frame QA' if p['qaPass'] else 'QA still open'}.")
        index.append("")
index += ["Retired: w05 (status loop, two seats). It duplicated w02 and was dropped in review.", "",
          "Before publishing any of them",
          "-----------------------------",
          "  - Listen once. The narration was checked from text and phonemes only.",
          "  - The on-screen product shows the account names jhonny and pickjonathan, and the product's own text has em",
          "    dashes in places (agent output, ledger rows). Decide whether that is fine for public video.",
          "  - Refresh the investor set (pitch/ in the repo) before these circulate beside it. Some deck slides and Q&A",
          "    answers say things the videos no longer say: v01 names s1, s4, s5, s7 and Q043, Q046, Q048, Q049, Q072",
          "    (every finding staged); v10 names s19, s24, Q039 and Q044 (admitted-only posts unbuilt); v09 names the",
          "    places that say 'Claude Code only'.",
          "  - Each video's open items are on its page in the playbook (demos/video-playbook/videos/<id>.md, The cut).", "",
          "Known product issues found while making these (demos/recording/FIXES.md):",
          "  - The manager connector refuses any answer that contains a UUID-shaped string, so the manager brief and",
          "    memory search fail for this organization today. The manager scenes use answers that did work.",
          "  - The CLI digest labels a note as edge.finding."]
open(f"{OUT}/README.txt", "w").write("\n".join(index) + "\n")
print("\n".join(index))
if missing:
    print("MISSING:", ", ".join(missing), file=sys.stderr)
