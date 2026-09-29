#!/usr/bin/env python3
"""Test browser_rec.mjs headless against the local testpage.html (file://, no network).

  python3 tests/test_browser_ext.py [--port 7893] [--headed]
"""
import argparse
import http.client
import json
import os
import subprocess
import sys
import time
import urllib.parse

REC = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO_HOME = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
OUT = os.path.join(DEMO_HOME, "out", "test-browser")
results = []


def call(port, method, path, body=None, headers=None, raw=None, timeout=90):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    data = raw.encode() if raw is not None else (json.dumps(body).encode() if body is not None else None)
    c.request(method, path, body=data, headers=headers or {})
    r = c.getresponse()
    txt = r.read().decode()
    try:
        return r.status, json.loads(txt)
    except json.JSONDecodeError:
        return r.status, txt


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=7893)
    ap.add_argument("--headed", action="store_true")
    a = ap.parse_args()
    port = a.port
    os.makedirs(OUT, exist_ok=True)
    args = ["node", os.path.join(REC, "browser_rec.mjs"), "--person", "selftest", "--port", str(port),
            "--viewport", "1440x810", "--dsf", "2", "--video", "1920x1080", "--cursor",
            "--profile", os.path.join(OUT, "profile"), "--out", OUT]
    if not a.headed:
        args.append("--headless")
    b = subprocess.Popen(args, stdout=subprocess.PIPE, text=True)
    ready = json.loads(b.stdout.readline())
    page_url = "file://" + os.path.join(REC, "testpage.html")
    try:
        check("recorder ready", ready.get("ready") and ready.get("port") == port, ready)
        # --- guard ---
        code, _ = call(port, "POST", "/run", {"fn": "async () => 1"}, headers={"Origin": "http://evil.test"})
        check("/run with Origin header refused (403)", code == 403)
        code, _ = call(port, "POST", "/run", raw="async () => 1", headers={"Sec-Fetch-Mode": "no-cors", "Content-Type": "text/plain"})
        check("/run with Sec-Fetch-* refused (403)", code == 403)
        code, _ = call(port, "GET", "/status", headers={"Host": "rebind.test:%d" % port})
        check("foreign Host refused (403)", code == 403)

        # --- existing query-param API still works ---
        code, r = call(port, "POST", "/goto?url=" + urllib.parse.quote(page_url))
        check("legacy /goto?url= works", code == 200 and r["url"].endswith("testpage.html"), r)
        code, r = call(port, "POST", "/record/start")
        check("/record/start returns start_epoch_ms", code == 200 and isinstance(r.get("start_epoch_ms"), (int, float)), r)
        rec_start = r.get("start_epoch_ms")
        wall0 = time.time()
        code, r2 = call(port, "POST", "/record/start")
        check("/record/start is idempotent while recording", r2.get("start_epoch_ms") == rec_start)

        code, m = call(port, "POST", "/marker", {"label": "chapter: page loaded"})
        check("/marker (JSON body) returns t relative to the recording", code == 200 and m.get("t", -1) >= 0, m)

        # --- wait_text ---
        code, r = call(port, "POST", "/wait_text", {"text": "Beacon joined the room", "timeout": 8000})
        check("/wait_text sees delayed text", code == 200, r)
        code, r = call(port, "POST", "/wait_text", {"text": "this never appears", "timeout": 800})
        check("/wait_text times out with 408", code == 408 and r["ok"] is False, code)
        code, r = call(port, "POST", "/wait_text", {"regex": r"p99\s+is\s+\d", "timeout": 800})
        check("/wait_text regex against hidden text times out (not visible)", code == 408)

        # --- hover reveals the tooltip ---
        code, r = call(port, "POST", "/hover", {"selector": "#hint"})
        check("/hover ok", code == 200, r)
        code, r = call(port, "POST", "/wait_text", {"regex": r"p99\s+is\s+\d", "timeout": 3000})
        check("tooltip visible after /hover", code == 200, r)

        # --- type into an input found by its placeholder text, human pace, then Enter ---
        t0 = time.time()
        code, r = call(port, "POST", "/type", {"text": "Message the room", "value": "rollback looks good", "enter": True})
        took = time.time() - t0
        check("/type by placeholder text ok", code == 200 and r["chars"] == 19, r)
        check("/type default pace is human (19 chars take 0.8-4 s)", 0.8 <= took <= 4.0, f"{took:.2f}s")
        code, r = call(port, "POST", "/wait_text", {"text": "you: rollback looks good", "timeout": 3000})
        check("typed message posted to the chat", code == 200)
        code, r = call(port, "POST", "/type", {"selector": "#msg", "value": "fixed delay", "delay": 5, "clear": True})
        code, r = call(port, "POST", "/run", {"fn": "async (page) => page.inputValue('#msg')"})
        check("/type with selector + fixed delay + clear", r.get("result") == "fixed delay", r)

        # --- press ---
        code, r = call(port, "POST", "/press", {"key": "Enter", "selector": "#msg"})
        code, r = call(port, "POST", "/wait_text", {"text": "you: fixed delay", "timeout": 3000})
        check("/press Enter on a selector submits", code == 200)

        # --- click by visible text, glide with cursor ---
        code, r = call(port, "POST", "/click", {"text": "Post update"})
        check("/click by button text ok", code == 200, r)
        code, r = call(port, "POST", "/wait_text", {"regex": "^update posted at", "timeout": 3000})
        check("click took effect", code == 200)
        code, r = call(port, "POST", "/click?selector=%23post")
        check("legacy /click?selector= works", code == 200, r)

        # --- run: JSON fn, raw source, args, errors, timeout ---
        code, r = call(port, "POST", "/run", {"fn": "async (page, {args}) => ({title: await page.title(), n: args.n * 2, "
                                                    "chat: await page.locator('#chat div').count()})", "args": {"n": 21}})
        check("/run JSON fn with args returns JSON", code == 200 and r["result"]["n"] == 42 and r["result"]["chat"] >= 4, r)
        code, r = call(port, "POST", "/run", raw="async (page) => typeof document === 'undefined' ? 'node' : 'browser'",
                       headers={"Content-Type": "text/plain"})
        check("/run raw source body runs in the recorder process", code == 200 and r["result"] == "node", r)
        code, r = call(port, "POST", "/run", {"fn": "async (page) => page.evaluate(() => document.getElementById('__rec_cursor') !== null)"})
        check("--cursor overlay present in the page", r.get("result") is True, r)
        code, r = call(port, "POST", "/run", {"fn": "async () => { throw new Error('boom') }"})
        check("/run error surfaces as 500 with message", code == 500 and "boom" in r["error"], r)
        code, r = call(port, "POST", "/run", {"fn": "async (page, {sleep}) => { await sleep(3000); return 1 }", "timeout": 500})
        check("/run timeout enforced", code == 500 and "timed out" in r["error"], r)
        code, r = call(port, "POST", "/run", {"fn": "42"})
        check("/run rejects a non-function", code == 400)
        code, r = call(port, "POST", "/run", {"fn": "async (page, {marker}) => marker('from run')"})
        check("/run ctx.marker adds a chapter", code == 200 and r["result"]["label"] == "from run")

        time.sleep(1.0)
        code, st = call(port, "GET", "/status")
        check("/status reports recording + frames", st["recording"] and st["frames"] > 0 and st["cursor"] is True, st)
        code, meta = call(port, "POST", "/record/stop")
        wall = time.time() - wall0
        check("/record/stop returns meta with chapters", code == 200 and len(meta.get("chapters", [])) == 2, meta)
        mp4 = meta["video"]
        probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=width,height,codec_name,nb_frames",
                                "-of", "json", mp4], capture_output=True, text=True)
        info = json.loads(probe.stdout)
        dur = float(info["format"]["duration"])
        st0 = info["streams"][0]
        check("mp4 is playable H.264 1920x1080", st0["codec_name"] == "h264" and st0["width"] == 1920 and st0["height"] == 1080, st0)
        check("mp4 duration tracks wall time (within 0.5 s)", abs(dur - (meta["end_epoch_ms"] - meta["start_epoch_ms"]) / 1000) < 0.5,
              f"dur {dur:.2f} vs wall {(meta['end_epoch_ms'] - meta['start_epoch_ms']) / 1000:.2f}")
        check("meta start matches /record/start", meta["start_epoch_ms"] == rec_start)
        dec = subprocess.run(["ffmpeg", "-v", "error", "-i", mp4, "-f", "null", "-"], capture_output=True, text=True)
        check("mp4 decodes end to end without errors", dec.returncode == 0 and not dec.stderr.strip(), dec.stderr[:200])
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-sseof", "-0.5", "-i", mp4, "-frames:v", "1", "-vf", "scale=960:-1",
                        os.path.join(OUT, "last_frame.png")])
        print("video:", mp4, f"({dur:.1f}s, wall {wall:.1f}s)")
        code, r = call(port, "POST", "/quit")
        b.wait(timeout=20)
        check("recorder exits on /quit", b.poll() == 0)
    finally:
        if b.poll() is None:
            b.terminate()
            b.wait(timeout=20)
    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
