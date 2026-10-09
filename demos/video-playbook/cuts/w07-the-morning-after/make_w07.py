# make_w07.py: writes the slides for w07 "The morning after" and its edl.json.
#   python3 make_w07.py measure   -> renders the phone pages and prints block boxes (boxes.json)
#   python3 make_w07.py           -> writes slides/*.html and edl.json from boxes.json
# The phone screens are an Illustration: the answer text is copied verbatim from the 'result' field of the
# connector traces (~/.landfall-demo/manager/runs/R1-P1.jsonl, R1-P2.jsonl); nothing is retyped.
import html, json, math, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SL = os.path.join(HERE, "slides")
KIT = "/Users/pickjonathan/WorkSpace/landfall/demos/video-playbook/build/slidekit.css"
RUNS = os.path.expanduser("~/.landfall-demo/manager/runs/")
os.makedirs(SL, exist_ok=True)
FPS = 30

Q = {"R1-P1": "How did Landfall 166 end?",
     "R1-P2": "In Landfall, who worked on Landfall 166, and who did what?"}


def reply(name):
    for line in open(RUNS + name + ".jsonl"):
        o = json.loads(line)
        if o.get("type") == "result":
            return o["result"]


def inline(s):
    s = html.escape(s, quote=False)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", s)
    return s


def md(text):
    out, in_ul, n = [], False, 0
    for line in text.split("\n"):
        if line.startswith("- "):
            if not in_ul:
                out.append("<ul>")
                in_ul = True
            n += 1
            out.append(f'<li id="b{n}">' + inline(line[2:]) + "</li>")
            continue
        if in_ul:
            out.append("</ul>")
            in_ul = False
        if line.startswith("### "):
            n += 1
            out.append(f'<h3 id="b{n}">' + inline(line[4:]) + "</h3>")
        elif line.strip():
            n += 1
            out.append(f'<p id="b{n}">' + inline(line) + "</p>")
    if in_ul:
        out.append("</ul>")
    return "\n".join(out)


# The drawn phone screen: a generic chat look in the series palette (no real app's look or logo).
PHONE_CSS = """
.scr{width:393px;background:#07122f;color:#e8efff;font-family:'IBM Plex Sans',-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
.scr .top{height:54px}
.scr .bar{height:44px;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:16px;border-bottom:1px solid #1c3a86}
.scr .chat{padding:18px 18px 40px}
.scr .q{margin-left:auto;max-width:300px;background:#0f62fe;color:#fff;border-radius:18px;padding:10px 14px;font-size:15px;line-height:1.4;width:fit-content}
.scr .a{margin-top:18px;font-size:15px;line-height:1.45}
.scr .a p{margin:0 0 10px}
.scr .a h3{font-size:16px;margin:16px 0 6px;color:#fff}
.scr .a ul{margin:0 0 10px;padding-left:20px}
.scr .a li{margin:0 0 7px}
.scr .a b{color:#fff;font-weight:600}
.scr .a code{font-family:'IBM Plex Mono',ui-monospace,Menlo,monospace;font-size:13px;background:rgba(166,200,255,.14);color:#d0e2ff;border-radius:4px;padding:1px 4px}
"""


def phone_body(name):
    return (f'<div class="scr"><div class="top"></div><div class="bar">Assistant</div><div class="chat">'
            f'<div class="q" id="q">{html.escape(Q[name])}</div><div class="a">{md(reply(name))}</div></div></div>')


HEAD = f'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="{KIT}">'

# Stage: left column (Illustration, "Typed into Claude", the exact question, the source note), phone panel right.
SC = 2.6
PX, PY, PW, PH = 820, 60, 1022, 920
WIN = PH / SC  # CSS px of the phone page visible in the panel
STAGE_CSS = f"""
.col{{position:absolute;left:120px;top:120px;width:620px}}
.illl{{display:inline-block;font-family:var(--font-display);font-size:20px;letter-spacing:.14em;text-transform:uppercase;
      padding:8px 14px;border:2px solid currentColor;border-radius:6px;color:var(--watch)}}
.ty{{margin-top:34px;font-size:26px;color:var(--muted-dark)}}
.qq{{margin-top:12px;font-size:46px;line-height:1.18;font-weight:700;color:#fff;text-wrap:balance}}
.nt{{position:absolute;left:120px;top:640px;width:600px;font-size:25px;line-height:1.45;color:var(--muted-dark)}}
.nt .nw{{white-space:nowrap}}
.pan{{position:absolute;left:{PX}px;top:{PY}px;width:{PW}px;height:{PH}px;overflow:hidden;border-radius:44px;
      border:2px solid #1c3a86;background:#07122f;box-shadow:0 30px 90px rgba(0,0,0,.45)}}
.scr{{transform-origin:0 0}}
{PHONE_CSS}
"""
NOTE = ('Answer text is Claude\'s real reply through the <span class="nw">read-only</span> Landfall connector, '
        '29 Sep 2026. The phone screen is drawn for this video.')


def stage_html(name, top):
    return (HEAD + f"<style>{STAGE_CSS}</style><body class=\"dark\">"
            f'<div class="col"><div class="illl">Illustration</div><div class="ty">Typed into Claude</div>'
            f'<div class="qq">{html.escape(Q[name]).replace("Landfall 166", "Landfall&nbsp;166")}</div></div><div class="nt">{NOTE}</div>'
            f'<div class="pan"><div class="scr" style="transform:scale({SC}) translateY(-{top:.2f}px)">'
            + phone_body(name)[len('<div class="scr">'):] + "</div></body>")


# Slide p6-morning (Illustration): no wordmark, no counts.
MORNING_CSS = """
.ground{position:absolute;inset:0;background:linear-gradient(180deg,#001141 0%,#001d6c 78%,#0b3aa8 140%)}
.wrap{position:absolute;left:0;top:0;width:1920px;height:1080px;transform-origin:0 0}
.copy{position:absolute;left:120px;top:0;bottom:0;width:690px;display:flex;flex-direction:column;justify-content:center}
.k{font:400 22px/1 'Silkscreen',monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--watch);margin-bottom:28px}
.h{font-weight:700;font-size:66px;line-height:1.06;letter-spacing:-.015em}
.art{position:absolute;left:880px;top:250px;width:960px;height:640px}
.mc{position:absolute;background:#0a2166;border:1px solid #22418f;border-radius:16px;box-shadow:0 22px 60px rgba(0,0,0,.5);padding:18px 20px;font-size:18px}
.dim{opacity:.62}
.hd{display:flex;align-items:center;gap:10px;font-weight:600;font-size:19px;color:#d6dde4;margin-bottom:12px}
.src{font:600 12px/1 'IBM Plex Mono',ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;padding:5px 8px;border-radius:6px;background:#202a36;color:var(--haze)}
.msg{display:flex;gap:11px;align-items:flex-start;margin:10px 0;line-height:1.35;color:#c9d1d9}
.av{width:28px;height:28px;border-radius:50%;flex:none;font:700 11px/28px 'IBM Plex Sans',sans-serif;text-align:center;color:#0b0f14}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.tile{height:78px;border-radius:9px;background:#1b2430}
.lbl{position:absolute;font:600 14px/1 'IBM Plex Mono',monospace;letter-spacing:.1em;text-transform:uppercase;color:#7f9bd6}
.closed{position:absolute;display:flex;gap:14px}
.closed .t{width:92px;height:62px;border-radius:9px;background:#141b24;border:1px solid #22418f;position:relative;opacity:.55}
.closed .t::after{content:'session ended';position:absolute;left:0;right:0;bottom:-24px;text-align:center;font:500 12px/1 'IBM Plex Sans',sans-serif;color:#7f9bd6}
.closed .t::before{content:'';position:absolute;left:12px;right:12px;top:14px;height:3px;border-radius:2px;background:#2d3845;box-shadow:0 10px 0 #2d3845,0 20px 0 #2d3845}
.illm{position:absolute;font-family:var(--font-display);font-size:16px;letter-spacing:.14em;text-transform:uppercase;
      padding:7px 12px;border:2px solid currentColor;border-radius:6px;color:var(--watch)}
"""


def av(txt, color):
    return f'<span class="av" style="background:{color}">{txt}</span>'


ART = f"""
<div class="mc dim" style="left:0;top:60px;width:430px;transform:rotate(-1.8deg)">
  <div class="hd">#inc-checkout <span class="src">Slack thread</span></div>
  <div class="msg">{av('AL', '#f1c21b')}<span>is it the CDN again?</span></div>
  <div class="msg">{av('MS', '#be95ff')}<span>sent you a screenshot in DM</span></div>
  <div class="msg">{av('DK', '#ff7eb6')}<span>pushing the config now</span></div>
  <div class="msg">{av('RB', '#78a9ff')}<span>resolved?</span></div>
</div>
<div class="mc dim" style="left:500px;top:20px;width:400px;transform:rotate(2deg)">
  <div class="hd">Bridge call, ended <span class="src">Video call</span></div>
  <div class="tiles"><div class="tile"></div><div class="tile"></div><div class="tile"></div>
  <div class="tile"></div><div class="tile"></div><div class="tile"></div></div>
</div>
<div class="lbl" style="left:540px;top:330px">Agent sessions</div>
<div class="closed" style="left:540px;top:366px"><div class="t"></div><div class="t"></div><div class="t"></div></div>
<div class="illm" style="left:40px;top:430px">Illustration</div>
"""


def morning_html(crop=None):
    tf = ""
    if crop:
        x, y, w, h = crop
        s = 1920 / w
        tf = f' style="transform:translate({-x * s:.2f}px,{-y * s:.2f}px) scale({s:.5f})"'
    return (HEAD + f"<style>{MORNING_CSS}</style><body class=\"dark\"><div class=\"wrap\"{tf}>"
            f'<div class="copy"><div class="k">The morning after</div><div class="h">Who did what?</div></div>'
            f'<div class="art">{ART}</div></div></body>')


# End card.
END_CSS = """
.c{position:absolute;left:180px;top:150px;right:180px}
.eb{font-family:var(--font-display);font-size:24px;letter-spacing:.14em;text-transform:uppercase;color:var(--foam)}
.t{margin-top:26px;font-weight:700;font-size:92px;line-height:1.04;letter-spacing:-.015em;color:#fff}
.s{margin-top:28px;font-size:38px;line-height:1.3;color:var(--sky)}
.cta{margin-top:34px;font-size:36px;font-weight:600;color:var(--foam)}
.ai{margin-top:30px;font-size:27px;color:#7f9bd6}
.f{position:absolute;left:180px;right:180px;bottom:120px;font-size:24px;line-height:1.45;color:var(--muted-dark);text-wrap:balance}
"""
FOOT = ("Simulated outage on a sandbox, on real accounts. Every prompt and click in the room was scripted and typed by a tool. "
        "One scene recorded in a second take on the same product. Synthesized narrator voice. The phone screens are an "
        "illustration: the questions were typed from a responder's own account, and the answer text is Claude's real reply "
        "through the read-only Landfall connector, 29 Sep 2026.")


def end_html():
    return (HEAD + f"<style>{END_CSS}</style><body class=\"dark\"><div class=\"c\">"
            '<div class="eb">Landfall. The shared context layer for live incidents.</div>'
            '<div class="t">It was written down<br>while they worked.</div>'
            '<div class="s">The morning after, ask your own Claude.</div>'
            '<div class="cta">Book a walkthrough at landfalls.ai</div>'
            '<div class="ai">Have an AI SRE? It still hands over the first direction.</div></div>'
            f'<div class="f">{FOOT}</div></body>')


def w(name, doc):
    with open(os.path.join(SL, name), "w", encoding="utf-8") as f:
        f.write(doc)


def measure():
    for n in Q:
        w(f"_phone-{n}.html", HEAD + f"<style>{PHONE_CSS}html,body{{width:393px;height:auto;overflow:visible}}</style><body>"
          + phone_body(n) + "</body>")
    w("_morning.html", morning_html())
    js = r"""
import { createRequire } from 'node:module';
const { chromium } = createRequire('/Users/pickjonathan/WorkSpace/landfall/package.json')('@playwright/test');
const fs = await import('node:fs');
const b = await chromium.launch();
const out = {};
for (const n of ['R1-P1', 'R1-P2']) {
  const p = await b.newPage({ viewport: { width: 393, height: 852 } });
  await p.goto('file://' + process.argv[2] + '/_phone-' + n + '.html', { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  out[n] = await p.evaluate(() => [...document.querySelectorAll('[id]')].map(e => { const r = e.getBoundingClientRect(); return [e.id, Math.round(r.top), Math.round(r.bottom)]; }));
  await p.close();
}
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('file://' + process.argv[2] + '/_morning.html', { waitUntil: 'load' });
await p.evaluate(() => document.fonts.ready);
out.art = await p.evaluate(() => { let x0=1e9,y0=1e9,x1=0,y1=0; for (const e of document.querySelectorAll('.art > *')) { const r = e.getBoundingClientRect(); x0=Math.min(x0,r.left); y0=Math.min(y0,r.top); x1=Math.max(x1,r.right); y1=Math.max(y1,r.bottom+(e.classList.contains('closed')?26:0)); } return [x0,y0,x1,y1].map(Math.round); });
await b.close();
fs.writeFileSync(process.argv[2] + '/../boxes.json', JSON.stringify(out));
console.log(JSON.stringify(out));
"""
    open(os.path.join(HERE, "_measure.mjs"), "w").write(js)
    subprocess.run(["node", os.path.join(HERE, "_measure.mjs"), SL], check=True)


def ease(u):
    return u * u * (3 - 2 * u)


def frames(k):
    """A still of exactly k frames: dur k/30, with k never 2 mod 3 (the builder rounds dur to 3 decimals and
    compose draws frames while t < dur, so a k/30 that rounds up would draw one frame extra)."""
    assert k % 3 != 2, k
    return round(k / FPS - 0.0004, 4)


def main():
    bx = json.load(open(os.path.join(HERE, "boxes.json")))
    p1 = {i: (t, b) for i, t, b in bx["R1-P1"]}
    p2 = {i: (t, b) for i, t, b in bx["R1-P2"]}
    # Windows (CSS px of the phone page): scene 2 from just above b1, then from just above b2 (never reaching b6);
    # scene 3 from just above b2 (never showing b1), then from just above b8 (never reaching b13).
    s2a, s2b = p1["b1"][0] - 6, p1["b2"][0] - 5
    s3a, s3b = p2["b2"][0] - 6, p2["b8"][0] - 6
    assert s2b + WIN < p1["b6"][0], (s2b + WIN, p1["b6"])
    assert s2a + WIN < p1["b6"][0]
    assert s3a > p2["b1"][1], (s3a, p2["b1"])
    assert s3b + WIN < p2["b13"][0], (s3b + WIN, p2["b13"])
    print("windows", s2a, s2b, s3a, s3b, "win", round(WIN, 1), "P1 b5 bottom", p1["b5"][1], "P1 b6", p1["b6"][0])

    # Punch-in crop for scene 1: the art (cards, sessions and the Illustration label) scaled into output y 150 to 880,
    # so nothing of it reaches the bottom band and the tag keeps its corner.
    x0, y0, x1, y1 = bx["art"]
    s_ = (880 - 150) / (y1 - y0)
    w_ = 1920 / s_
    h_ = w_ * 9 / 16
    crop = [round((x0 + x1) / 2 - w_ / 2), round(y0 - 150 / s_), round(w_), round(h_)]
    print("art", bx["art"], "punch-in crop", crop)

    for f in os.listdir(SL):
        if f.startswith(("s2-", "s3-")):
            os.remove(os.path.join(SL, f))
    w("p6-morning.html", morning_html())
    w("p6-morning-in.html", morning_html(crop))
    w("end.html", end_html())

    segs = []

    def still(html_name, k, vo=None, overlays=None):
        seg = {"kind": "slide", "html": f"slides/{html_name}", "dur": frames(k)}
        if vo:
            seg["vo"] = vo
        if overlays:
            seg["overlays"] = overlays
        segs.append(seg)

    def scroll(prefix, name, top0, top1, n):
        """n one-frame stills stepping the window top from top0 to top1 on an ease-in-out."""
        for j in range(1, n + 1):
            top = top0 + (top1 - top0) * ease(j / (n + 1))
            fn = f"{prefix}-{j:02d}.html"
            w(fn, stage_html(name, top))
            still(fn, 1)

    # Scene 1 (6.8 s): the hook slide, full frame for the question, then a punch-in on the three cards.
    still("p6-morning.html", 93, vo=[{"at": 0.45, "text": "The morning after, who did what?"}],
          overlays=[{"type": "tag", "text": "The morning after", "from": 0, "to": 4.5}])
    still("p6-morning-in.html", 112, vo=[{"at": 0.05, "text": "The Slack thread and closed agent sessions won't say."}],
          overlays=[{"type": "tag", "text": "The morning after", "from": 0, "to": round(4.5 - 93 / FPS, 3)}])
    # Scene 2 (9.0 s): hold A 4.2 s, then a cut to hold B to 9.0 s. (The builder composes a one-frame still as
    # zero frames, since concat estimates a segment's length from its frame count, so a stepped scroll is not
    # possible; the entry's "two still holds" option is used, as a cut.) The line starts 0.5 s into the scene and
    # runs across the cut, so it is laid on hold B with a negative start.
    w("s2-a.html", stage_html("R1-P1", s2a))
    w("s2-b.html", stage_html("R1-P1", s2b))
    still("s2-a.html", 126)
    still("s2-b.html", 270 - 126, vo=[{"at": round(0.5 - 126 / FPS, 4),
                                     "text": "Now ask your own Claude. Landfall speaks MCP, the plug AI apps use, and answers from the incident's war room."}])
    # Scene 3 (7.0 s): hold A 3.5 s (jhonny), a cut to hold B 3.5 s (pickjonathan); the line starts 0.5 s in.
    w("s3-a.html", stage_html("R1-P2", s3a))
    w("s3-b.html", stage_html("R1-P2", s3b))
    still("s3-a.html", 105)
    still("s3-b.html", 210 - 105, vo=[{"at": round(0.5 - 105 / FPS, 4),
                                     "text": "It names who did what, person by person, and when."}])
    # Scene 4 (7.0 s): room 166's Ledger in the Context tab (take 3 session), static span.
    segs.append({"kind": "footage", "stream": "bj3", "from": "22:09:00.6", "to": "22:09:07.6", "crop": [340, 846, 1500, 844],
                 "vo": [{"at": 0.5, "text": "In the shared context, each finding shows whose agent posted it, who confirmed it, and why."}],
                 "overlays": [{"type": "labels", "items": [{"text": "In the room, the Context tab", "x": 1300, "y": 540},
                                                           {"text": "Simulated outage, scripted by a tool", "x": 1300, "y": 582}]}]})
    # Scene 5 (6.5 s): take 2 chat after resolve. The 'Advanced to ...' row (it carries an em dash) is masked:
    # source box x 2088, y 1158, w 580, h 38 mapped through the crop [1874, 1026, 992, 558] to the output frame.
    cx5, cy5, cw5 = 1874, 1026, 992
    s5 = 1920 / cw5
    mask = {"type": "mask", "x": math.floor((2088 - cx5) * s5), "y": math.floor((1158 - cy5) * s5),
            "w": math.ceil(580 * s5) + 1, "h": math.ceil(38 * s5) + 1, "color": "#161616"}
    segs.append({"kind": "footage", "stream": "bj", "from": "10:16:50.0", "to": "10:16:56.5", "crop": [cx5, cy5, cw5, 558],
                 "vo": [{"at": 0.5, "text": "The room also shows who recorded the fix, who closed it, and what a person kept."}],
                 "overlays": [mask, {"type": "labels", "items": [{"text": "In the room", "x": 1488, "y": 530},
                                                                 {"text": "Simulated outage, scripted by a tool", "x": 1488, "y": 572}]}]})
    # Scene 6 (8.5 s): end card with the disclosure foot.
    still("end.html", 255, vo=[{"at": 0.5, "text": "Nobody had to rebuild it. It was written down while they worked."}])

    edl = {"id": "w07-the-morning-after", "voice": "af_heart", "segments": segs}
    json.dump(edl, open(os.path.join(HERE, "edl.json"), "w"), indent=1)
    tot = sum(s.get("dur", 0) for s in segs if s["kind"] == "slide") + 7.0 + 6.5
    print("segments", len(segs), "planned total", round(tot, 2))


if __name__ == "__main__":
    if sys.argv[1:] == ["measure"]:
        measure()
    else:
        main()
