# sync_mics.py: start two browsers' fake-microphone loops in phase, then check who the room hears.
#
# Each browser_rec seat was started with --fake-mic-file <its mic-<name>.wav> (make_dialog.py). Chrome
# starts reading that file from its first sample when the page captures the microphone (getUserMedia),
# and loops it. Two pages capture at unrelated moments, so their loops drift apart and the conversation
# garbles. This script fixes the phase:
#   1. installs a getUserMedia wrapper in both pages (addInitScript, plus the open document) that records
#      when capture started and, when a grid is set, holds the capture until the next grid point;
#   2. reloads the FIRST seat (the room joins voice on load) and reads when its capture started, G;
#   3. sets the grid {anchor: G, period: loop length} in the SECOND seat and clicks its Join button about
#      4.5 s before a grid point, so its capture lands on G + k * period. Measured offset on 2026-09-29: 35 ms.
# The hold must stay under about 6.5 s: the room's mic step times out after 8 s (voice/mediaRoom.ts).
#
#   python3 sync_mics.py sync   --period 35.5 [--first 7812 --second 7811]
#   python3 sync_mics.py sample [--secs 38]          who is lit in each browser, against the loop phase
#
# Precondition: the second seat is NOT in the voice conversation (its mic button reads "Join the voice
# conversation"). A room joins voice on page load, so either its voice token was refused on load (the
# edge's 429, which leaves the page out silently) or you reload it and it rejoins on its own; there is no
# leave control. Wait 15 s between reloads: a room load is about 40 GETs against a 60 per 10 s limit.
import argparse, json, time, urllib.request

WRAP_RECORD = r"""() => { const md = navigator.mediaDevices; if (!md || md.__wrapped) return;
  const orig = md.getUserMedia.bind(md);
  md.getUserMedia = async (c) => { const t = Date.now(); const s = await orig(c);
    (window.__gum ||= []).push({ call: t, ok: Date.now(), audio: !!(c && c.audio) }); return s; };
  md.__wrapped = true; }"""
WRAP_GRID = r"""() => { const md = navigator.mediaDevices; if (!md || md.__wrapped2) return;
  const inner = md.getUserMedia.bind(md);
  md.getUserMedia = async (c) => { let a = null; try { a = JSON.parse(localStorage.getItem('__gumGrid') || 'null'); } catch {}
    if (a && c && c.audio) { const now = Date.now(); const k = Math.ceil((now - a.anchor) / a.period); const wait = a.anchor + k * a.period - now;
      if (wait < 6500) await new Promise(r => setTimeout(r, wait)); (window.__gumWait ||= []).push(wait); }
    return inner(c); };
  md.__wrapped2 = true; }"""
INSTALL = ("async (page, { context }) => { for (const w of [%s, %s]) { await context.addInitScript(w); await page.evaluate(w); } return 'ok'; }"
           % (WRAP_RECORD, WRAP_GRID))
RELOAD = r"""async (page, { sleep }) => { const r0 = Date.now(); await page.reload({ waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 250; i++) { const g = await page.evaluate(() => window.__gum || []).catch(() => []);
    const a = g.find(x => x.audio); if (a) return { reloadAt: r0, ...a }; await sleep(100); }
  return { reloadAt: r0, error: 'no microphone capture in 25 s (was the voice token refused? see README)' }; }"""
GUM = r"""async (page, { sleep }) => { for (let i = 0; i < 150; i++) {
    const g = await page.evaluate(() => ({ gum: window.__gum || [], wait: window.__gumWait || [] }));
    const a = g.gum.find(x => x.audio); if (a) return { ...a, wait: g.wait }; await sleep(100); }
  return { error: 'no microphone capture' }; }"""
SAMPLE = r"""async (page, { sleep, args }) => { const out = [];
  for (let i = 0; i < args.n; i++) { out.push(await page.evaluate(() => ({ t: Date.now(),
    s: [...document.querySelectorAll('[data-testid="crew-voice-people"] [data-speaking="true"]')].map(e => e.getAttribute('title').split(' ')[0]) })));
    await sleep(800); } return out; }"""


def call(port, path, payload, timeout=60):
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", json.dumps(payload).encode(), {"content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=timeout + 10))


def run(port, fn, args=None, timeout=60):
    return call(port, "/run", {"fn": fn, "args": args, "timeout": timeout * 1000}, timeout)["result"]


ap = argparse.ArgumentParser()
ap.add_argument("mode", choices=["sync", "sample"])
ap.add_argument("--period", type=float, default=35.5, help="loop length in seconds (timeline.json total)")
ap.add_argument("--first", type=int, default=7812, help="seat reloaded first; its capture sets the grid")
ap.add_argument("--second", type=int, default=7811, help="seat that joins on the grid by a click")
ap.add_argument("--secs", type=float, default=38)
a = ap.parse_args()
P = int(a.period * 1000)

if a.mode == "sync":
    for p in (a.first, a.second):
        print(p, run(p, INSTALL))
    first = run(a.first, RELOAD)
    print("first", first)
    if "error" in first:
        raise SystemExit(first["error"])
    G = first["ok"]
    run(a.second, "async (page, { args }) => page.evaluate((g) => localStorage.setItem('__gumGrid', g), args.grid)",
        {"grid": json.dumps({"anchor": G, "period": P})})
    k = 1
    while G + k * P - 4500 < max(time.time() * 1000 + 1000, first["reloadAt"] + 15000):
        k += 1
    time.sleep(max(0, (G + k * P - 4500 - time.time() * 1000) / 1000))
    # A muted microphone is not on the room bar (specs/20261018-ui-overhaul follow-ups): unmute
    # through the People popover's Voice row.
    print("click", call(a.second, "/click", {"selector": '[data-testid="room-bar-people"]'}))
    print("click", call(a.second, "/click", {"selector": '[data-testid="room-bar-voice"]'}))
    second = run(a.second, GUM)
    print("second", second)
    d = ((second["ok"] - G) % P) / 1000
    d = d - a.period if d > a.period / 2 else d
    print(f"second loop vs first: {d:+.3f} s  (grid anchor {G}; a loop starts at anchor + k * {a.period} s)")
    json.dump({"anchor_epoch_ms": G, "period_ms": P, "offset_s": d, "first": first, "second": second},
              open("sync_mics.last.json", "w"), indent=1)
else:
    last = json.load(open("sync_mics.last.json"))
    n = int(a.secs / 0.8)
    for port in (a.first, a.second):
        rows = run(port, SAMPLE, {"n": n}, timeout=int(a.secs) + 30)
        print(port, " ".join(f"{((r['t'] - last['anchor_epoch_ms']) % last['period_ms']) / 1000:4.1f}:{''.join(x[0] for x in r['s']) or '.'}" for r in rows))
