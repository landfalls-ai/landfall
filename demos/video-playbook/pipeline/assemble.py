#!/usr/bin/env python3
"""assemble.py: gather the playbook's final data (entries, research, verification rounds, production QA) into one data dir.

    python3 assemble.py <runs dir> <data dir>

<runs dir> holds the workflows' outputs (runs/ next to this file is the 2026-09-30 record): feature.json and
wiifm.json (steps 1 and 2), verify-*.json and verify/<series>/<id>.json (step 3, entries edited in place),
args-ctx*.json and ctx-update-*.json (step 4), produce-*.json (step 5).
"""
import json, os, shutil, subprocess, sys

P = os.path.abspath(sys.argv[1])
H = os.path.expanduser("~/.landfall-demo")
DATA = sys.argv[2]
os.makedirs(DATA, exist_ok=True)
J = lambda f: json.load(open(f"{P}/{f}"))

feature, wiifm = J("feature.json"), J("wiifm.json")
CTX_NOTE = (" Update 2026-09-30: the Context tab shipped as a ledger (oldest first, a vote trail per item, 'Needs your vote',"
            " 'N of M agents up to date'; PRs #2302 to #2307). Every entry was re-checked against it on app.landfalls.ai and"
            " its gate and ledger beats re-cut from take 3 (room 167) and the room 166 ledger walk. Four cuts are held as"
            " pre-release; the reason for each is on its page.")
series = {}
for kind, d in (("feature", feature), ("wiifm", wiifm)):
    s = {k: v for k, v in d["series"].items() if k != "plan"}
    s["releaseOrder"] = s["releaseOrder"] + CTX_NOTE + (
        " The finished cuts carry the Storm to Shore slides and cards, the disclosure on every end card and the masks;"
        " what each cut still needs from the operator before publishing is listed on its page, under The cut." if kind == "feature" else "")
    series[kind] = s
json.dump(series, open(f"{DATA}/series.json", "w"), indent=1)
json.dump(wiifm["research"], open(f"{DATA}/research.json", "w"), indent=1)

for kind in ("feature", "wiifm"):
    os.makedirs(f"{DATA}/{kind}", exist_ok=True)
    for n in sorted(os.listdir(f"{P}/verify/{kind}")):
        if n.endswith(".json"):
            shutil.copy2(f"{P}/verify/{kind}/{n}", f"{DATA}/{kind}/{n}")

# review: counts per series
review = {}
for kind, d in (("feature", feature), ("wiifm", wiifm)):
    fi = d["review"]["findings"]
    review[kind] = {"findings": len(fi), "mustFix": sum(1 for x in fi if x.get("severity") == "must-fix"),
                    "shouldFix": sum(1 for x in fi if x.get("severity") == "should-fix"), "nit": sum(1 for x in fi if x.get("severity") == "nit")}
json.dump(review, open(f"{DATA}/review.json", "w"), indent=1)


def summarize(h, run):
    n = len({v["videoId"] for ev in h.get("evaluations", []) for v in ev["videos"]})
    fails = h.get("failing", [])
    fixes = [f["id"] for f in h.get("fixes", [])]
    head = f"{run}, round {h['round']}"
    if not h.get("evaluations"):
        return f"{head}: fixes applied before re-scoring ({', '.join(fixes)})."
    return (f"{head}: {n} video(s) scored by two evaluators; "
            + (f"failing: {', '.join(fails)}." if fails else "all passed.")
            + (f" Fixes written for {', '.join(fixes)}." if fixes else ""))


verification = {}
vf, vf2, vw = J("verify-feature.json"), J("verify-feature-r2.json"), J("verify-wiifm.json")
hist = []
for h in vf["history"]:
    hist.append({**h, "summary": summarize(h, "Verification run 1"), "full": True})
for h in vf2["history"]:
    hist.append({**h, "summary": summarize(h, "Rework run (v04, v05, v09, v10)"), "full": False})
verification["feature"] = {"history": hist, "finalPass": False, "stillFailing": vf2["stillFailing"]}
verification["wiifm"] = {"history": [{**h, "summary": summarize(h, "Verification run 1"), "full": True} for h in vw["history"]],
                         "finalPass": False, "stillFailing": vw["stillFailing"]}

# the last round's required fixes, applied during the Context-tab update (args-ctx*.json "pending")
applied = {}
for f in ("args-ctx1.json", "args-ctx2.json"):
    for e in J(f)["entries"]:
        if e["pending"]:
            applied[e["id"]] = e["pending"]
for kind in verification:
    verification[kind]["appliedAfterLastRound"] = {k: v for k, v in applied.items() if k.startswith("v" if kind == "feature" else "w")}
json.dump(verification, open(f"{DATA}/verification.json", "w"), indent=1)

# production: the independent QA of every finished cut. "held" is the producer's call (its end card then says
# "Pre-release cut. Not for publishing."); the reasons are the entries' own open release gates, in plain words.
PRODUCER_HELD = {"w02-vp-rnd-forward-what-was-checked", "v04-in-sync-never-interrupted", "v05-postmortem-from-admitted",
                 "v09-live-canvas-on-request"}
HELD_REASON = {
    "w02-vp-rnd-forward-what-was-checked": "Needs the manager brief working through the connector (the UUID redaction bug fixed) and the R2 take, with two Claude Code seats asking the real questions.",
    "v04-in-sync-never-interrupted": "Scenes 2 to 5 are an animatic from take 2, where the CLI printed a note as edge.finding. They need a re-shoot on a CLI that labels notes as notes, after the Codex quota resets on 2026-10-28, and the investor set refreshed.",
    "v05-postmortem-from-admitted": "Needs a root cause admitted from a hypothesis, recorded in the next two-harness take (after the Codex quota resets on 2026-10-28). Scene 4 is a placeholder and the rest is layout reference from take 2.",
    "v09-live-canvas-on-request": "Waiting on three operator calls: accept the em dash Codex wrote into the topology title (on screen in scenes 3 to 5), refresh the investor deck and Q&A where they say 'Claude Code only', and set the series release order.",
}
ctx = {r["id"]: r for f in ("ctx-update-1.json", "ctx-update-2.json") for r in J(f)["results"] if r}
production = {}
for f in ("produce-1.json", "produce-2.json"):
    if not os.path.exists(f"{P}/{f}"):
        continue
    for r in J(f):
        if not r:
            continue
        kind = "feature" if r["id"].startswith("v") else "wiifm"
        mp4 = f"{H}/final/{kind}/{r['id']}.mp4"
        dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4],
                                   capture_output=True, text=True).stdout or 0) if os.path.exists(mp4) else 0
        c = ctx.get(r["id"], {})
        production[r["id"]] = {"qaPass": r["pass"], "rebuiltByQA": r["rebuilt"], "durationSec": round(dur, 1),
                               "held": r["id"] in PRODUCER_HELD, "heldReason": HELD_REASON.get(r["id"], ""),
                               "qaFixed": r["fixed"], "openItems": r["remaining"]}
json.dump(production, open(f"{DATA}/production.json", "w"), indent=1)
print(f"assembled {DATA}: {sum(len(os.listdir(f'{DATA}/{k}')) for k in ('feature', 'wiifm'))} entries, "
      f"{len(production)} produced, {len(applied)} with fixes applied after the last round")
