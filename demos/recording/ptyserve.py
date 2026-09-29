#!/usr/bin/env python3
"""ptyserve: ONE recorded TUI seat (a pty running claude, codex, zsh, a feed...) behind a small
HTTP control API on 127.0.0.1, so a director can drive it shot by shot with curl.

It wraps ptydrive.Session (pty + pyte screen model + terminal-query answering + human-pace
typing) and adds: a long-lived server, per-request idle/prompt/busy waits, regex waits, runtime
expect rules, and recording restarts that begin a NEW cast without killing the TUI.

Launch (run with the rec/.venv python, which has pyte):
  .venv/bin/python ptyserve.py --port 7801 --cast-dir out/casts --name jhonny-claude \
      --cols 120 --rows 36 --cwd ~/demo/jhonny --env KEY=VAL --unset VAR \
      [--prompt REGEX]... [--busy REGEX]... [--ignore REGEX]... [--dialog REGEX]... [--tail N] [--expect rules.json] \
      [--title T] [--no-scrub] [--exit-with-child] -- argv...

Files, per cast (a new set after every /record/restart):
  <cast-dir>/<name>-<YYYYmmdd-HHMMSS>-<NN>.cast             asciicast v2 ("o", "i", "m" events).
      Header carries x_start_epoch_ms (wall clock of t=0). A restarted cast opens with one "o"
      event at t=0 that repaints the CURRENT screen (colors, cursor, scroll region), so the new
      file never starts blank.
  <cast>.meta.json   start/end epoch ms, chapters [{epoch_ms, t, label}], reason it closed.
  <cast>.log.jsonl   typist actions (typed, keys, waits, markers) with epoch ms.
  <cast-dir>/<name>.server.jsonl  every action across all casts; <name>.server.json  pid/port.

HTTP (JSON in and out; GET params or a JSON body both work):
  GET  /status                  alive, pid, idle_s, busy, prompt_visible, dialog, recording, cast, ...
  GET  /screen[?format=text|json|ansi]   current screen (plain rows by default)
  POST /type      {text, enter:true, pace:"human"|"fast"|"instant"|"paste", cps:[min,max]}
                  or the raw text as the body: curl --data-binary 'hi' '...:7801/type?pace=human&enter=true'
  POST /keys      {keys:"escape|enter|up|down|tab|ctrl-c|1|wait:0.5|text:abc", gap:0.12}
  POST /wait_idle {seconds:3, timeout:600, ignore:[re], prompt:[re], busy:[re], min_secs, tail,
                   stop_on_dialog:true}
                  200 idle: quiet for `seconds` with the prompt visible and nothing busy.
                  409 dialog: quiet for `seconds` with a modal up (a --dialog match: permission,
                      trust, approval). Returned at once, not after the timeout; the body carries
                      result "dialog", "dialog" (the matched text) and "screen". Answer it with
                      /keys, then wait again. stop_on_dialog:false waits through dialogs instead.
                  408 timeout, 410 child exited. Every result carries the screen and "dialog".
  POST /wait_for  {regex, timeout:60, fresh:false, icase:false}   200 / 408 / 410
  POST /marker    {label}
  POST /record/restart {}       close the current cast (meta written), start a NEW one now
  POST /record/start   {}       start a cast if none is open (else returns the open one)
  POST /stop      {kill:false}  close the current cast, keep files; the TUI keeps running.
                                kill:true also ends the TUI and this server.
  POST /quit      {}            close the cast, end the TUI (SIGHUP to its process group), exit.
  GET  /expect ; POST /expect {rules:[{name, regex, keys, once, cooldown, delay, marker}], replace}

Requests carrying an Origin or Sec-Fetch-* header, or a Host other than 127.0.0.1/localhost:<port>,
are refused: /type into a shell is code execution, so no web page may reach this API.
"""
import argparse
import codecs
import collections
import json
import os
import random
import re
import select
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from ptydrive import QUERY_PATTERNS, Session, now_ms  # noqa: E402

# Variables that would make a child TUI think it runs inside the director's own host
# (a nested Claude Code refuses to start with CLAUDECODE set) or inside a terminal it is not.
SCRUB_EXACT = {"CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT", "TERM_PROGRAM", "TERM_PROGRAM_VERSION",
               "TERM_SESSION_ID", "TERM_FEATURES", "LC_TERMINAL", "LC_TERMINAL_VERSION", "COLORFGBG",
               "TMUX", "TMUX_PANE", "STY", "WINDOWID", "CODEX_THREAD_ID"}
SCRUB_PREFIX = ("CLAUDE_CODE_", "ITERM_", "KITTY_", "WEZTERM_", "VSCODE_", "GHOSTTY_", "CODEX_SANDBOX")

ANSI_RX = re.compile(
    r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)"      # OSC
    r"|\x1bP[^\x1b]*\x1b\\"                   # DCS
    r"|\x1b\[[0-?]*[ -/]*[@-~]"               # CSI
    r"|\x1b[()*+][0-9A-Za-z]"                 # charset designation
    r"|\x1b[^\[\]P()*+]")                     # two-byte escapes
CTRL_RX = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")

KEYMAP = {
    "enter": "\r", "return": "\r", "cr": "\r", "escape": "\x1b", "esc": "\x1b", "tab": "\t",
    "shift-tab": "\x1b[Z", "backtab": "\x1b[Z", "backspace": "\x7f", "bs": "\x7f", "space": " ",
    "delete": "\x1b[3~", "del": "\x1b[3~", "insert": "\x1b[2~", "pageup": "\x1b[5~", "pgup": "\x1b[5~",
    "pagedown": "\x1b[6~", "pgdn": "\x1b[6~", "alt-enter": "\x1b\r", "newline": "\n", "lf": "\n",
    "f1": "\x1bOP", "f2": "\x1bOQ", "f3": "\x1bOR", "f4": "\x1bOS", "f5": "\x1b[15~", "f6": "\x1b[17~",
    "f7": "\x1b[18~", "f8": "\x1b[19~", "f9": "\x1b[20~", "f10": "\x1b[21~", "f11": "\x1b[23~", "f12": "\x1b[24~",
}
CURSOR_KEYS = {"up": "A", "down": "B", "right": "C", "left": "D", "home": "H", "end": "F"}
PACES = {"human": (0.04, 0.12), "fast": (0.012, 0.035)}

NAMED = {"black": 0, "red": 1, "green": 2, "brown": 3, "blue": 4, "magenta": 5, "cyan": 6, "white": 7}
HEX6 = re.compile(r"^[0-9a-fA-F]{6}$")


def _color(c, fg):
    if c in NAMED:
        return [str((30 if fg else 40) + NAMED[c])]
    if c.startswith("bright") and c[6:] in NAMED:
        return [str((90 if fg else 100) + NAMED[c[6:]])]
    if HEX6.match(c or ""):
        r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
        return [f"{38 if fg else 48};2;{r};{g};{b}"]
    return ["39" if fg else "49"]


def sgr(ch):
    p = ["0"]
    if ch.bold:
        p.append("1")
    if ch.italics:
        p.append("3")
    if ch.underscore:
        p.append("4")
    if ch.blink:
        p.append("5")
    if ch.reverse:
        p.append("7")
    if ch.strikethrough:
        p.append("9")
    return "\x1b[" + ";".join(p + _color(ch.fg, True) + _color(ch.bg, False)) + "m"


def strip_ansi(s):
    s = ANSI_RX.sub("", s).replace("\r\n", "\n").replace("\r", "\n")
    return CTRL_RX.sub("", s)


def compile_all(pats, flags=re.M):
    return [p if isinstance(p, re.Pattern) else re.compile(p, flags) for p in (pats or [])]


class Settler:
    """Settled-screen tracker. The screen is sampled; a change only counts once it has persisted
    for `settle` seconds, so a TUI that repaints in many small writes (clear, then redraw) does
    not look busy when nothing but an ignored row changed. An unsettled change (a spinner that
    keeps moving) leaves `pending` set, and a pending change always blocks idle."""

    def __init__(self, ignore, rows, last_change, settle=0.25):
        self.ignore, self.settle = ignore, settle
        self.stable = self._sig(rows)
        self.pending, self.pending_since = None, 0.0
        self.last_change = last_change

    def _sig(self, rows):
        return "\n".join(r for r in rows if not any(p.search(r) for p in self.ignore))

    def sample(self, rows, now):
        cur = self._sig(rows)
        if cur == self.stable:
            self.pending = None
        elif cur != self.pending:
            self.pending, self.pending_since = cur, now
        elif now - self.pending_since >= self.settle:
            self.stable, self.last_change, self.pending = cur, self.pending_since, None

    def quiet_for(self, now):
        return 0.0 if self.pending is not None else max(0.0, now - self.last_change)


class Seat(Session):
    # ptydrive.Session assigns a plain Lock in __init__; this seat needs one re-entrant lock that
    # covers "write the event AND feed the screen", so a cast restart can never split a chunk.
    lock = property(lambda self: self._rlock, lambda self, _v: None)

    def __init__(self, argv, cast_dir, name, cols, rows, cwd, env, title, ignore, busy, prompt, tail,
                 server_log, dialog=()):
        self._rlock = threading.RLock()
        self.name, self.cast_dir, self.cast_seq = name, cast_dir, 0
        self.busy_rx, self.prompt_rx, self.tail = compile_all(busy), compile_all(prompt), tail
        self.dialog_rx = compile_all(dialog)
        self.settler = None                 # seat-level settled screen, launch ignore rows removed
        self.last_input = 0.0               # monotonic time of the last byte sent to the TUI
        self.recent = collections.deque()   # (seq, text) raw output chunks, bounded by chars
        self.recent_chars, self.out_seq = 0, 0
        self.recording, self.exit_code, self.closed_meta = True, None, []
        self.input_lock = threading.Lock()
        self.expect_rules = []
        self.server_log = server_log
        self.rng = random.Random()
        self.title_text = title or os.path.basename(argv[0])
        os.makedirs(cast_dir, exist_ok=True)
        super().__init__(argv, self._next_cast_path(), cols, rows, cwd=cwd, env=env, title=title,
                         ignore_lines=ignore)
        with self.lock:
            self.cast.flush()  # ptydrive writes the header unflushed; a new cast must be readable at once
            self.settler = Settler(self.ignore, self.rows_now(), time.monotonic())
        self.log("start", argv=argv, cwd=cwd, cast=self.cast_path)

    # ---- files ---------------------------------------------------------------------------
    def _next_cast_path(self):
        stamp = time.strftime("%Y%m%d-%H%M%S")
        path = os.path.join(self.cast_dir, f"{self.name}-{stamp}-{self.cast_seq:02d}.cast")
        self.cast_seq += 1
        return path

    def _event(self, code, data):
        with self.lock:
            t = time.monotonic() - self.t0_mono
            if self.recording and self.cast and not self.cast.closed:
                self.cast.write(json.dumps([round(t, 6), code, data], ensure_ascii=False) + "\n")
                self.cast.flush()
        return t

    def log(self, kind, **kw):
        with self.lock:
            rec = {"epoch_ms": round(now_ms(), 1), "t": round(time.monotonic() - self.t0_mono, 3),
                   "kind": kind, "cast": os.path.basename(self.cast_path) if self.recording else None}
            rec.update(kw)
            line = json.dumps(rec, ensure_ascii=False) + "\n"
            lf = getattr(self, "log_f", None)
            if self.recording and lf and not lf.closed:
                lf.write(line)
                lf.flush()
        self.server_log(rec)

    def marker(self, label):
        with self.lock:
            if not self.recording:
                self.log("marker", label=label, recorded=False)
                return {"recording": False, "epoch_ms": round(now_ms(), 1)}
            t = self._event("m", label)
            ch = {"epoch_ms": round(self.t0_wall_ms + t * 1000, 1), "t": round(t, 3), "label": label}
            self.chapters.append(ch)
            self.log("marker", label=label)
            return {"recording": True, **ch}

    def close_cast(self, reason):
        """Close the open cast and write its meta. Keeps every file. Returns the meta."""
        with self.lock:
            if not self.recording:
                return None
            end_ms = now_ms()
            self.log("record.close", reason=reason)
            self.cast.close()
            meta = {"cast": os.path.abspath(self.cast_path), "name": self.name,
                    "start_epoch_ms": round(self.t0_wall_ms, 3), "end_epoch_ms": round(end_ms, 3),
                    "duration_s": round((end_ms - self.t0_wall_ms) / 1000, 3), "cols": self.cols,
                    "rows": self.rows, "argv": self.argv, "exit": self.proc.poll(), "reason": reason,
                    "chapters": self.chapters}
            with open(self.cast_path + ".meta.json", "w", encoding="utf-8") as f:
                json.dump(meta, f, indent=2)
            self.log_f.close()
            self.recording = False
            self.closed_meta.append(meta)
        self.server_log({"epoch_ms": round(end_ms, 1), "kind": "record.closed", "meta": meta})
        return meta

    def open_cast(self, label=None):
        """Start a NEW cast now. Its first event repaints the current screen at t=0."""
        with self.lock:
            prev = self.close_cast("restart") if self.recording else None
            self.cast_path = self._next_cast_path()
            self.chapters = []
            self.t0_mono = time.monotonic()
            self.t0_wall_ms = now_ms()
            self.log_f = open(self.cast_path + ".log.jsonl", "w", encoding="utf-8")
            self.cast = open(self.cast_path, "w", encoding="utf-8")
            header = {"version": 2, "width": self.cols, "height": self.rows,
                      "timestamp": int(self.t0_wall_ms // 1000), "x_start_epoch_ms": round(self.t0_wall_ms, 3),
                      "command": " ".join(self.argv), "title": self.title_text,
                      "env": {"TERM": "xterm-256color", "SHELL": os.environ.get("SHELL", "/bin/zsh")},
                      "x_restart_of_seat": self.name}
            self.cast.write(json.dumps(header, ensure_ascii=False) + "\n")
            self.cast.write(json.dumps([0.0, "o", self.screen_ansi()], ensure_ascii=False) + "\n")
            self.cast.flush()
            self.recording = True
            self.log("record.open", cast=self.cast_path)
            if label:
                self.marker(label)
            return {"cast": os.path.abspath(self.cast_path), "start_epoch_ms": round(self.t0_wall_ms, 3),
                    "previous": prev}

    # ---- output ----------------------------------------------------------------------------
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
            nowm = time.monotonic()
            with self.lock:
                self._event("o", text)
                self.last_output = nowm
                self.out_seq += 1
                self.recent.append((self.out_seq, text))
                self.recent_chars += len(text)
                while self.recent_chars > 400_000 and len(self.recent) > 1:
                    self.recent_chars -= len(self.recent.popleft()[1])
                self.raw_tail = (self.raw_tail + text)[-20000:]
                if self.screen is not None:
                    try:
                        self.stream.feed(text)
                    except Exception:  # an unmodelled sequence must never stop the recording
                        pass
            for rx, build in QUERY_PATTERNS:
                for m in rx.finditer(text):
                    self._answer(build(m, self))
        self.alive = False
        for _ in range(40):
            if self.proc.poll() is not None:
                break
            time.sleep(0.05)
        self.exit_code = self.proc.poll()
        self.log("child.exit", code=self.exit_code)
        self.close_cast("child-exited")

    # ---- screen ----------------------------------------------------------------------------
    def screen_ansi(self):
        s = self.screen
        if s is None:
            return ""
        with self.lock:
            out = []
            if (1049 << 5) in s.mode:
                out.append("\x1b[?1049h")
            out.append("\x1b[r\x1b[0m\x1b[H\x1b[2J")
            for y in range(s.lines):
                row = s.buffer[y]
                last = -1
                for x in range(s.columns):
                    ch = row[x]
                    if (ch.data not in (" ", "") or ch.bg != "default" or ch.reverse or ch.underscore
                            or ch.strikethrough):
                        last = x
                if last < 0:
                    continue
                out.append(f"\x1b[{y + 1};1H")
                prev = None
                for x in range(last + 1):
                    ch = row[x]
                    if ch.data == "":  # right half of a wide character
                        continue
                    if ch[1:] != prev:
                        out.append(sgr(ch))
                        prev = ch[1:]
                    out.append(ch.data)
            out.append("\x1b[0m")
            if s.margins:
                out.append(f"\x1b[{s.margins.top + 1};{s.margins.bottom + 1}r")
            out.append(f"\x1b[{s.cursor.y + 1};{s.cursor.x + 1}H")
            out.append(sgr(s.cursor.attrs))
            out.append("\x1b[?25h" if (25 << 5) in s.mode else "\x1b[?25l")
            return "".join(out)

    def rows_now(self):
        with self.lock:
            if self.screen is None:
                return self.lines()
            return [l.rstrip() for l in self.screen.display]

    def sample_loop(self, stop, every=0.05):
        while not stop.is_set():
            self.settler.sample(self.rows_now(), time.monotonic())
            self.last_change = self.settler.last_change
            stop.wait(every)

    def search_text(self, tail=None):
        rows = self.lines()
        if tail:
            rows = [l for l in rows if l.strip()][-tail:]
        return "\n".join(rows)

    def is_busy(self, busy=None, tail=None):
        text = self.search_text(tail or self.tail)
        for b in (self.busy_rx if busy is None else busy):
            if b.search(text):
                return b.pattern
        return None

    def prompt_match(self, prompt=None, tail=None):
        pats = self.prompt_rx if prompt is None else prompt
        if not pats:
            return ""
        text = self.search_text(tail or self.tail)
        for p in pats:
            if p.search(text):
                return p.pattern
        return None

    def dialog_match(self):
        text = self.text()
        for d in self.dialog_rx:
            m = d.search(text)
            if m:
                return m.group(0)
        return None

    def status(self):
        nowm = time.monotonic()
        cur = self.screen.cursor if self.screen is not None else None
        return {"name": self.name, "alive": self.proc.poll() is None, "exit_code": self.proc.poll(),
                "server_pid": os.getpid(), "child_pid": self.proc.pid,
                "idle_s": round(self.settler.quiet_for(nowm), 2), "output_quiet_s": round(nowm - self.last_output, 2),
                "busy": self.is_busy() is not None, "busy_match": self.is_busy(),
                "prompt_visible": self.prompt_match() is not None, "dialog": self.dialog_match(),
                "typing": self.input_lock.locked(),
                "recording": self.recording, "cast": os.path.abspath(self.cast_path) if self.recording else None,
                "cast_start_epoch_ms": round(self.t0_wall_ms, 3) if self.recording else None,
                "closed_casts": [m["cast"] for m in self.closed_meta],
                "cols": self.cols, "rows": self.rows,
                "cursor": {"x": cur.x, "y": cur.y} if cur else None, "expect_rules": len(self.expect_rules)}

    # ---- input -----------------------------------------------------------------------------
    def send(self, s, record=True):
        self.last_input = time.monotonic()
        super().send(s, record=record)

    def keys_to_bytes(self, keys):
        tokens = keys if isinstance(keys, list) else str(keys).split("|")
        app_cursor = self.screen is not None and (1 << 5) in self.screen.mode  # DECCKM
        out = []
        for tok in tokens:
            if tok == "":
                continue
            if tok.startswith("text:"):
                out.append(("send", tok[5:]))
                continue
            if tok.startswith("wait:"):
                out.append(("wait", float(tok[5:])))
                continue
            if tok.startswith("hex:"):
                out.append(("send", bytes.fromhex(tok[4:]).decode("utf-8", "replace")))
                continue
            k = tok.strip().lower()
            if k in KEYMAP:
                out.append(("send", KEYMAP[k]))
            elif k in CURSOR_KEYS:
                out.append(("send", ("\x1bO" if app_cursor else "\x1b[") + CURSOR_KEYS[k]))
            elif re.fullmatch(r"(ctrl|c)-[a-z]", k):
                out.append(("send", chr(ord(k[-1]) - 96)))
            elif k in ("ctrl-[",):
                out.append(("send", "\x1b"))
            elif len(tok) == 1 or not any(c.isalpha() for c in tok):
                out.append(("send", tok))   # a literal: "1", "y", "/", "?"
            else:
                raise ValueError(f"unknown key name: {tok!r}")
        return out

    def press(self, keys, gap=0.12):
        plan = self.keys_to_bytes(keys)
        with self.input_lock:
            for i, (op, val) in enumerate(plan):
                if op == "wait":
                    time.sleep(val)
                    continue
                self.send(val)
                if i < len(plan) - 1:
                    time.sleep(gap)
        self.log("keys", keys=keys)

    def type_text(self, text, enter=True, pace="human", cps=None, enter_delay=None):
        t0 = now_ms()
        with self.input_lock:
            if pace in ("instant", "paste"):
                self.log("typed", text=text, pace=pace)
                if pace == "paste" and self.screen is not None and (2004 << 5) in self.screen.mode:
                    self.send("\x1b[200~" + text + "\x1b[201~")
                else:
                    self.send(text)
                if enter:
                    time.sleep(enter_delay if enter_delay is not None else self.rng.uniform(0.35, 0.8))
                    self.send("\r")
            else:
                rate = tuple(cps) if cps else PACES.get(pace, PACES["human"])
                self.type_human(text, cps=rate, enter=enter, rng=self.rng)
        return {"ok": True, "chars": len(text), "enter": enter, "pace": pace,
                "started_epoch_ms": round(t0, 1), "ended_epoch_ms": round(now_ms(), 1)}

    # ---- waiting ---------------------------------------------------------------------------
    def wait_idle(self, seconds=3.0, timeout=600.0, ignore=None, prompt=None, busy=None, min_secs=0.0, tail=None,
                  stop_on_dialog=True):
        """Block until the screen has been quiet for `seconds` AND the input prompt is visible (and
        no busy pattern shows). A modal dialog (a --dialog match) hides the prompt, so it could never
        satisfy that; instead, once the screen has been quiet for `seconds` with a dialog up, return
        result "dialog" at once (HTTP 409) with the dialog text and the screen, so the director can
        answer it with /keys. stop_on_dialog=False waits through a dialog instead (for one an expect
        rule is known to answer)."""
        start = time.monotonic()
        ignore = self.ignore + compile_all(ignore)
        prompt = None if prompt is None else compile_all(prompt)
        busy = None if busy is None else compile_all(busy)
        # Quiet is measured from the later of the seat's last settled change and the last byte
        # sent, so a wait issued right after /type never returns before the TUI has reacted.
        w = Settler(ignore, self.rows_now(), max(self.settler.last_change, self.last_input))
        if self.settler.pending is not None:
            w.last_change = start
        while True:
            nowm = time.monotonic()
            w.sample(self.rows_now(), nowm)
            if self.proc.poll() is not None and not self.alive:
                return self._wait_result("exited", start, w)
            if nowm - start > timeout:
                return self._wait_result("timeout", start, w)
            if w.quiet_for(nowm) >= seconds and nowm - start >= min_secs:
                if stop_on_dialog and self.dialog_match() is not None:
                    return self._wait_result("dialog", start, w)
                pm = self.prompt_match(prompt, tail)
                if pm is not None and self.is_busy(busy, tail) is None:
                    return self._wait_result("idle", start, w, prompt_match=pm)
            time.sleep(0.05)

    def _wait_result(self, result, start, w, **kw):
        waited = round(time.monotonic() - start, 2)
        self.log("wait_idle", result=result, waited=waited)
        return {"result": result, "waited_s": waited, "idle_for_s": round(w.quiet_for(time.monotonic()), 2),
                "busy_match": self.is_busy(), "dialog": self.dialog_match(), "screen": self.lines(), **kw}

    def wait_for(self, regex, timeout=60.0, fresh=False, icase=False):
        rx = re.compile(regex, re.M | (re.I if icase else 0))
        start = time.monotonic()
        with self.lock:
            seq0 = self.out_seq

        def screen_hit():
            text = self.text()
            m = rx.search(text) or rx.search(re.sub(r"\s+", " ", text))
            return m.group(0) if m else None

        was_on_screen = screen_hit() is not None
        while True:
            hit = screen_hit()
            if hit is not None and not (fresh and was_on_screen):
                return self._for_result("matched", start, regex, where="screen", match=hit)
            if hit is None:
                was_on_screen = False
            with self.lock:
                chunks = [t for s, t in self.recent if s > seq0]
            if chunks:
                raw = strip_ansi("".join(chunks)[-200_000:])
                m = rx.search(raw) or rx.search(re.sub(r"\s+", " ", raw))
                if m:
                    return self._for_result("matched", start, regex, where="output", match=m.group(0))
            if not self.alive and self.proc.poll() is not None:
                return self._for_result("exited", start, regex)
            if time.monotonic() - start > timeout:
                return self._for_result("timeout", start, regex)
            time.sleep(0.1)

    def _for_result(self, result, start, regex, **kw):
        waited = round(time.monotonic() - start, 2)
        self.log("wait_for", result=result, regex=regex, waited=waited, **kw)
        return {"result": result, "waited_s": waited, "screen": self.lines(), **kw}

    # ---- expect rules (auto-answers, e.g. a folder-trust dialog) ------------------------------
    def set_expect(self, rules, replace=False):
        norm = []
        for r in rules:
            r = dict(r)
            if "<" not in r["keys"]:
                r["keys"] = "".join(v for op, v in self.keys_to_bytes(r["keys"]) if op == "send")
            norm.append(r)
        self.expect_rules = norm if replace else self.expect_rules + norm
        self.log("expect.set", rules=[r.get("name", r["regex"]) for r in self.expect_rules])

    def expect_loop(self, stop):
        while not stop.is_set():
            if self.expect_rules and self.proc.poll() is None and self.input_lock.acquire(blocking=False):
                try:
                    self.run_expect(self.expect_rules)
                finally:
                    self.input_lock.release()
            stop.wait(0.25)

    # ---- ending ----------------------------------------------------------------------------
    def end_child(self):
        if self.proc.poll() is not None:
            return self.proc.returncode
        for sig, wait in ((signal.SIGHUP, 3.0), (signal.SIGTERM, 2.0), (signal.SIGKILL, 2.0)):
            try:
                os.killpg(self.proc.pid, sig)   # the child is a session leader: its own group only
            except (ProcessLookupError, PermissionError):
                break
            deadline = time.monotonic() + wait
            while self.proc.poll() is None and time.monotonic() < deadline:
                time.sleep(0.05)
            if self.proc.poll() is not None:
                break
        self.reader.join(timeout=2.0)
        return self.proc.poll()


def make_handler(seat, port, shutdown):
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}

    class H(BaseHTTPRequestHandler):
        server_version = "ptyserve/1"
        protocol_version = "HTTP/1.0"

        def log_message(self, fmt, *args):
            pass

        def _reply(self, code, body, ctype="application/json"):
            data = body.encode("utf-8") if isinstance(body, str) else json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("content-type", ctype + "; charset=utf-8")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _guard(self):
            if self.headers.get("Origin") or any(h.lower().startswith("sec-fetch-") for h in self.headers.keys()):
                self._reply(403, {"error": "browser-originated requests are refused"})
                return False
            if self.headers.get("Host", "") not in allowed_hosts:
                self._reply(403, {"error": "bad Host header"})
                return False
            return True

        def _params(self):
            u = urlparse(self.path)
            params = {k: v[-1] for k, v in parse_qs(u.query).items()}
            n = int(self.headers.get("content-length") or 0)
            if n:
                raw = self.rfile.read(n).decode("utf-8", "replace")
                if raw.strip():
                    try:
                        body = json.loads(raw)
                    except json.JSONDecodeError:
                        body = None
                    if isinstance(body, dict):
                        params.update(body)
                    else:
                        params["_raw"] = raw   # /type accepts the text itself as a plain body
            return u.path.rstrip("/") or "/", params

        def do_GET(self):
            if not self._guard():
                return
            try:
                path, p = self._params()
                if path == "/status":
                    return self._reply(200, seat.status())
                if path == "/screen":
                    fmt = p.get("format", "text")
                    if fmt == "json":
                        cur = seat.screen.cursor if seat.screen is not None else None
                        return self._reply(200, {"rows": seat.lines(), "cursor": {"x": cur.x, "y": cur.y} if cur else None,
                                                 "cols": seat.cols, "rows_n": seat.rows, "epoch_ms": round(now_ms(), 1)})
                    if fmt == "ansi":
                        return self._reply(200, seat.screen_ansi(), "text/plain")
                    return self._reply(200, "\n".join(seat.lines()) + "\n", "text/plain")
                if path == "/expect":
                    return self._reply(200, {"rules": seat.expect_rules})
                return self._reply(404, {"error": "unknown path"})
            except Exception as e:  # noqa: BLE001
                return self._reply(500, {"error": str(e)})

        def do_POST(self):
            if not self._guard():
                return
            try:
                path, p = self._params()
                b = lambda k, d: p.get(k, d) if not isinstance(p.get(k, d), str) else p.get(k, d).lower() in ("1", "true", "yes")  # noqa: E731
                if path == "/type":
                    text = p.get("text", p.get("_raw"))
                    if text is None:
                        return self._reply(400, {"error": "text required (JSON {text} or the raw text as the body)"})
                    ed = p.get("enter_delay")
                    return self._reply(200, seat.type_text(str(text), enter=b("enter", True), pace=p.get("pace", "human"),
                                                           cps=p.get("cps"), enter_delay=float(ed) if ed is not None else None))
                if "_raw" in p:
                    return self._reply(400, {"error": "body must be a JSON object"})
                if path == "/keys":
                    seat.press(p.get("keys", ""), gap=float(p.get("gap", 0.12)))
                    return self._reply(200, {"ok": True, "keys": p.get("keys"), "epoch_ms": round(now_ms(), 1)})
                if path == "/wait_idle":
                    one = lambda v: [v] if isinstance(v, str) else v  # noqa: E731
                    r = seat.wait_idle(seconds=float(p.get("seconds", p.get("idle", 3))), timeout=float(p.get("timeout", 600)),
                                       ignore=one(p.get("ignore")), prompt=one(p.get("prompt")), busy=one(p.get("busy")),
                                       min_secs=float(p.get("min_secs", 0)), tail=int(p["tail"]) if p.get("tail") else None,
                                       stop_on_dialog=b("stop_on_dialog", True))
                    return self._reply({"idle": 200, "dialog": 409, "timeout": 408, "exited": 410}[r["result"]], r)
                if path == "/wait_for":
                    if not p.get("regex"):
                        return self._reply(400, {"error": "regex required"})
                    r = seat.wait_for(p["regex"], timeout=float(p.get("timeout", 60)), fresh=b("fresh", False),
                                      icase=b("icase", False))
                    return self._reply({"matched": 200, "timeout": 408, "exited": 410}[r["result"]], r)
                if path == "/marker":
                    return self._reply(200, seat.marker(str(p.get("label", ""))))
                if path == "/record/restart":
                    return self._reply(200, seat.open_cast(p.get("label")))
                if path == "/record/start":
                    if seat.recording:
                        return self._reply(200, {"cast": os.path.abspath(seat.cast_path), "start_epoch_ms": round(seat.t0_wall_ms, 3),
                                                 "already": True})
                    return self._reply(200, seat.open_cast(p.get("label")))
                if path == "/stop":
                    meta = seat.close_cast("stop")
                    if b("kill", False):
                        code = seat.end_child()
                        self._reply(200, {"meta": meta, "exit": code, "server": "exiting"})
                        shutdown()
                        return None
                    return self._reply(200, {"meta": meta, "recording": False, "alive": seat.proc.poll() is None})
                if path == "/quit":
                    meta = seat.close_cast("quit")
                    code = seat.end_child()
                    self._reply(200, {"meta": meta, "exit": code, "server": "exiting"})
                    shutdown()
                    return None
                if path == "/expect":
                    seat.set_expect(p.get("rules", []), replace=b("replace", False))
                    return self._reply(200, {"rules": seat.expect_rules})
                return self._reply(404, {"error": "unknown path"})
            except (ValueError, KeyError, re.error) as e:
                return self._reply(400, {"error": str(e)})
            except Exception as e:  # noqa: BLE001
                return self._reply(500, {"error": f"{type(e).__name__}: {e}"})

    return H


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, required=True)
    ap.add_argument("--cast-dir", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--cols", type=int, default=120)
    ap.add_argument("--rows", type=int, default=36)
    ap.add_argument("--cwd")
    ap.add_argument("--env", action="append", default=[], metavar="KEY=VAL")
    ap.add_argument("--unset", action="append", default=[], metavar="KEY")
    ap.add_argument("--no-scrub", action="store_true", help="keep CLAUDECODE, TERM_PROGRAM, ... in the child env")
    ap.add_argument("--prompt", action="append", default=[], help="default prompt regex for /wait_idle")
    ap.add_argument("--busy", action="append", default=[], help="default busy regex (blocks idle, sets status.busy)")
    ap.add_argument("--ignore", action="append", default=[], help="rows matching this never count as activity")
    ap.add_argument("--tail", type=int, default=None, help="prompt/busy regexes look at the bottom N non-empty rows")
    ap.add_argument("--dialog", action="append", default=[],
                    help="regex for a modal dialog on screen; reported as status.dialog and in wait results")
    ap.add_argument("--expect", help="JSON file: a list of expect rules to run in the background")
    ap.add_argument("--title")
    ap.add_argument("--exit-with-child", action="store_true")
    ap.add_argument("argv", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    argv = a.argv[1:] if a.argv and a.argv[0] == "--" else a.argv
    if not argv:
        ap.error("no command after --")

    env = dict(os.environ)
    if not a.no_scrub:
        for k in list(env):
            if k in SCRUB_EXACT or k.startswith(SCRUB_PREFIX):
                del env[k]
    for k in a.unset:
        env.pop(k, None)
    for kv in a.env:
        if "=" not in kv:
            ap.error(f"--env needs KEY=VAL, got {kv!r}")
        k, v = kv.split("=", 1)
        env[k] = v
    cwd = os.path.abspath(os.path.expanduser(a.cwd)) if a.cwd else None
    cast_dir = os.path.abspath(os.path.expanduser(a.cast_dir))
    os.makedirs(cast_dir, exist_ok=True)

    slog_lock = threading.Lock()
    slog = open(os.path.join(cast_dir, f"{a.name}.server.jsonl"), "a", encoding="utf-8")

    def server_log(rec):
        with slog_lock:
            slog.write(json.dumps(rec, ensure_ascii=False) + "\n")
            slog.flush()

    seat = Seat(argv, cast_dir, a.name, a.cols, a.rows, cwd, env, a.title, a.ignore, a.busy, a.prompt, a.tail, server_log,
                dialog=a.dialog)
    if a.expect:
        with open(a.expect, encoding="utf-8") as f:
            seat.set_expect(json.load(f))
    stop_evt = threading.Event()
    threading.Thread(target=seat.expect_loop, args=(stop_evt,), daemon=True).start()
    threading.Thread(target=seat.sample_loop, args=(stop_evt,), daemon=True).start()

    httpd = None

    def shutdown():
        stop_evt.set()
        threading.Thread(target=lambda: httpd and httpd.shutdown(), daemon=True).start()

    httpd = ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(seat, a.port, shutdown))
    httpd.daemon_threads = True

    def on_signal(signum, _frame):
        seat.close_cast(f"signal-{signum}")
        threading.Thread(target=lambda: (seat.end_child(), shutdown()), daemon=True).start()

    for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(s, on_signal)

    if a.exit_with_child:
        def watch():
            seat.reader.join()
            time.sleep(0.5)
            shutdown()
        threading.Thread(target=watch, daemon=True).start()

    info = {"ready": True, "name": a.name, "port": a.port, "pid": os.getpid(), "child_pid": seat.proc.pid,
            "cast": os.path.abspath(seat.cast_path), "cwd": cwd, "argv": argv, "started_epoch_ms": round(now_ms(), 1)}
    with open(os.path.join(cast_dir, f"{a.name}.server.json"), "w", encoding="utf-8") as f:
        json.dump(info, f, indent=2)
    print(json.dumps(info), flush=True)
    try:
        httpd.serve_forever(poll_interval=0.25)
    finally:
        seat.close_cast("server-exit")
        seat.end_child()
        httpd.server_close()
        slog.close()


if __name__ == "__main__":
    main()
