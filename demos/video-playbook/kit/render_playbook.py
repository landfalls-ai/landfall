#!/usr/bin/env python3
"""render_playbook.py: the video playbook's data -> repo markdown + the shareable HTML page.

    python3 render_playbook.py <data dir> <out dir>

<data dir>/series.json        {"feature": {...series meta...}, "wiifm": {...}}
<data dir>/research.json      {"statusLoop": {...}, "personas": [...]}
<data dir>/feature/*.json     one final entry per feature video
<data dir>/wiifm/*.json       one final entry per role video
<data dir>/verification.json  {"feature": {...workflow result...}, "wiifm": {...}}
<data dir>/review.json        {"feature": {"findings": n, "mustFix": n}, "wiifm": {...}}
<data dir>/production.json    {"<video id>": {"qaPass", "durationSec", "held", "heldReason", "openItems", ...}} (optional)
<data dir>/posters/<id>.jpg   one still per finished cut (optional; embedded in the HTML)
"""
import base64, html, json, os, re, sys

DATA, OUT = sys.argv[1], sys.argv[2]
series = json.load(open(f"{DATA}/series.json"))
research = json.load(open(f"{DATA}/research.json"))
verification = json.load(open(f"{DATA}/verification.json"))
review = json.load(open(f"{DATA}/review.json"))
production = json.load(open(f"{DATA}/production.json")) if os.path.exists(f"{DATA}/production.json") else {}
SERIES_ORDER = [("feature", "Feature series"), ("wiifm", "What's in it for me")]


def entries(kind):
    # A series may retire an entry by id (series.json "retired"): its file stays in data/ as the record of the plan,
    # but it gets no page, no index row and no place in the shareable HTML.
    d = f"{DATA}/{kind}"
    retired = set(series[kind].get("retired", []))
    loaded = [json.load(open(f"{d}/{n}")) for n in sorted(os.listdir(d)) if n.endswith(".json")]
    return [e for e in loaded if e["id"] not in retired]


VIDEOS = {k: entries(k) for k, _ in SERIES_ORDER}


def last_scores(kind, vid):
    """The final round's scores for one video: [(evaluator, row)]."""
    # The most recent round that scored this video (a later run may re-score only the ones that failed).
    for h_ in reversed(verification[kind]["history"]):
        rows = []
        for i, ev in enumerate(h_.get("evaluations", [])):
            for v in ev["videos"]:
                if v["videoId"] == vid:
                    rows.append(("Marketing lead" if i == 0 else "Technical diligence", v))
        if rows:
            return rows
    return []


def passed(kind, vid):
    rows = last_scores(kind, vid)
    return bool(rows) and all(r["pass"] for _, r in rows)


def fixed_after(kind, vid):
    """The final round's required fixes, applied after that round scored (not re-scored)."""
    return verification[kind].get("appliedAfterLastRound", {}).get(vid, [])


def status(kind, vid):
    """One line: where the evaluators left it, then what the finished cut is."""
    ev = "passed both evaluators" if passed(kind, vid) else (
        "final round's fixes applied" if fixed_after(kind, vid) else "see the page")
    p = production.get(vid)
    if not p:
        return ev + " · not cut yet"
    if p["held"]:
        return ev + " · pre-release cut (held)"
    return ev + (" · cut, passed QA" if p["qaPass"] else " · cut, QA open")


DIMS = [("aligned", "Aligned"), ("differentiatorVsAISRE", "Vs AI SREs"), ("efficient", "Efficient"),
        ("clearExplanation", "Explanation"), ("clearMarketing", "Marketing"), ("clearDemo", "Demo")]


def src_text(s):
    src = s["source"]
    parts = [src["type"]]
    if src.get("stream") and src["stream"] not in ("none", "-"):
        parts.append(src["stream"])
    if src.get("from"):
        parts.append(f"{src['from']} to {src.get('to', '')}".strip())
    if src.get("crop") and src["crop"] not in ("none", "-"):
        parts.append(f"crop {src['crop']}")
    if src.get("speed"):
        parts.append(src["speed"])
    t = ", ".join(parts)
    return t + (f". {src['notes']}" if src.get("notes") else "")


def md_cell(s):
    return str(s).replace("|", "\\|").replace("\n", " ").strip()


def fmt_t(x):
    return f"{float(x):.1f}".rstrip("0").rstrip(".")


# ------------------------------------------------------------------ markdown
def video_md(kind, e, label):
    who = e.get("persona") or e.get("audience", "")
    L = [f"# {e['title']}", "",
         f"*{label} · `{e['id']}` · {fmt_t(e['runtimeSec'])} s · {e['wordCount']} words of voiceover · for {who}*", "",
         f"**Remember:** {e['oneLine']}", "", f"**Hook (first 3 seconds):** {e['hook']}", ""]
    if os.path.exists(f"{DATA}/posters/{e['id']}.jpg"):
        L[2:2] = [f"![A still from the finished cut](../data/posters/{e['id']}.jpg)", ""]
    if e.get("whatsInItForThem"):
        L += ["## What's in it for them", ""] + [f"- {x}" for x in e["whatsInItForThem"]] + [""]
    L += ["## The differentiator", "", e["differentiator"], "", f"**Versus AI SREs:** {e['versusAISRE']}", "",
          "## Scenes", "", "| # | Time | Purpose | On screen | Source | Voiceover | On-screen text |", "|---|---|---|---|---|---|---|"]
    for s in e["scenes"]:
        a, b = float(s["startSec"]), float(s["startSec"]) + float(s["durSec"])
        L.append(f"| {s['n']} | {fmt_t(a)} to {fmt_t(b)} s | {s['purpose']} | {md_cell(s['visual'])} | {md_cell(src_text(s))} | "
                 f"{md_cell(s['narration'])} | {md_cell(s['onScreenText'])} |")
    L += ["", "## Transcript", "", "> " + e["transcript"].replace("\n", "\n> "), "",
          "## What the demo shows", "", e["demoShows"], "",
          "## Call to action", "", e["cta"], "", "## Disclosure", "", e["disclosure"], "",
          "## Must not say", ""] + [f"- {x}" for x in e["mustNotSay"]] + [""]
    if e.get("recordingNeeded"):
        L += ["## Recording needed", "", e["recordingNeeded"], ""]
    L += ["## Production notes", "", e["productionNotes"], "", "## Risks", "", e["risks"], "",
          "## Where each claim comes from", "", "| Claim | Source |", "|---|---|"]
    L += [f"| {md_cell(a['claim'])} | {md_cell(a['source'])} |" for a in e["alignment"]]
    p = production.get(e["id"])
    if p:
        L += ["", "## The cut", "",
              f"Built 2026-09-30, {fmt_t(p['durationSec'])} s, from the entry above by `demos/recording/build_video.py` "
              f"(its EDL and slides are in `cuts/{e['id']}/`). An independent reviewer checked it frame by frame: "
              f"{'passed' if p['qaPass'] else 'not passed'}."]
        if p["held"]:
            L += ["", f"**Pre-release cut, not for publishing.** {p['heldReason']}"]
        if p["openItems"]:
            L += ["", "Open items the reviewer left for the operator:", ""] + [f"- {x}" for x in p["openItems"]]
    L += ["", "## Final check", "", "| Evaluator | " + " | ".join(n for _, n in DIMS) + " | Truthful | Pass |",
          "|---|" + "---|" * (len(DIMS) + 2)]
    for who_, r in last_scores(kind, e["id"]):
        L.append(f"| {who_} | " + " | ".join(str(r[k]) for k, _ in DIMS) + f" | {'yes' if r['truthful'] else 'no'} | {'yes' if r['pass'] else 'no'} |")
        for x in r.get("requiredFixes", []) + [f"overclaim: {o}" for o in r.get("overclaims", [])]:
            L.append(f"|  | {md_cell(x)} |" + " |" * (len(DIMS) + 1))
    if fixed_after(kind, e["id"]):
        L += ["", "These fixes were applied to the entry after that round, during the Context-tab update, and were not re-scored:", ""]
        L += [f"- {x}" for x in fixed_after(kind, e["id"])]
    return "\n".join(L) + "\n"


def index_md():
    L = ["# Landfall video playbook", "",
         "Short videos, one idea each, built on the investor set's positioning (`pitch/README.md`): Landfall is the shared",
         "context layer for live incidents. Each video opens on a piece of incident fragmentation, shows how Landfall",
         "consolidates it, and proves it with a real demo cut from the recorded production room (take 2 of Landfall 166,",
         "`demos/recording/`). Everything here was drafted, reviewed on three lenses, revised, and re-scored by two",
         "independent evaluators; the scores are on each video's page.", "",
         "Produce a video from its page: the scenes table names the stream, UTC span, crop and speed of every shot, the",
         "exact voiceover and on-screen text. The cut tooling is `demos/recording/` (README, Editing). The structured",
         "entries in `data/` are what a cut script reads.", "",
         "Every video is cut (2026-09-30): the edit list and slides of each are in `cuts/<id>/`, the slide kit in `kit/`,",
         "and the finished files were delivered as MP4s with transcripts (not kept in the repo). Each page's \"The cut\"",
         "section says whether it passed the frame-by-frame QA, whether it is held as a pre-release cut and why, and what",
         "the operator still has to decide before publishing it. The same playbook as one page:",
         "https://claude.ai/artifact/7nFS2Si42eKBJHVY2ERvZh (private to the owner until shared).", "",
         "How it was made, and how to run it again (the five workflows, the scripts and their recorded outputs):",
         "[PIPELINE.md](PIPELINE.md).", ""]
    for kind, label in SERIES_ORDER:
        s = series[kind]
        L += [f"## {label}: {s['title']}", "", s["thesis"], "", "| Video | For | Length | Status |", "|---|---|---|---|"]
        for e in VIDEOS[kind]:
            ok = status(kind, e["id"])
            rec = ""
            L.append(f"| [{e['title']}](videos/{e['id']}.md) | {md_cell((e.get('persona') or e.get('audience', ''))[:90])} | "
                     f"{fmt_t(production[e['id']]['durationSec'] if e['id'] in production else e['runtimeSec'])} s | {ok}{rec} |")
        L += ["", f"**Release order.** {s['releaseOrder']}", ""]
        if s.get("dropped"):
            L += ["**Considered and dropped:**", ""] + [f"- {x}" for x in s["dropped"]] + [""]
    L += ["## Research", "",
          "- [What each role gets](research/roles.md): the investigator, the VP R&D and engineering managers, the",
          "  operations manager, and the company. Pains, benefits tied to features and their real status, sourced",
          "  metrics, objections with the Q&A's answers, and the contrast with AI SREs.",
          "- [The status loop](research/status-loop.md): what a manager can ask the Landfall connector by voice in",
          "  their own AI app, verified question by question against the code, its limits, and the plan to record it.",
          "- [How this was checked](research/checking.md): the review findings, the evaluation rounds and the scores.",
          "- [Which AI tools to use](research/ai-video-tools.md): current AI tools for voice, music, animated scenes, b-roll,",
          "  screen polish, social cuts and disclosure, fact-checked on 2026-09-30, and what to add to our own pipeline.", ""]
    return "\n".join(L) + "\n"


def roles_md():
    L = ["# What each role gets from Landfall", "",
         "Research behind the \"What's in it for me\" series, one profile per role, built from the investor set, the",
         "market research and the code. Status: shipped-and-recorded (in the take 2 footage), shipped-not-recorded,",
         "partial, planned, illustration-only.", ""]
    for p in research["personas"]:
        if not p:
            continue
        L += [f"## {p['persona']}", "", f"**Who they are.** {p['whoTheyAre']}", "", f"**Their incident today.** {p['theirIncidentToday']}", "",
              "### Pains", "", "| Pain | Plane | Evidence |", "|---|---|---|"]
        L += [f"| {md_cell(x['pain'])} | {x['plane']} | {md_cell(x['evidence'])} |" for x in p["pains"]]
        L += ["", "### What's in it for them", "", "| Benefit | What they do instead | Feature | Status | Proof |", "|---|---|---|---|---|"]
        L += [f"| {md_cell(b['benefit'])} | {md_cell(b['whatTheyDoInstead'])} | {md_cell(b['feature'])} | {b['status']} | {md_cell(b['proof'])} |" for b in p["benefits"]]
        L += ["", "### Metrics", "", "| Metric | Source | Safe for a public video |", "|---|---|---|"]
        L += [f"| {md_cell(m['metric'])} | {md_cell(m['source'])} | {'yes' if m['safeForPublicVideo'] else 'no'} |" for m in p["metrics"]]
        L += ["", "### Objections", "", "| Objection | Answer | Source |", "|---|---|---|"]
        L += [f"| {md_cell(o['objection'])} | {md_cell(o['answer'])} | {md_cell(o['source'])} |" for o in p["objections"]]
        L += ["", f"**Versus AI SREs.** {p['versusAISRE']}", "", "**Benefits that land on two roles at once:**", ""]
        L += [f"- {x}" for x in p["crossPersona"]]
        L += ["", "**Must not claim:**", ""] + [f"- {x}" for x in p["mustNotClaim"]] + [""]
    return "\n".join(L) + "\n"


def loop_md():
    s = research["statusLoop"]
    L = ["# The status loop: a manager asks, the investigator is never interrupted", "",
         "Verified against the manager connector's code (`libs/mcp-gateway`, `apps/core-api/src/mcp-gateway`). The",
         "manager speaks to their own AI app; the app calls Landfall's read-only tools and answers from the room's own",
         "record. Landfall never receives audio, and the connector cannot approve, execute, page or message anyone.", "",
         "## What a manager can ask", "", "| Spoken question | Tools | What comes back | Supported | Code |", "|---|---|---|---|---|"]
    L += [f"| {md_cell(q['spokenQuestion'])} | {md_cell(', '.join(q['tools']))} | {md_cell(q['whatComesBack'])} | {q['supported']} | {md_cell(q['codeRef'])} |"
          for q in s["questions"]]
    L += ["", "## Short and long remediation", "", s["remediation"], "", "## Who did what", "", s["whoDidWhat"], "",
          "## Voice", "", s["voice"], "", "## What the investigator gains", "", s["investigatorGain"], "",
          "## What the manager gains", "", s["managerGain"], "", "## Limits (true today)", ""]
    L += [f"- {x}" for x in s["limits"]]
    L += ["", "## Recording plan (R1 now, R2 in a fresh take)", ""] + [f"{i + 1}. {x}" for i, x in enumerate(s["recordingPlan"])]
    return "\n".join(L) + "\n"


def checking_md():
    L = ["# How the playbook was checked", "",
         "Each series ran the same pipeline: a planner chose the videos from the investor set and the footage map; one",
         "agent drafted each video; three independent reviewers read the whole series (market and investor alignment;",
         "product truth and demo feasibility; clarity of explanation, marketing and demo); every draft was revised",
         "against its findings; two evaluators scored the revisions; failures were fixed. Then a final verification",
         "re-scored every video with two fresh evaluators, fixing and re-scoring failures for up to three rounds.",
         "When the Context tab shipped as a ledger (2026-09-30), every entry was re-checked against it on the live product,",
         "and the last round's required fixes were applied then, without another scoring round. Every video was then cut",
         "by one editor agent and checked frame by frame by a second, independent reviewer that could fix and re-render.", ""]
    for kind, label in SERIES_ORDER:
        r, v = review[kind], verification[kind]
        ids = [e["id"] for e in VIDEOS[kind]]
        both = [i for i in ids if passed(kind, i)]
        after = [i for i in ids if not passed(kind, i) and fixed_after(kind, i)]
        cut = [i for i in ids if i in production]
        qa = [i for i in cut if production[i]["qaPass"]]
        held = [i for i in cut if production[i]["held"]]
        L += [f"## {label}", "", f"Review: {r['findings']} findings, {r['mustFix']} must-fix. Scoring: {len(both)} of {len(ids)} passed both "
              f"evaluators in their last round" + (f"; the last round's fixes were applied to {', '.join(after)}" if after else "") + ". "
              f"Cut: {len(cut)} of {len(ids)}, {len(qa)} passed the independent QA" + (f"; held as pre-release: {', '.join(held)}" if held else "") + ".", ""]
        for h in v["history"]:
            L.append(f"- {h['summary']}")
        L += ["", "Series verdicts from the last full round:", ""]
        full = [x for x in v["history"] if x.get("full")] or v["history"]
        L += [f"- {ev['seriesVerdict']}" for ev in full[-1]["evaluations"]]
        L.append("")
    return "\n".join(L) + "\n"


os.makedirs(f"{OUT}/videos", exist_ok=True)
os.makedirs(f"{OUT}/research", exist_ok=True)
open(f"{OUT}/README.md", "w").write(index_md())
for kind, label in SERIES_ORDER:
    for e in VIDEOS[kind]:
        open(f"{OUT}/videos/{e['id']}.md", "w").write(video_md(kind, e, label))
open(f"{OUT}/research/roles.md", "w").write(roles_md())
open(f"{OUT}/research/status-loop.md", "w").write(loop_md())
open(f"{OUT}/research/checking.md", "w").write(checking_md())


# ------------------------------------------------------------------ HTML (the shareable page)
def h(s):
    return html.escape(str(s))


def pill(ok):
    return '<span class="pill good">passes</span>' if ok else '<span class="pill warn">see notes</span>'


def status_pills(kind, vid):
    ev = ('<span class="pill good">both evaluators</span>' if passed(kind, vid) else
          '<span class="pill neutral">last fixes applied</span>' if fixed_after(kind, vid) else '<span class="pill warn">see notes</span>')
    p = production.get(vid)
    cut = ('<span class="pill neutral">not cut</span>' if not p else '<span class="pill warn">pre-release cut</span>' if p["held"]
           else '<span class="pill good">cut · QA passed</span>' if p["qaPass"] else '<span class="pill crit">QA open</span>')
    return ev + " " + cut


def poster(vid):
    f = f"{DATA}/posters/{vid}.jpg"
    if not os.path.exists(f):
        return ""
    return f'<img class="poster" alt="A still from the finished cut" loading="lazy" src="data:image/jpeg;base64,{base64.b64encode(open(f, "rb").read()).decode()}">'


CSS = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "playbook.css")).read()
parts = [f"<title>Landfall Video Playbook</title>",
         '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
         '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Silkscreen:wght@400;700&family=IBM+Plex+Sans:ital,wght@0,400;0,600;1,400&family=IBM+Plex+Mono:wght@400;500&display=swap">',
         f"<style>{CSS}</style>", '<div class="wrap">']
total = sum(len(v) for v in VIDEOS.values())
ids_all = [e["id"] for k in VIDEOS for e in VIDEOS[k]]
ncut = sum(1 for i in ids_all if i in production and production[i]["qaPass"] and not production[i]["held"])
nheld = sum(1 for i in ids_all if i in production and production[i]["held"])
parts.append(f"""<header class="top"><div class="eyebrow">Video playbook</div><h1>Landfall Video Playbook</h1>
<p class="lead">{total} short videos, one idea each, on the investor set's positioning: Landfall is the shared context layer for live incidents.
Each opens on a piece of incident fragmentation, shows how Landfall consolidates it, and proves it with a demo cut from the recorded production room.
Every video was drafted, reviewed on three lenses, revised and scored by independent evaluators, then cut and checked frame by frame:
{ncut} of {total} are finished cuts that passed QA{f", and {nheld} are pre-release cuts held until a recording exists" if nheld else ""}.</p>
<nav class="toc" aria-label="Contents"><div class="eyebrow">Contents</div><ol>
<li><a href="#feature">Feature series: {h(series['feature']['title'])}</a></li><li><a href="#wiifm">What's in it for me: {h(series['wiifm']['title'])}</a></li>
<li><a href="#roles">What each role gets</a></li><li><a href="#loop">The status loop, verified</a></li><li><a href="#checking">How it was checked</a></li></ol></nav></header>""")

for kind, label in SERIES_ORDER:
    s = series[kind]
    parts.append(f'<section id="{kind}"><div class="section-head"><div class="eyebrow">{h(label)}</div><h2>{h(s["title"])}</h2></div>'
                 f'<p class="thesis">{h(s["thesis"])}</p><div class="tablewrap"><table class="list"><thead><tr><th>Video</th><th>For</th><th class="num">Length</th><th>Status</th></tr></thead><tbody>')
    for e in VIDEOS[kind]:
        parts.append(f'<tr><td><a href="#{h(e["id"])}">{h(e["title"])}</a></td><td>{h((e.get("persona") or e.get("audience", ""))[:110])}</td>'
                     f'<td class="num">{fmt_t(production[e["id"]]["durationSec"] if e["id"] in production else e["runtimeSec"])} s</td><td>{status_pills(kind, e["id"])}</td></tr>')
    parts.append("</tbody></table></div>")
    parts.append(f'<details class="more"><summary>Release order and what was dropped</summary><p>{h(s["releaseOrder"])}</p><ul>'
                 + "".join(f"<li>{h(x)}</li>" for x in s.get("dropped", [])) + "</ul></details>")
    for e in VIDEOS[kind]:
        scenes = "".join(
            f'<tr><td class="num">{s_["n"]}</td><td class="num">{fmt_t(s_["startSec"])}&ndash;{fmt_t(float(s_["startSec"]) + float(s_["durSec"]))}</td>'
            f'<td><span class="purpose">{h(s_["purpose"])}</span></td><td>{h(s_["visual"])}</td><td class="src">{h(src_text(s_))}</td>'
            f'<td class="vo">{h(s_["narration"])}</td><td>{h(s_["onScreenText"])}</td></tr>' for s_ in e["scenes"])
        scores = "".join(
            f'<tr><td>{h(w)}</td>' + "".join(f'<td class="num">{r[k]}</td>' for k, _ in DIMS)
            + f'<td>{"yes" if r["truthful"] else "no"}</td><td>{pill(r["pass"])}</td></tr>' for w, r in last_scores(kind, e["id"]))
        wiifm = ("<h4>What's in it for them</h4><ul>" + "".join(f"<li>{h(x)}</li>" for x in e["whatsInItForThem"]) + "</ul>") if e.get("whatsInItForThem") else ""
        pr = production.get(e["id"])
        rec = (f'<div class="callout warn"><p><strong>Pre-release cut, not for publishing.</strong> {h(pr["heldReason"])}</p></div>' if pr and pr["held"] else "")
        cutd = ""
        if pr:
            cutd = (f'<details><summary>The cut: {fmt_t(pr["durationSec"])} s, {"passed" if pr["qaPass"] else "did not pass"} the independent QA</summary>'
                    f'<p>Built 2026-09-30 from this entry by <code>demos/recording/build_video.py</code>; its EDL and slides are in '
                    f'<code>demos/video-playbook/cuts/{h(e["id"])}/</code>. A second reviewer checked the finished file frame by frame and could fix and re-render it.</p>'
                    + (f'<h4>Open items for the operator</h4><ul>{"".join(f"<li>{h(x)}</li>" for x in pr["openItems"])}</ul>' if pr["openItems"] else "")
                    + "</details>")
        after = fixed_after(kind, e["id"])
        afterh = (f'<p class="muted">Applied after this round, during the Context-tab update, not re-scored:</p><ul>{"".join(f"<li>{h(x)}</li>" for x in after)}</ul>' if after else "")
        parts.append(f"""<article class="video" id="{h(e['id'])}">
<div class="vhead"><span class="vid">{h(e['id'])}</span><h3>{h(e['title'])}</h3><span class="meta">{fmt_t(pr['durationSec'] if pr else e['runtimeSec'])} s · {e['wordCount']} words · {h(e.get('persona') or e.get('audience', ''))}</span></div>
<div class="vtop">{poster(e['id'])}<div><p class="remember">{h(e['oneLine'])}</p>
<p class="hook"><span class="k">Hook</span> {h(e['hook'])}</p><p>{status_pills(kind, e['id'])}</p></div></div>
{wiifm}
<div class="grid2"><div><h4>The differentiator</h4><p>{h(e['differentiator'])}</p></div><div><h4>Versus AI SREs</h4><p>{h(e['versusAISRE'])}</p></div></div>
{rec}
<details open><summary>Scenes</summary><div class="tablewrap"><table class="scenes"><thead><tr><th>#</th><th>Seconds</th><th>Purpose</th><th>On screen</th><th>Source</th><th>Voiceover</th><th>On-screen text</th></tr></thead><tbody>{scenes}</tbody></table></div></details>
{cutd}
<details><summary>Transcript</summary><blockquote>{h(e['transcript'])}</blockquote></details>
<details><summary>Demo, call to action and disclosure</summary><p><strong>The demo shows.</strong> {h(e['demoShows'])}</p><p><strong>Call to action.</strong> {h(e['cta'])}</p><p><strong>Disclosure.</strong> {h(e['disclosure'])}</p></details>
<details><summary>Must not say</summary><ul>{''.join(f'<li>{h(x)}</li>' for x in e['mustNotSay'])}</ul></details>
<details><summary>Production notes and risks</summary><p>{h(e['productionNotes'])}</p><p><strong>Risks.</strong> {h(e['risks'])}</p></details>
<details><summary>Where each claim comes from</summary><div class="tablewrap"><table><thead><tr><th>Claim</th><th>Source</th></tr></thead><tbody>{''.join(f'<tr><td>{h(a["claim"])}</td><td class="src">{h(a["source"])}</td></tr>' for a in e['alignment'])}</tbody></table></div></details>
<details><summary>Final check</summary><div class="tablewrap"><table><thead><tr><th>Evaluator</th>{''.join(f'<th class="num">{n}</th>' for _, n in DIMS)}<th>Truthful</th><th>Pass</th></tr></thead><tbody>{scores}</tbody></table></div>{afterh}</details>
</article>""")
    parts.append("</section>")

# roles
parts.append('<section id="roles"><div class="section-head"><div class="eyebrow">Research</div><h2>What each role gets</h2></div>')
for p in research["personas"]:
    if not p:
        continue
    parts.append(f"""<article class="role"><h3>{h(p['persona'])}</h3><p>{h(p['whoTheyAre'])}</p><p class="muted">{h(p['theirIncidentToday'])}</p>
<details><summary>What's in it for them ({len(p['benefits'])})</summary><div class="tablewrap"><table><thead><tr><th>Benefit</th><th>Instead of</th><th>Feature</th><th>Status</th></tr></thead><tbody>
{''.join(f'<tr><td>{h(b["benefit"])}</td><td>{h(b["whatTheyDoInstead"])}</td><td>{h(b["feature"])}</td><td><span class="pill {"good" if b["status"] == "shipped-and-recorded" else "neutral" if b["status"].startswith("shipped") else "warn"}">{h(b["status"])}</span></td></tr>' for b in p['benefits'])}
</tbody></table></div></details>
<details><summary>Pains ({len(p['pains'])})</summary><ul>{''.join(f'<li><b>{h(x["plane"])}</b>: {h(x["pain"])} <span class="src">{h(x["evidence"])}</span></li>' for x in p['pains'])}</ul></details>
<details><summary>Metrics ({len(p['metrics'])})</summary><ul>{''.join(f'<li>{h(m["metric"])} <span class="src">{h(m["source"])}</span> {"" if m["safeForPublicVideo"] else "<span class=\"pill warn\">not for public video</span>"}</li>' for m in p['metrics'])}</ul></details>
<details><summary>Objections ({len(p['objections'])})</summary><ul>{''.join(f'<li><b>{h(o["objection"])}</b> {h(o["answer"])} <span class="src">{h(o["source"])}</span></li>' for o in p['objections'])}</ul></details>
<details><summary>Versus AI SREs, and what not to claim</summary><p>{h(p['versusAISRE'])}</p><ul>{''.join(f'<li>{h(x)}</li>' for x in p['mustNotClaim'])}</ul></details></article>""")
parts.append("</section>")

L = research["statusLoop"]
parts.append(f"""<section id="loop"><div class="section-head"><div class="eyebrow">Research</div><h2>The status loop, verified</h2></div>
<p class="thesis">A manager asks their own AI app, by voice, what is happening. The app calls Landfall's read-only connector and answers from the room's own record, so no investigator is pulled out of their work. Checked question by question against the connector's code.</p>
<div class="tablewrap"><table><thead><tr><th>Spoken question</th><th>What comes back</th><th>Supported</th></tr></thead><tbody>
{''.join(f'<tr><td>{h(q["spokenQuestion"])}</td><td>{h(q["whatComesBack"])}<div class="src">{h(", ".join(q["tools"]))} · {h(q["codeRef"])}</div></td><td><span class="pill {"good" if q["supported"] == "yes" else "warn" if q["supported"] == "partly" else "crit"}">{h(q["supported"])}</span></td></tr>' for q in L['questions'])}
</tbody></table></div>
<div class="grid2"><div class="box"><h4>Short and long remediation</h4><p>{h(L['remediation'])}</p></div><div class="box"><h4>Who did what</h4><p>{h(L['whoDidWhat'])}</p></div></div>
<details><summary>Voice, and what each seat gains</summary><p>{h(L['voice'])}</p><p><strong>Investigator.</strong> {h(L['investigatorGain'])}</p><p><strong>Manager.</strong> {h(L['managerGain'])}</p></details>
<details open><summary>Limits, true today</summary><ul>{''.join(f'<li>{h(x)}</li>' for x in L['limits'])}</ul></details>
<details><summary>Recording plan</summary><ol>{''.join(f'<li>{h(x)}</li>' for x in L['recordingPlan'])}</ol></details></section>""")

parts.append(f"""<section id="checking"><div class="section-head"><div class="eyebrow">Method</div><h2>How it was checked</h2></div>
<p class="thesis">Planner, one drafting agent per video, three independent reviewers across the whole series (market and investor alignment; product truth and demo feasibility; clarity of explanation, marketing and demo), revision, two evaluators, fixes; then a final verification with two fresh evaluators, fixing and re-scoring for up to three rounds.</p>
<div class="grid2">{''.join(f'<div class="box"><h4>{h(lbl)}</h4><p>Review: {review[k]["findings"]} findings, {review[k]["mustFix"]} must-fix.</p><ul>' + ''.join(f'<li>{h(x["summary"])}</li>' for x in verification[k]["history"]) + '</ul></div>' for k, lbl in SERIES_ORDER)}</div></section>""")
parts.append('<footer><p>Built from the investor set in <code>pitch/</code> and the recorded room in <code>demos/recording/</code>. The same playbook lives in the repo at <code>demos/video-playbook/</code>.</p></footer></div>')
open(f"{OUT}/playbook.html", "w").write("\n".join(parts))
print(f"wrote {OUT}: README.md, {total} video pages, 3 research pages, playbook.html")
