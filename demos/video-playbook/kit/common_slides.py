# common_slides.py: the shared story slides for the playbook videos, in Storm to Shore (from cut4's slides4.py, with the release-gate copy fixes), one HTML document each.
# Rendered to PNG by captions.mjs (kind "html"). Same palette as the app's dark theme and the
# cut's captions: ground #0b0f14, mint #7ee2b8 for Landfall, amber for what went missing.
import os

OUT = os.path.join(os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo")), "cuts", "common", "slides")
os.makedirs(OUT, exist_ok=True)

CSS = """
@import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;0,700;1,400&family=IBM+Plex+Mono:wght@400;500;600&family=Silkscreen:wght@400;700&family=Press+Start+2P&display=swap');
:root{--ground:#001141;--surface:#0a2166;--surface2:#0e2a78;--line:#22418f;--ink:#eef4ff;--body:#d0e2ff;--muted:#a6c8ff;
      --faint:#7f9bd6;--mint:#3ddbd9;--amber:#f1c21b;--red:#ff8389;--blue:#78a9ff;--violet:#be95ff;--pink:#ff7eb6}
*{box-sizing:border-box}
html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:var(--ground);color:var(--ink);
          font-family:'IBM Plex Sans',-apple-system,'Helvetica Neue',sans-serif}
.frame{position:absolute;inset:0;background:linear-gradient(180deg,#001141 0%,#001d6c 78%,#0b3aa8 140%)}
.brand{position:absolute;left:120px;top:78px;display:flex;align-items:center;gap:14px;
       font:400 20px/1 'Press Start 2P',monospace;letter-spacing:.22em;color:var(--muted)}
.brand b{width:16px;height:16px;border:2px solid var(--mint);border-radius:4px;transform:rotate(45deg)}
.copy{position:absolute;left:120px;top:0;bottom:0;width:690px;display:flex;flex-direction:column;justify-content:center}
.k{font:400 22px/1 'Silkscreen',monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--mint);margin-bottom:28px}
.k.warn{color:var(--amber)}
.h{font-weight:700;font-size:66px;line-height:1.06;letter-spacing:-.015em;text-wrap:balance}
.p{margin-top:28px;font-size:29px;line-height:1.42;color:var(--body);text-wrap:pretty}
.art{position:absolute;left:880px;top:100px;width:960px;height:880px}
.card{position:absolute;background:var(--surface);border:1px solid var(--line);border-radius:16px;
      box-shadow:0 22px 60px rgba(0,0,0,.5);padding:18px 20px;font-size:18px}
.hd{display:flex;align-items:center;gap:10px;font-weight:650;font-size:19px;color:#d6dde4;margin-bottom:12px}
.hd .r{margin-left:auto;font-weight:500;font-size:15px;color:var(--muted)}
.src{font:600 12px/1 'IBM Plex Mono',ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;padding:5px 8px;
     border-radius:6px;background:#202a36;color:var(--muted)}
.msg{display:flex;gap:11px;align-items:flex-start;margin:10px 0;line-height:1.35;color:#c9d1d9}
.av{width:28px;height:28px;border-radius:50%;flex:none;font:700 11px/28px -apple-system,sans-serif;text-align:center;color:#0b0f14}
.mono{font:15px/1.55 'IBM Plex Mono',ui-monospace,monospace;color:#9da7b3;white-space:pre}
.att{margin-top:10px;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.att .img{height:120px;background:repeating-linear-gradient(135deg,#1c2531 0 14px,#18202b 14px 28px)}
.att .nm{padding:9px 12px;font-size:15px;color:var(--muted);background:#161d27}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.tile{height:78px;border-radius:9px;background:#1b2430;display:grid;place-items:center;font:700 18px/1 -apple-system,sans-serif;color:#6e7a88;position:relative}
.tile.on{box-shadow:inset 0 0 0 2px var(--mint);color:var(--mint)}
.tile small{position:absolute;bottom:6px;left:8px;font:500 11px/1 -apple-system,sans-serif;color:var(--faint)}
.term{position:absolute;background:#0d1117;border:1px solid var(--line);border-radius:14px;overflow:hidden;box-shadow:0 22px 60px rgba(0,0,0,.5)}
.term .bar{height:40px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#161d27;border-bottom:1px solid var(--line);
           font:600 15px/1 'IBM Plex Mono',ui-monospace,monospace;color:#aab4bf}
.term .bar i{width:10px;height:10px;border-radius:50%;background:#2d3845}
.term .bar .lock{margin-left:auto;display:flex;align-items:center;gap:7px;font:600 12px/1 ui-monospace,monospace;letter-spacing:.08em;
                 text-transform:uppercase;color:var(--amber)}
.lock u{display:inline-block;width:11px;height:9px;border:2px solid var(--amber);border-radius:2px;position:relative;text-decoration:none}
.lock u::before{content:'';position:absolute;left:1px;top:-8px;width:5px;height:6px;border:2px solid var(--amber);border-bottom:none;border-radius:5px 5px 0 0}
.term .body{padding:14px 18px;font:16px/1.6 'IBM Plex Mono',ui-monospace,monospace;color:#9da7b3;white-space:pre}
.term .body .u{color:#e6edf3}
.term .body .a{color:var(--mint)}
.term .body .x{color:var(--red)}
.stat{position:absolute;display:flex;align-items:baseline;gap:18px}
.stat .n{font-weight:750;font-size:76px;letter-spacing:-.02em;color:var(--amber)}
.stat .l{font-size:24px;line-height:1.35;color:var(--body);max-width:270px}
.gap{display:inline-block;padding:1px 8px;border:2px dashed var(--amber);border-radius:6px;color:var(--amber);font-weight:600}
.doc{position:absolute;background:#f3f1ec;color:#1f2328;border-radius:10px;box-shadow:0 30px 80px rgba(0,0,0,.6);padding:34px 38px}
.doc h3{margin:0 0 6px;font-size:28px}
.doc .meta{font-size:15px;color:#6e7781;margin-bottom:22px}
.doc h4{margin:20px 0 10px;font:700 14px/1 ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;color:#6e7781}
.doc .row{display:flex;gap:16px;font-size:20px;line-height:1.5;margin:6px 0}
.doc .row b{font:600 17px/1.75 ui-monospace,monospace;color:#57606a;width:70px;flex:none}
.doc .gap{border-color:#bf8700;color:#9a6700;background:#fff8c5}
.closed{position:absolute;display:flex;gap:14px}
.closed .t{width:92px;height:62px;border-radius:9px;background:#141b24;border:1px solid var(--line);position:relative;opacity:.55}
.closed .t::after{content:'session ended';position:absolute;left:0;right:0;bottom:-24px;text-align:center;font:500 12px/1 -apple-system,sans-serif;color:var(--faint)}
.closed .t::before{content:'';position:absolute;left:12px;right:12px;top:14px;height:3px;border-radius:2px;background:#2d3845;box-shadow:0 10px 0 #2d3845,0 20px 0 #2d3845}
.ill{position:absolute;right:90px;bottom:54px;font:500 18px/1 -apple-system,sans-serif;color:var(--faint)}
"""


def page(name, copy, art, extra=""):
    html = f"""<!doctype html><meta charset="utf-8"><style>{CSS}{extra}</style>
<div class="frame"></div><div class="brand"><b></b>LANDFALL</div>
<div class="copy">{copy}</div><div class="art">{art}</div>"""
    with open(os.path.join(OUT, f"{name}.html"), "w", encoding="utf-8") as f:
        f.write(html)


def av(txt, color):
    return f'<span class="av" style="background:{color}">{txt}</span>'


# 1. The response shatters
page("p1-shatter",
     '<div class="k warn">When production breaks</div><div class="h">The response shatters.</div>'
     '<div class="p">The conversation splits across Slack threads, a Zoom bridge and direct messages. Findings travel as pastes and screenshots.</div>',
     f"""
<div class="card" style="left:0;top:30px;width:470px;transform:rotate(-2deg)">
  <div class="hd">#inc-checkout <span class="src">Slack thread</span><span class="r">142 replies</span></div>
  <div class="msg">{av('AL', 'var(--amber)')}<span>seeing 5xx on checkout, anyone else?</span></div>
  <div class="msg">{av('RB', 'var(--blue)')}<span>is it the CDN again?</span></div>
  <div class="msg">{av('MS', 'var(--violet)')}<span>eu-west-1 looks the worst</span></div>
  <div class="msg">{av('DK', 'var(--pink)')}<span>who has the origin?</span></div>
  <div class="msg">{av('AL', 'var(--amber)')}<span>sent you a screenshot in DM</span></div>
</div>
<div class="card" style="left:505px;top:0;width:430px;transform:rotate(2.2deg)">
  <div class="hd">Bridge call <span class="src">Zoom</span><span class="r">9 on the call</span></div>
  <div class="tiles"><div class="tile">RB</div><div class="tile on">MS<small>sharing screen</small></div><div class="tile">DK</div>
  <div class="tile">AL<small>muted</small></div><div class="tile">JP</div><div class="tile">+4</div></div>
</div>
<div class="card" style="left:470px;top:330px;width:420px;transform:rotate(-1.6deg)">
  <div class="hd">MS <span class="src">Direct message</span></div>
  <div class="msg" style="margin:0">here's what my agent found</div>
  <div class="att"><div class="img"></div><div class="nm">Screenshot 2026-09-29 at 09.31.png</div></div>
</div>
<div class="card" style="left:30px;top:445px;width:420px;transform:rotate(1.4deg)">
  <div class="hd">DK <span class="src">Direct message</span></div>
  <div class="mono">$ grep -i error checkout.log
09:23:41 db pool size=0
09:23:41 exit 1, restarting
09:23:52 db pool size=0
... pasted, 400 more lines</div>
</div>
<div class="card" style="left:500px;top:690px;width:400px;transform:rotate(-2.4deg);border-color:#5a4a1e">
  <div class="hd">VP Engineering <span class="src">Teams</span></div>
  <div class="msg" style="margin:0">Any update? Customers are asking.</div>
</div>""")

# 2. Every responder brings their own agent
TERMS = [
    ("Claude Code", "on-call", "> which region failed first?\n<span class=a>●</span> eu-west-1, at 09:23.\n  The rest six minutes later."),
    ("Codex", "origin owner", "> why are the targets failing?\n<span class=a>●</span> v2.3.1 starts with a\n  DB pool size of 0."),
    ("Cursor", "backend", "> did the CDN invalidation\n  cause this?\n<span class=a>●</span> Checking the edge logs..."),
    ("Gemini CLI", "database", "> any connection errors?\n<span class=x>●</span> The pool looks exhausted.\n  Scale the database?"),
]
terms = ""
for n, (agent, who, body) in enumerate(TERMS):
    x, y = (n % 2) * 480, (n // 2) * 262
    terms += (f'<div class="term" style="left:{x}px;top:{y}px;width:455px;height:236px">'
              f'<div class="bar"><i></i><i></i><i></i>&nbsp;{agent} · {who}<span class="lock"><u></u>private</span></div>'
              f'<div class="body">{body.replace("> ", "<span class=u>&gt; </span>")}</div></div>')
page("p2-agents",
     '<div class="k warn">And now</div><div class="h">Every responder brings their own agent.</div>'
     '<div class="p">Each one investigates in a private session nobody else can see. What it finds is still passed around by DM.</div>',
     terms + """
<div class="stat" style="left:0;top:600px"><span class="n">39%</span><span class="l">of professional developers use Claude Code at work (JetBrains, Aug 2026)</span></div>
<div class="card" style="left:640px;top:575px;width:320px;transform:rotate(-1.5deg)">
  <div class="hd">DK <span class="src">Direct message</span></div>
  <div class="att" style="margin-top:0"><div class="nm" style="font-family:ui-monospace,monospace">codex-notes.md · pasted</div></div>
</div>
<div class="card" style="left:610px;top:715px;width:340px;transform:rotate(1.8deg)">
  <div class="hd">MS <span class="src">Direct message</span></div>
  <div class="msg" style="margin:0">my Claude says it's the CDN?</div>
</div>""")

# 3. The postmortem is archaeology
page("p3-archaeology",
     '<div class="k warn">Afterwards</div><div class="h">The postmortem is archaeology.</div>'
     '<div class="p">Two people chased the same hypothesis without knowing it. The record is dug out of scrollback and private transcripts that closed with the laptops. None of it reaches the next incident.</div>',
     """
<div class="doc" style="left:60px;top:40px;width:640px;transform:rotate(-1.2deg)">
  <h3>Postmortem: checkout 5xx</h3><div class="meta">Draft · reconstructed two days later</div>
  <h4>Timeline</h4>
  <div class="row"><b>09:23</b><span>Errors start in eu-west-1</span></div>
  <div class="row"><b>09:2?</b><span>Someone found a pool error <span class="gap">which session?</span></span></div>
  <div class="row"><b>??:??</b><span>Config changed by <span class="gap">who?</span></span></div>
  <div class="row"><b>10:1?</b><span>Recovered <span class="gap">why?</span></span></div>
  <h4>Root cause</h4>
  <div class="row"><span>See the Slack thread <span class="gap">which one?</span></span></div>
  <h4>What we learned</h4>
  <div class="row"><span class="gap">ask the on-call engineer</span></div>
</div>
<div class="card" style="left:560px;top:600px;width:360px;transform:rotate(2deg)">
  <div class="hd">Scrollback <span class="r">4,200 messages</span></div>
  <div class="mono" style="font-size:14px;color:#6e7a88">... is it the CDN again?
... sent you a screenshot
... who restarted origin-3?</div>
</div>
<div class="closed" style="left:70px;top:720px"><div class="t"></div><div class="t"></div><div class="t"></div><div class="t"></div><div class="t"></div></div>
""")

# 4. One live room: the loop
LOOP = """
<svg width="960" height="880" viewBox="0 0 960 880" role="img" aria-label="People and agents feed one war room; its shared context is the timeline, which becomes the postmortem and the organization memory, which feeds the next investigation">
 <defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
   <path d="M0,0 L10,5 L0,10 z" fill="#7ee2b8"/></marker>
   <marker id="ag" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#5c6773"/></marker></defs>
 <g font-family="-apple-system,'SF Pro Display',sans-serif">
  <text x="0" y="96" fill="#8b949e" font-size="15" font-weight="600" letter-spacing="2.4" font-family="ui-monospace,monospace">PEOPLE</text>
  <text x="0" y="350" fill="#8b949e" font-size="15" font-weight="600" letter-spacing="2.4" font-family="ui-monospace,monospace">AGENTS</text>
  CHIPS
  <rect x="330" y="150" width="330" height="200" rx="18" fill="#10231c" stroke="#7ee2b8" stroke-width="2.5"/>
  <text x="358" y="206" fill="#e6edf3" font-size="36" font-weight="700">War room</text>
  <text x="358" y="246" fill="#7ee2b8" font-size="22" font-weight="600">one shared context</text>
  <text x="358" y="292" fill="#9da7b3" font-size="18">messages, files, findings,</text>
  <text x="358" y="318" fill="#9da7b3" font-size="18">votes, fixes, voice</text>
  <rect x="740" y="170" width="220" height="110" rx="16" fill="#141b24" stroke="#2a3441" stroke-width="1.5"/>
  <text x="768" y="218" fill="#e6edf3" font-size="28" font-weight="700">Timeline</text>
  <text x="768" y="250" fill="#9da7b3" font-size="17">who said what, when</text>
  <rect x="740" y="560" width="220" height="110" rx="16" fill="#141b24" stroke="#2a3441" stroke-width="1.5"/>
  <text x="768" y="608" fill="#e6edf3" font-size="28" font-weight="700">Postmortem</text>
  <text x="768" y="640" fill="#9da7b3" font-size="17">written from the room</text>
  <rect x="330" y="540" width="330" height="150" rx="18" fill="#141b24" stroke="#2a3441" stroke-width="1.5"/>
  <text x="358" y="592" fill="#e6edf3" font-size="30" font-weight="700">Org memory</text>
  <text x="358" y="626" fill="#7ee2b8" font-size="20" font-weight="600">the second brain</text>
  <text x="358" y="660" fill="#9da7b3" font-size="17">what the team admitted</text>
  <line x1="664" y1="225" x2="734" y2="225" stroke="#7ee2b8" stroke-width="3" marker-end="url(#ar)"/>
  <line x1="850" y1="284" x2="850" y2="552" stroke="#7ee2b8" stroke-width="3" marker-end="url(#ar)"/>
  <line x1="736" y1="615" x2="668" y2="615" stroke="#7ee2b8" stroke-width="3" marker-end="url(#ar)"/>
  <line x1="495" y1="536" x2="495" y2="358" stroke="#7ee2b8" stroke-width="3" stroke-dasharray="9 8" marker-end="url(#ar)"/>
  <text x="512" y="440" fill="#7ee2b8" font-size="19" font-weight="600">the next</text>
  <text x="512" y="466" fill="#7ee2b8" font-size="19" font-weight="600">investigation</text>
  <text x="512" y="492" fill="#7ee2b8" font-size="19" font-weight="600">starts here</text>
 </g>
</svg>"""
chips, people = "", [("Jhonny", "#e3b341"), ("pickjonathan", "#6cb6ff"), ("A manager", "#f778ba")]
agents = [("Claude Code", "#e6edf3"), ("Codex", "#e6edf3"), ("Beacon", "#7ee2b8")]
for n, (label, color) in enumerate(people + agents):
    y = 118 + n * 58 + (80 if n >= 3 else 0)
    chips += (f'<rect x="0" y="{y}" width="220" height="44" rx="22" fill="#141b24" stroke="#2a3441"/>'
              f'<circle cx="24" cy="{y + 22}" r="8" fill="{color}"/>'
              f'<text x="42" y="{y + 29}" fill="#d6dde4" font-size="19" font-weight="600">{label}</text>'
              f'<line x1="224" y1="{y + 22}" x2="322" y2="{250 + (n - 2.5) * 14:.0f}" stroke="#5c6773" stroke-width="1.6" marker-end="url(#ag)"/>')
page("p4-room",
     '<div class="k">Landfall</div><div class="h">One live war room per incident.</div>'
     '<div class="p">Every finding lands in one room. Only admitted findings become the shared context, and the record of the room becomes the postmortem and the organization\'s memory.</div>',
     LOOP.replace("CHIPS", chips), ".art{top:190px}")

# 5. The next incident starts from what the team learned (illustration)
page("p5-next",
     '<div class="k">The next incident</div><div class="h">It starts from what this team learned.</div>'
     '<div class="p">Beacon checks the organization\'s memory before it raises a hypothesis, and cites what matched: the past incident, its context, and the fix that worked.</div>',
     """
<div class="card" style="left:40px;top:200px;width:860px;padding:0;overflow:hidden">
  <div style="display:flex;align-items:center;gap:14px;padding:18px 24px;border-bottom:1px solid var(--line);background:#161d27">
    <span style="font-weight:700;font-size:22px">Landfall 212</span><span style="color:var(--muted);font-size:19px">Checkout 5xx after a deploy, us-east-1</span>
    <span class="src" style="margin-left:auto;background:#3a2a10;color:var(--amber)">SEV2</span></div>
  <div style="padding:26px 28px">
    <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
      <span class="av" style="background:var(--mint);width:36px;height:36px;line-height:36px;font-size:13px">B</span>
      <span style="font-weight:700;font-size:21px">Beacon</span><span style="color:var(--muted);font-size:17px">hypothesis</span></div>
    <div style="font-size:23px;line-height:1.5;color:#d6dde4">The new release's hosts restart every minute with pool errors. This matches
      <b style="color:var(--ink)">Landfall 166</b>, where v2.3.1 started with <span style="font-family:ui-monospace,monospace;color:var(--mint)">DB_POOL_MAX=0</span>.</div>
    <div style="display:flex;gap:10px;margin-top:20px;flex-wrap:wrap">
      <span class="src" style="background:#10231c;color:var(--mint);font-size:14px;padding:8px 12px">Org memory · Landfall 166 · established</span>
      <span class="src" style="font-size:14px;padding:8px 12px">Checkout origin crash loop</span></div>
    <div style="margin-top:26px;padding:18px 20px;border-radius:12px;border:1px solid #1f6f4a;background:#0f1d18">
      <div style="font:600 14px/1 ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;color:var(--mint);margin-bottom:10px">Suggested fix · from Landfall 166</div>
      <div style="font-size:21px;line-height:1.45;color:#d6dde4">Restore the pool size to its last good value and keep the rollout paused. A person applies it.</div></div>
  </div>
</div>
<div class="ill" style="left:40px;right:auto;top:690px;bottom:auto">Illustration</div>""")

# The manifest captions.mjs renders: node captions.mjs slides.json img (from the cut dir).
import json
names = sorted(n for n in os.listdir(OUT) if n.endswith(".html"))
json.dump([{"id": n[:-5], "kind": "html", "file": os.path.join(OUT, n)} for n in names],
          open(os.path.join(os.path.dirname(OUT), "slides.json"), "w"), indent=1)
print("\n".join(names))
