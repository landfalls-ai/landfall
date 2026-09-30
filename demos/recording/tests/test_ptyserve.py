#!/usr/bin/env python3
"""End-to-end test of ptyserve.py against fake_agent.py (never claude or codex).

  .venv/bin/python tests/test_ptyserve.py [--port 7891]
"""
import argparse
import http.client
import json
import os
import statistics
import subprocess
import sys
import time

REC = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO_HOME = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
PY = os.path.join(DEMO_HOME, ".venv", "bin", "python")
OUT = os.path.join(DEMO_HOME, "out", "test-ptyserve")
results = []


def call(port, method, path, body=None, headers=None, timeout=120):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    data = json.dumps(body).encode() if body is not None else None
    c.request(method, path, body=data, headers=headers or {})
    r = c.getresponse()
    raw = r.read().decode()
    try:
        return r.status, json.loads(raw)
    except json.JSONDecodeError:
        return r.status, raw


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))
    return cond


def cast_events(path):
    lines = open(path, encoding="utf-8").read().splitlines()
    return json.loads(lines[0]), [json.loads(l) for l in lines[1:]]


def seats_dialog_rx():
    """The DIALOG_RX seats.sh passes to every agent seat, so this test exercises the real regex."""
    for line in open(os.path.join(REC, "seats.sh"), encoding="utf-8"):
        if line.startswith("DIALOG_RX='"):
            return line.split("'", 2)[1]
    raise SystemExit("DIALOG_RX not found in seats.sh")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=7891)
    a = ap.parse_args()
    port = a.port
    os.makedirs(OUT, exist_ok=True)
    env = dict(os.environ, CLAUDECODE="1", CLAUDE_CODE_SESSION_ID="should-be-scrubbed")
    srv = subprocess.Popen([PY, os.path.join(REC, "ptyserve.py"), "--port", str(port), "--cast-dir", OUT,
                            "--name", "fake", "--cols", "100", "--rows", "30",
                            "--prompt", r"^❯", "--busy", "esc to interrupt", "--ignore", r"landfall · \d+ new",
                            "--dialog", seats_dialog_rx(),
                            "--env", "DEMO_MARK=seat-env-ok", "--", "python3", os.path.join(REC, "fake_agent.py")],
                           stdout=subprocess.PIPE, text=True, env=env)
    ready = json.loads(srv.stdout.readline())
    try:
        check("server prints a ready line with pids and cast", ready.get("ready") and ready.get("child_pid") and ready.get("cast"))
        first_cast = ready["cast"]
        hdr, _ = cast_events(first_cast)
        check("cast header carries x_start_epoch_ms", isinstance(hdr.get("x_start_epoch_ms"), float))

        envdump = subprocess.run(["ps", "eww", "-p", str(ready["child_pid"])], capture_output=True, text=True).stdout
        check("child env: CLAUDECODE and CLAUDE_CODE_* scrubbed", "CLAUDECODE=" not in envdump and "CLAUDE_CODE_SESSION_ID" not in envdump, envdump[:200])
        check("child env: --env applied", "DEMO_MARK=seat-env-ok" in envdump)
        check("child env: TERM=xterm-256color", "TERM=xterm-256color" in envdump)

        # --- guard ---
        code, _ = call(port, "POST", "/type", {"text": "x"}, headers={"Origin": "http://evil.test"})
        check("request with Origin header refused (403)", code == 403)
        code, _ = call(port, "GET", "/status", headers={"Sec-Fetch-Site": "cross-site"})
        check("request with Sec-Fetch-* header refused (403)", code == 403)
        code, _ = call(port, "GET", "/status", headers={"Host": "attacker.test:%d" % port})
        check("request with foreign Host refused (403)", code == 403)

        # --- wait_for + keys: folder trust dialog (Claude Code 2.1.283 wording) ---
        code, r = call(port, "POST", "/wait_for", {"regex": "Quick safety check", "timeout": 10})
        check("wait_for finds the trust dialog on screen", code == 200 and r["where"] == "screen", r)
        code, st = call(port, "GET", "/status")
        check("status: alive, recording, prompt not yet visible", st["alive"] and st["recording"] and not st["prompt_visible"], st)
        check("status.dialog names the trust dialog by its own words, not only the footer",
              (st["dialog"] or "").lower() == "quick safety check", st["dialog"])
        # A dialog hides the prompt, so wait_idle used to block until its timeout. It must return at once.
        t0 = time.time()
        code, r = call(port, "POST", "/wait_idle", {"seconds": 1, "timeout": 8})
        took = time.time() - t0
        check("wait_idle at the trust dialog returns 409 'dialog' within ~seconds, not at the timeout",
              code == 409 and r["result"] == "dialog" and took < 4, f"{code} {r.get('result')} {took:.1f}s")
        check("the dialog result carries the dialog text and the screen",
              (r.get("dialog") or "").lower() == "quick safety check" and any("Yes, I trust this folder" in l for l in r.get("screen", [])))
        code, r = call(port, "POST", "/keys", {"keys": "1"})
        check("keys accepted", code == 200)

        code, r = call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 20})
        check("wait_idle returns idle once the prompt is up", code == 200 and r["result"] == "idle", r.get("result"))

        # --- idle despite a status line that repaints every 5 s ---
        t0 = time.time()
        code, r = call(port, "POST", "/wait_idle", {"seconds": 6, "timeout": 20})
        check("status-line repaint (ignored row) does not block a 6 s idle", code == 200 and r["result"] == "idle" and time.time() - t0 < 9,
              f"{r.get('result')} {time.time() - t0:.1f}s")
        code, r = call(port, "POST", "/wait_idle", {"seconds": 6, "timeout": 8, "ignore": []})
        code2, st = call(port, "GET", "/screen?format=json")
        check("GET /screen?format=json returns rows + cursor", code2 == 200 and len(st["rows"]) == 30 and "cursor" in st)

        # --- type at human pace, then wait for the answer ---
        code, r = call(port, "POST", "/type", {"text": "what changed in checkout-api in the last hour?"})
        check("type returns start/end epochs", code == 200 and r["ended_epoch_ms"] > r["started_epoch_ms"], r)
        code, st = call(port, "GET", "/status")
        code, r = call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 30})
        check("wait_idle waits out the busy spinner", code == 200 and r["result"] == "idle" and r["waited_s"] >= 2.0, r.get("waited_s"))
        check("answer is on screen after idle", any("Answer to: what changed" in l for l in r["screen"]))

        # --- busy detection via status and timeout ---
        call(port, "POST", "/type", {"text": "slow one", "pace": "fast"})
        time.sleep(0.4)
        code, st = call(port, "GET", "/status")
        check("status.busy true while the spinner runs", st["busy"] is True, st)
        code, r = call(port, "POST", "/wait_idle", {"seconds": 1, "timeout": 1.2})
        check("wait_idle times out (408) while busy", code == 408 and r["result"] == "timeout", code)
        call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 30})

        # --- wait_for fresh vs not ---
        code, r = call(port, "POST", "/wait_for", {"regex": r"p99 latency", "timeout": 1.5, "fresh": True})
        check("wait_for fresh ignores text already on screen (408)", code == 408, code)
        code, r = call(port, "POST", "/wait_for", {"regex": r"p99 latency", "timeout": 2})
        check("wait_for non-fresh matches text already on screen", code == 200)
        call(port, "POST", "/type", {"text": "second question", "pace": "fast"})
        code, r = call(port, "POST", "/wait_for", {"regex": r"Answer to: second question", "timeout": 20, "fresh": True})
        check("wait_for fresh matches new output", code == 200, r)
        call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 30})

        # --- a menu answered by keys ---
        call(port, "POST", "/type", {"text": "run the tool query for p99", "pace": "fast"})
        code, r = call(port, "POST", "/wait_for", {"regex": r"Do you want to proceed\?", "timeout": 20})
        check("permission menu appears", code == 200)
        # the defect as reported: /wait_idle {seconds:1, timeout:8} at this menu came back 408 after 8 s
        t0 = time.time()
        code, r = call(port, "POST", "/wait_idle", {"seconds": 1, "timeout": 8})
        took = time.time() - t0
        check("wait_idle at a permission menu returns 409 'dialog' at once (was 408 after the full timeout)",
              code == 409 and r["result"] == "dialog" and took < 4, f"{code} {r.get('result')} {took:.1f}s")
        check("dialog result names the menu and carries the screen",
              "do you want to proceed" in (r.get("dialog") or "").lower() and any("don't ask again" in l for l in r["screen"]), r.get("dialog"))
        code, st = call(port, "GET", "/status")
        check("status agrees: dialog up, prompt not visible", st["dialog"] and not st["prompt_visible"], st)
        t0 = time.time()
        code, r = call(port, "POST", "/wait_idle", {"seconds": 1, "timeout": 2, "stop_on_dialog": False})
        check("stop_on_dialog:false waits through the dialog (408 at its timeout)", code == 408 and time.time() - t0 >= 1.9, code)
        call(port, "POST", "/keys", {"keys": "down|wait:0.3|enter"})
        code, r = call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 30})
        check("keys 'down|enter' picked option 2", any("permission: allowed always" in l for l in r["screen"]), r["screen"][-8:])

        # --- expect rule auto-answers the next menu ---
        code, r = call(port, "POST", "/expect", {"rules": [{"name": "auto-no", "regex": r"Do you want to proceed\?", "keys": "3",
                                                              "once": True, "delay": 0.3, "marker": "auto answered"}]})
        check("expect rule installed", code == 200 and len(r["rules"]) == 1)
        call(port, "POST", "/type", {"text": "tool again", "pace": "fast"})
        time.sleep(1.0)
        code, r = call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 40, "min_secs": 3})
        check("expect rule answered the menu (option 3 = denied)", any("permission: denied" in l for l in r["screen"]), r["screen"][-8:])

        # --- marker, then restart the recording without killing the TUI ---
        code, m = call(port, "POST", "/marker", {"label": "chapter: rehearsal done"})
        check("marker recorded with epoch_ms", code == 200 and m.get("epoch_ms"))
        code, st0 = call(port, "GET", "/status")
        code, rr = call(port, "POST", "/record/restart", {"label": "take 1"})
        check("record/restart returns a new cast and the previous meta", code == 200 and rr["cast"] != first_cast
              and rr["previous"]["reason"] == "restart", rr)
        prev_meta = json.load(open(first_cast + ".meta.json"))
        check("previous cast meta written, chapters kept", prev_meta["reason"] == "restart"
              and any(c["label"] == "chapter: rehearsal done" for c in prev_meta["chapters"]))
        code, st1 = call(port, "GET", "/status")
        check("TUI survived the restart (same child pid, alive)", st1["alive"] and st1["child_pid"] == st0["child_pid"])
        hdr2, ev2 = cast_events(rr["cast"])
        check("new cast header has its own later x_start_epoch_ms", hdr2["x_start_epoch_ms"] > hdr["x_start_epoch_ms"])
        check("new cast opens with a t=0 screen repaint", ev2[0][0] == 0.0 and ev2[0][1] == "o" and "Answer to: what changed" in ev2[0][2])
        check("restart label is the first chapter marker", any(e[1] == "m" and e[2] == "take 1" for e in ev2[:3]))

        # the repaint reproduces the live screen exactly
        sys.path.insert(0, REC)
        import pyte
        scr = pyte.Screen(hdr2["width"], hdr2["height"])
        pyte.Stream(scr).feed(ev2[0][2])
        code, live = call(port, "GET", "/screen?format=json")
        replay = [l.rstrip() for l in scr.display]
        same = [x for x, y in zip(replay, live["rows"]) if x != y and "landfall ·" not in y]
        check("t=0 repaint matches the live screen row for row", not same, same[:3])

        call(port, "POST", "/type", {"text": "question for the take", "pace": "fast"})
        call(port, "POST", "/wait_idle", {"seconds": 1.5, "timeout": 30})
        _, ev_old = cast_events(first_cast)
        _, ev_new = cast_events(rr["cast"])
        typed_new = "".join(e[2] for e in ev_new if e[1] == "i")
        typed_old = "".join(e[2] for e in ev_old if e[1] == "i")
        check("input after restart lands only in the new cast", "question for the take" in typed_new and "question for the take" not in typed_old)

        # human pace: inter-key gaps of the first typed prompt
        ev_i = [e for e in ev_old if e[1] == "i"]
        gaps = [b[0] - a_[0] for a_, b in zip(ev_i, ev_i[1:]) if b[2] != "\r"][:40]
        med = statistics.median(gaps)
        check("human pace: median key gap within 40-120 ms", 0.04 <= med <= 0.12, f"median {med:.3f}s")

        # --- stop (keep TUI), start again, then quit ---
        code, r = call(port, "POST", "/stop", {})
        check("stop closes the cast, TUI keeps running", code == 200 and r["meta"]["reason"] == "stop" and r["alive"] is True, r)
        code, st = call(port, "GET", "/status")
        check("status shows not recording after stop", st["recording"] is False and st["alive"])
        code, m = call(port, "POST", "/marker", {"label": "while stopped"})
        check("marker while stopped is accepted but not recorded", code == 200 and m["recording"] is False)
        code, rs = call(port, "POST", "/record/start", {})
        check("record/start opens a third cast", code == 200 and rs["cast"] not in (first_cast, rr["cast"]))
        code, r = call(port, "POST", "/keys", {"keys": "bogus-key-name"})
        check("unknown key name is a 400", code == 400)
        code, r = call(port, "POST", "/quit", {})
        check("quit returns final meta", code == 200 and r["meta"]["reason"] == "quit")
        srv.wait(timeout=10)
        check("server process exited", srv.poll() is not None)
        try:
            os.kill(ready["child_pid"], 0)
            child_gone = False
        except ProcessLookupError:
            child_gone = True
        check("TUI child ended with the server", child_gone)
        slog = [json.loads(l) for l in open(os.path.join(OUT, "fake.server.jsonl"))]
        check("server log spans all casts", sum(1 for x in slog if x["kind"] == "record.closed") >= 3)
    finally:
        if srv.poll() is None:
            srv.terminate()
            srv.wait(timeout=10)
    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
