#!/usr/bin/env python3
"""ptydrive: run an interactive TUI in a fixed-size pty, record it as asciicast v2,
and type a script into it at human pace, waiting for the TUI to go idle between steps.

Records:
  <cast>            asciicast v2: "o" output, "i" input, "m" marker events. Header carries
                    "timestamp" (epoch s, integer, per spec) and "x_start_epoch_ms" (float,
                    the exact wall-clock moment t=0 refers to) for cross-stream alignment.
  <cast>.meta.json  start/end epoch ms, size, argv, chapters [{epoch_ms, t, label}].
  <cast>.log.jsonl  one line per typist action (typed, keys, idle, expect, marker) with epoch ms.

Terminal queries: a real terminal answers DA1/DA2/CPR/OSC 10-11/XTVERSION/DECRQM/kitty-keyboard
queries. Nothing answers them on a bare pty, and crossterm (Codex) errors out on an unanswered
cursor-position query while Ink (Claude Code) waits. This driver answers them from its pyte
screen model. If a TUI still misbehaves, use tmux as the terminal instead (see README notes).

Usage:
  ptydrive.py --cast out.cast --script steps.json [--cols 120 --rows 36] [--echo] -- cmd args...
  ptydrive.py --cast out.cast --live -- cmd args...     (a person types; keys are recorded)
"""
import argparse
import codecs
import fcntl
import json
import os
import random
import re
import select
import signal
import struct
import subprocess
import sys
import termios
import threading
import time
import tty

try:
    import pyte
except ImportError:  # idle detection falls back to raw output silence
    pyte = None

BG_RGB = "1e1e/1e1e/2e2e"   # answered for OSC 11 (background) queries: a dark theme
FG_RGB = "d4d4/d4d4/d4d4"   # answered for OSC 10 (foreground) queries

QUERY_PATTERNS = [
    # (regex over raw output, response builder)
    (re.compile(r"\x1b\]10;\?(\x07|\x1b\\)"), lambda m, s: f"\x1b]10;rgb:{FG_RGB}{m.group(1)}"),
    (re.compile(r"\x1b\]11;\?(\x07|\x1b\\)"), lambda m, s: f"\x1b]11;rgb:{BG_RGB}{m.group(1)}"),
    (re.compile(r"\x1b\[>0?q"), lambda m, s: "\x1bP>|ptydrive 1.0\x1b\\"),                 # XTVERSION
    (re.compile(r"\x1b\[>0?c"), lambda m, s: "\x1b[>1;10;0c"),                            # DA2
    (re.compile(r"\x1b\[\?u"), lambda m, s: "\x1b[?0u"),                                  # kitty kbd flags
    (re.compile(r"\x1b\[\?(\d+)\$p"), lambda m, s: f"\x1b[?{m.group(1)};{'2' if m.group(1) == '2026' else '0'}$y"),
    (re.compile(r"\x1b\[14t"), lambda m, s: f"\x1b[4;{s.rows * 20};{s.cols * 9}t"),        # window px
    (re.compile(r"\x1b\[16t"), lambda m, s: "\x1b[6;20;9t"),                               # cell px
    (re.compile(r"\x1b\[18t"), lambda m, s: f"\x1b[8;{s.rows};{s.cols}t"),                 # size chars
]


def now_ms():
    return time.time() * 1000.0


class Session:
    def __init__(self, argv, cast_path, cols, rows, cwd=None, env=None, echo=False, title=None, ignore_lines=()):
        self.argv, self.cols, self.rows, self.echo = argv, cols, rows, echo
        self.cast_path = cast_path
        self.lock = threading.Lock()
        self.ignore = [re.compile(p) for p in ignore_lines]
        self.log_f = open(cast_path + ".log.jsonl", "w", encoding="utf-8")
        self.chapters = []
        self.last_change = time.monotonic()
        self.last_output = time.monotonic()
        self.screen_sig = ""
        self.alive = True
        self.raw_tail = ""  # for screen-less fallback matching

        if pyte:
            session = self

            class AnsweringScreen(pyte.Screen):
                def write_process_input(self, data):  # CPR, DA1, DSR answered by pyte
                    session._answer(data)

            self.screen = AnsweringScreen(cols, rows)
            self.stream = pyte.Stream(self.screen)
        else:
            self.screen = None

        master, slave = os.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        child_env = dict(os.environ if env is None else env)
        child_env.update({"TERM": "xterm-256color", "COLORTERM": "truecolor",
                          "COLUMNS": str(cols), "LINES": str(rows)})

        def become_session_leader():
            os.setsid()
            fcntl.ioctl(0, termios.TIOCSCTTY, 0)

        self.cast = open(cast_path, "w", encoding="utf-8")
        self.t0_mono = time.monotonic()
        self.t0_wall_ms = now_ms()
        header = {
            "version": 2, "width": cols, "height": rows,
            "timestamp": int(self.t0_wall_ms // 1000),
            "x_start_epoch_ms": round(self.t0_wall_ms, 3),
            "command": " ".join(argv), "title": title or os.path.basename(argv[0]),
            "env": {"TERM": "xterm-256color", "SHELL": os.environ.get("SHELL", "/bin/zsh")},
        }
        self.cast.write(json.dumps(header, ensure_ascii=False) + "\n")
        self.proc = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave, cwd=cwd,
                                     env=child_env, preexec_fn=become_session_leader, close_fds=True)
        os.close(slave)
        self.master = master
        self.reader = threading.Thread(target=self._read_loop, daemon=True)
        self.reader.start()

    # ---- recording -------------------------------------------------------------
    def _event(self, code, data):
        t = time.monotonic() - self.t0_mono
        with self.lock:
            self.cast.write(json.dumps([round(t, 6), code, data], ensure_ascii=False) + "\n")
            self.cast.flush()
        return t

    def log(self, kind, **kw):
        rec = {"epoch_ms": round(now_ms(), 1), "t": round(time.monotonic() - self.t0_mono, 3), "kind": kind}
        rec.update(kw)
        self.log_f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        self.log_f.flush()

    def marker(self, label):
        t = self._event("m", label)
        self.chapters.append({"epoch_ms": round(self.t0_wall_ms + t * 1000, 1), "t": round(t, 3), "label": label})
        self.log("marker", label=label)

    def _answer(self, data):
        try:
            os.write(self.master, data.encode())
        except OSError:
            pass

    def _read_loop(self):
        dec = codecs.getincrementaldecoder("utf-8")("replace")
        while True:
            try:
                r, _, _ = select.select([self.master], [], [], 0.25)
            except (OSError, ValueError):
                break
            if self.master not in r:
                if self.proc.poll() is not None:
                    break
                continue
            try:
                data = os.read(self.master, 65536)
            except OSError:  # EIO: the child closed the pty
                break
            if not data:
                break
            text = dec.decode(data)
            if not text:
                continue
            self._event("o", text)
            self.last_output = time.monotonic()
            if self.echo:
                os.write(sys.stdout.fileno(), data)
            for rx, build in QUERY_PATTERNS:
                for m in rx.finditer(text):
                    self._answer(build(m, self))
            with self.lock:
                self.raw_tail = (self.raw_tail + text)[-20000:]
                if self.screen is not None:
                    try:
                        self.stream.feed(text)
                    except Exception:  # an unmodelled sequence must never stop the recording
                        pass
                    sig = self._signature()
                    if sig != self.screen_sig:
                        self.screen_sig = sig
                        self.last_change = time.monotonic()
                else:
                    self.last_change = time.monotonic()
        self.alive = False

    # ---- screen ----------------------------------------------------------------
    def lines(self):
        with self.lock:
            if self.screen is None:
                return re.sub(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07", "", self.raw_tail).splitlines()[-self.rows:]
            return [l.rstrip() for l in self.screen.display]

    def _signature(self):
        # Rows matching an ignore pattern (a status line that repaints every few seconds,
        # a clock) do not count as activity. Called with the lock held.
        rows = [l.rstrip() for l in self.screen.display]
        return "\n".join(l for l in rows if not any(p.search(l) for p in self.ignore))

    def bottom(self, n=8):
        return "\n".join([l for l in self.lines() if l.strip()][-n:])

    def text(self):
        return "\n".join(self.lines())

    # ---- input -----------------------------------------------------------------
    def send(self, s, record=True):
        os.write(self.master, s.encode())
        if record:
            self._event("i", s)

    def type_human(self, text, cps=(0.04, 0.12), think=0.08, enter=True, rng=random):
        self.log("typed", text=text)
        for i, ch in enumerate(text):
            self.send(ch)
            delay = rng.uniform(*cps)
            if ch in " ,.;:" and rng.random() < think:
                delay += rng.uniform(0.25, 0.7)   # the small hesitations a person makes
            time.sleep(delay)
        if enter:
            time.sleep(rng.uniform(0.35, 0.8))    # a beat before Enter; also defeats paste detection
            self.send("\r")

    # ---- waiting ---------------------------------------------------------------
    def wait(self, idle=2.0, prompt=None, busy=None, timeout=300.0, min_secs=0.0, expect=(), tail=8):
        """Idle = the (filtered) screen has not changed for `idle` seconds, the prompt regex
        matches the bottom `tail` non-empty rows, and the busy regex does not."""
        start = time.monotonic()
        prompt_rx = re.compile(prompt, re.M) if prompt else None
        busy_rx = re.compile(busy, re.M) if busy else None
        while True:
            nowm = time.monotonic()
            self.run_expect(expect)
            if not self.alive and self.proc.poll() is not None:
                self.log("idle", result="exited", waited=round(nowm - start, 2))
                return "exited"
            if nowm - start > timeout:
                self.log("idle", result="timeout", waited=round(nowm - start, 2))
                return "timeout"
            quiet = nowm - self.last_change >= idle
            if quiet and nowm - start >= min_secs:
                b = self.bottom(tail)
                if (prompt_rx is None or prompt_rx.search(b)) and not (busy_rx and busy_rx.search(b)):
                    self.log("idle", result="idle", waited=round(nowm - start, 2))
                    return "idle"
            time.sleep(0.1)

    def run_expect(self, rules):
        if not rules:
            return
        screen = self.text()
        for rule in rules:
            if rule.get("_done") and rule.get("once", True):
                continue
            if time.monotonic() - rule.get("_at", 0) < rule.get("cooldown", 2.0):
                continue
            if re.search(rule["regex"], screen, re.M):
                rule["_done"], rule["_at"] = True, time.monotonic()
                time.sleep(rule.get("delay", 0.6))  # let a person-visible beat pass
                self.send(decode_keys(rule["keys"]))
                self.log("expect", name=rule.get("name", rule["regex"]), keys=rule["keys"],
                         interruption=rule.get("interruption", True))
                if rule.get("marker"):
                    self.marker(rule["marker"])

    def finish(self, timeout=10.0):
        deadline = time.monotonic() + timeout
        while self.proc.poll() is None and time.monotonic() < deadline:
            time.sleep(0.1)
        if self.proc.poll() is None:  # only ever our own child
            self.proc.send_signal(signal.SIGHUP)
            time.sleep(1.0)
            if self.proc.poll() is None:
                self.proc.kill()
        self.reader.join(timeout=2.0)
        end_ms = now_ms()
        with self.lock:
            self.cast.close()
        meta = {"cast": os.path.abspath(self.cast_path), "start_epoch_ms": round(self.t0_wall_ms, 3),
                "end_epoch_ms": round(end_ms, 3), "duration_s": round((end_ms - self.t0_wall_ms) / 1000, 3),
                "cols": self.cols, "rows": self.rows, "argv": self.argv, "exit": self.proc.returncode,
                "chapters": self.chapters}
        with open(self.cast_path + ".meta.json", "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2)
        self.log_f.close()
        return meta


KEYS = {"<enter>": "\r", "<esc>": "\x1b", "<tab>": "\t", "<up>": "\x1b[A", "<down>": "\x1b[B",
        "<right>": "\x1b[C", "<left>": "\x1b[D", "<bs>": "\x7f", "<ctrl-c>": "\x03", "<ctrl-d>": "\x04",
        "<shift-tab>": "\x1b[Z"}


def decode_keys(s):
    for k, v in KEYS.items():
        s = s.replace(k, v)
    return s


def run_script(sess, script, seed=None):
    rng = random.Random(seed)
    expect = script.get("expect", [])
    defaults = script.get("wait_defaults", {})
    for step in script["steps"]:
        if "marker" in step:
            sess.marker(step["marker"])
        if "sleep" in step:
            t_end = time.monotonic() + step["sleep"]
            while time.monotonic() < t_end:
                sess.run_expect(expect)
                time.sleep(0.1)
        if "type" in step:
            sess.type_human(step["type"], cps=tuple(step.get("cps", script.get("cps", (0.04, 0.12)))),
                            enter=step.get("enter", True), rng=rng)
        if "keys" in step:
            sess.send(decode_keys(step["keys"]))
            sess.log("keys", keys=step["keys"])
        if "wait" in step:
            w = dict(defaults)
            w.update(step["wait"])
            res = sess.wait(expect=expect, **w)
            if res == "timeout" and step.get("required", True):
                sess.log("abort", reason="wait timeout", bottom=sess.bottom())
                return False
        if "snapshot" in step:
            path = f"{sess.cast_path}.{step['snapshot']}.txt"
            with open(path, "w", encoding="utf-8") as f:
                f.write(sess.text())
    return True


def run_live(sess):
    """A person types. Their keys go to the TUI and into the cast as "i" events."""
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    tty.setraw(fd)
    try:
        while sess.alive or sess.proc.poll() is None:
            r, _, _ = select.select([fd], [], [], 0.2)
            if fd in r:
                data = os.read(fd, 1024)
                if not data:
                    break
                sess.send(data.decode("utf-8", "replace"))
            if sess.proc.poll() is not None:
                break
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cast", required=True)
    ap.add_argument("--script")
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--cols", type=int, default=120)
    ap.add_argument("--rows", type=int, default=36)
    ap.add_argument("--cwd")
    ap.add_argument("--echo", action="store_true", help="mirror the TUI to this terminal")
    ap.add_argument("--seed", type=int)
    ap.add_argument("--title")
    ap.add_argument("argv", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    argv = a.argv[1:] if a.argv and a.argv[0] == "--" else a.argv
    script = json.load(open(a.script)) if a.script else {"steps": []}
    if not argv:
        argv = script.get("argv")
    if not argv:
        ap.error("no command")
    sess = Session(argv, a.cast, a.cols, a.rows, cwd=a.cwd, echo=a.echo or a.live, title=a.title,
                   ignore_lines=script.get("ignore_lines", ()))
    ok = True
    try:
        if a.live:
            run_live(sess)
        else:
            ok = run_script(sess, script, seed=a.seed)
    finally:
        meta = sess.finish(timeout=script.get("exit_timeout", 10.0))
    print(json.dumps({"ok": ok, **{k: meta[k] for k in ("cast", "start_epoch_ms", "duration_s", "exit")},
                      "chapters": len(meta["chapters"])}), file=sys.stderr)
    sys.exit(0 if ok else 2)


if __name__ == "__main__":
    main()
