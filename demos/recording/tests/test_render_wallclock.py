#!/usr/bin/env python3
"""render_xterm.mjs wall-clock mode + compose.py rendering casts itself (never claude or codex).

A cast's file time must equal wall time, or compose.py (which places every stream at its
start_epoch_ms) drifts. Checks: length == meta.duration_s, a change lands at its wall-clock second,
the old compressed mode is still available but opt-in and flagged, compose renders a {"cast"}
stream in wall-clock mode (cached), keeps the offset, and refuses a compressed video.

  .venv/bin/python tests/test_render_wallclock.py
"""
import http.client
import json
import os
import subprocess
import sys
import time

REC = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO_HOME = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
PY = os.path.join(DEMO_HOME, ".venv", "bin", "python")
OUT = os.path.join(DEMO_HOME, "out", "test-render")
RENDER = os.path.join(REC, "render_xterm.mjs")
results = []


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))
    return cond


def duration(path):
    p = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    return float(p.stdout.strip())


def frame(path, t):
    """Gray 160x90 thumbnail of the frame shown at time t."""
    p = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.3f}", "-i", path, "-frames:v", "1", "-vf", "scale=160:90",
                        "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True)
    return p.stdout


def diff(a, b):
    return sum(abs(x - y) for x, y in zip(a, b)) / max(1, len(a))


def render(cast, out, *flags):
    return subprocess.run(["node", RENDER, cast, out, "--dsf", "1", *flags], capture_output=True, text=True)


def write_cast(path, start_ms, events, duration_s, meta=True):
    with open(path, "w") as f:
        f.write(json.dumps({"version": 2, "width": 40, "height": 10, "x_start_epoch_ms": start_ms}) + "\n")
        for t, data in events:
            f.write(json.dumps([t, "o", data]) + "\n")
    if meta:
        with open(path + ".meta.json", "w") as f:
            json.dump({"cast": path, "start_epoch_ms": start_ms, "end_epoch_ms": start_ms + duration_s * 1000,
                       "duration_s": duration_s, "chapters": []}, f)


def call(port, method, path, body=None, timeout=60):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    c.request(method, path, body=json.dumps(body).encode() if body is not None else None)
    r = c.getresponse()
    return r.status, json.loads(r.read().decode())


def main():
    subprocess.run(["rm", "-rf", OUT])
    os.makedirs(OUT)
    start = 1790600000000.0
    # screen A (text) until wall second 12.0, then the whole screen turns into solid blocks (B)
    ev = [(0.0, "\x1b[2J\x1b[Hscreen A"), (1.0, "\r\nline two"),
          (12.0, "\x1b[2J\x1b[H" + ("\x1b[7m" + " " * 40 + "\x1b[0m\r\n") * 10)]
    cast = os.path.join(OUT, "synthetic.cast")
    write_cast(cast, start, ev, 15.0)

    # --- 1. default render of a cast with a .meta.json is wall-clock ---
    mp4 = os.path.join(OUT, "synthetic.default.mp4")
    r = render(cast, mp4)
    check("render (defaults) succeeds", r.returncode == 0, r.stderr[-300:])
    side = json.load(open(mp4 + ".render.json"))
    check("default with a .meta.json beside the cast is wall-clock mode", side["mode"] == "wallclock", side["mode"])
    d = duration(mp4)
    check("wall-clock video lasts meta.duration_s (15.0 s), not last event + 1 s", abs(d - 15.0) < 0.05, d)
    check("sidecar carries the cast's start_epoch_ms", side["start_epoch_ms"] == start, side["start_epoch_ms"])
    a, b, c = frame(mp4, 11.0), frame(mp4, 11.85), frame(mp4, 12.15)
    check("nothing changes during the idle stretch (11.0 s vs 11.85 s)", diff(a, b) < 1.0, diff(a, b))
    check("the change at wall second 12.0 lands at file second 12.0 (11.85 vs 12.15)", diff(b, c) > 20, diff(b, c))

    # --- 2. the old compressed clock: opt-in, and labelled as such ---
    mp4c = os.path.join(OUT, "synthetic.compressed.mp4")
    r = render(cast, mp4c, "--no-wallclock")
    dc = duration(mp4c)
    check("--no-wallclock still compresses the 11 s idle (to ~4 s) for standalone clips", r.returncode == 0 and abs(dc - 4.0) < 0.1, dc)
    check("... and its sidecar says 'compressed'", json.load(open(mp4c + ".render.json"))["mode"] == "compressed")
    r = render(cast, os.path.join(OUT, "x.mp4"), "--idle", "2")
    check("an explicit --idle means compressed (no silent wall-clock claim)",
          r.returncode == 0 and json.load(open(os.path.join(OUT, "x.mp4.render.json")))["mode"] == "compressed")
    r = render(cast, os.path.join(OUT, "y.mp4"), "--wallclock", "--idle", "2")
    check("--wallclock with --idle is refused (exit 2)", r.returncode == 2 and "no --idle" in r.stderr, r.stderr)
    r = render(cast, os.path.join(OUT, "y.mp4"), "--wallclock", "--speed", "2")
    check("--wallclock with --speed 2 is refused (exit 2)", r.returncode == 2, r.stderr)
    nometa = os.path.join(OUT, "nometa.cast")
    write_cast(nometa, start, ev, 15.0, meta=False)
    r = render(nometa, os.path.join(OUT, "nometa.mp4"))
    check("no .meta.json and no flag: compressed, as before", r.returncode == 0
          and json.load(open(os.path.join(OUT, "nometa.mp4.render.json")))["mode"] == "compressed")
    r = render(nometa, os.path.join(OUT, "nometa.wc.mp4"), "--wallclock")
    dn = duration(os.path.join(OUT, "nometa.wc.mp4"))
    check("--wallclock without a meta: warns, keeps wall time, ends at the last event (12.0 s)",
          r.returncode == 0 and "warning" in r.stderr and abs(dn - 12.0) < 0.05, (dn, r.stderr[-200:]))

    # --- 3. a REAL restarted cast from ptyserve (stand-in agent), with a long idle stretch ---
    port = 7895
    srv = subprocess.Popen([PY, os.path.join(REC, "ptyserve.py"), "--port", str(port), "--cast-dir", OUT, "--name", "rt",
                            "--cols", "100", "--rows", "30", "--prompt", r"^❯", "--busy", "esc to interrupt",
                            "--ignore", r"landfall · \d+ new", "--", "python3", os.path.join(REC, "fake_agent.py")],
                           stdout=subprocess.PIPE, text=True)
    try:
        json.loads(srv.stdout.readline())
        call(port, "POST", "/wait_for", {"regex": "Quick safety check", "timeout": 10})
        call(port, "POST", "/keys", {"keys": "1"})
        call(port, "POST", "/wait_idle", {"seconds": 1, "timeout": 20})
        code, rr = call(port, "POST", "/record/restart", {"label": "take"})
        time.sleep(9)                              # idle: only the status line repaints (every 5 s)
        call(port, "POST", "/type", {"text": "what changed?", "pace": "fast"})
        call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 30})
        time.sleep(3)
        code, st = call(port, "POST", "/stop", {})
        meta = st["meta"]
    finally:
        call(port, "POST", "/quit", {})
        srv.wait(timeout=10)
    real = meta["cast"]
    check("restarted cast closed with a meta", meta["reason"] == "stop" and meta["duration_s"] > 14, meta.get("duration_s"))
    mp4r = os.path.join(OUT, "restarted.default.mp4")
    r = render(real, mp4r)
    dr = duration(mp4r)
    check(f"real restarted cast: default render lasts meta.duration_s ({meta['duration_s']:.2f} s)",
          r.returncode == 0 and abs(dr - meta["duration_s"]) < 0.05, (dr, r.stderr[-200:]))
    r = render(real, os.path.join(OUT, "restarted.idle2.mp4"), "--idle", "2")
    di = duration(os.path.join(OUT, "restarted.idle2.mp4"))
    check(f"... where the old default (--idle 2) would have given {di:.1f} s: the drift this fixes",
          di < meta["duration_s"] - 3, di)

    # --- 4. compose renders {"cast"} streams itself, on wall time, with the right offset ---
    caption_free = {"fps": 30, "crf": 28, "preset": "veryfast"}
    plan = dict(caption_free, t0_epoch_ms=start - 2000,   # the stream starts 2 s into the film
                streams={"term": {"cast": cast}},
                segments=[{"from": 0, "to": 17, "layout": "full:term"}], out=os.path.join(OUT, "composed.mp4"))
    pj = os.path.join(OUT, "plan.json")
    json.dump(plan, open(pj, "w"))
    r = subprocess.run([sys.executable, os.path.join(REC, "compose.py"), pj], capture_output=True, text=True, cwd=REC)
    check("compose with a {\"cast\"} stream succeeds", r.returncode == 0, r.stderr[-400:])
    wc = cast + ".wallclock.mp4"
    check("compose rendered the cast itself, in wall-clock mode",
          os.path.exists(wc) and json.load(open(wc + ".render.json"))["mode"] == "wallclock")
    dcomp = duration(plan["out"])
    check("composed film is 17 s", abs(dcomp - 17.0) < 0.1, dcomp)
    b, c = frame(plan["out"], 13.85), frame(plan["out"], 14.15)
    check("the cast's wall second 12.0 lands at film second 14.0 (offset 2 s kept, no drift)", diff(b, c) > 20, diff(b, c))
    e1, e2 = frame(plan["out"], 12.0), frame(plan["out"], 13.8)
    check("and not earlier (12.0 vs 13.8 unchanged)", diff(e1, e2) < 1.0, diff(e1, e2))
    m0 = os.stat(wc).st_mtime
    r = subprocess.run([sys.executable, os.path.join(REC, "compose.py"), pj], capture_output=True, text=True, cwd=REC)
    check("a second compose reuses the cached wall-clock render", r.returncode == 0 and os.stat(wc).st_mtime == m0)

    # a compressed render handed in as a video is refused, with the fix in the message
    bad = dict(plan, t0_epoch_ms=None, streams={"term": {"video": mp4c}}, out=os.path.join(OUT, "bad.mp4"))
    json.dump(bad, open(pj, "w"))
    r = subprocess.run([sys.executable, os.path.join(REC, "compose.py"), pj], capture_output=True, text=True, cwd=REC)
    check("compose refuses a compressed video (its time is not wall time)",
          r.returncode != 0 and "compressed" in r.stderr and '"cast"' in r.stderr and not os.path.exists(bad["out"]), r.stderr[-300:])
    ok = dict(plan, t0_epoch_ms=None, streams={"term": {"video": mp4}}, out=os.path.join(OUT, "ok.mp4"))
    json.dump(ok, open(pj, "w"))
    r = subprocess.run([sys.executable, os.path.join(REC, "compose.py"), pj, "--print"], capture_output=True, text=True, cwd=REC)
    check("a wall-clock video with no start_epoch_ms takes it from its sidecar", r.returncode == 0 and "tpad=start_duration=0.000" in r.stdout,
          r.stderr[-300:])
    bad2 = dict(plan, streams={"term": {"cast": cast, "render_args": ["--idle", "2"]}}, out=os.path.join(OUT, "bad2.mp4"))
    json.dump(bad2, open(pj, "w"))
    r = subprocess.run([sys.executable, os.path.join(REC, "compose.py"), pj], capture_output=True, text=True, cwd=REC)
    check("compose refuses render_args that would break sync", r.returncode != 0 and "wall-clock sync" in r.stderr, r.stderr[-200:])

    failed = [n for n, ok_ in results if not ok_]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
