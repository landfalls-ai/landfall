#!/usr/bin/env python3
"""A stand-in for an agent TUI, for testing ptydrive without launching claude or codex.
Exercises: startup terminal queries (CPR + OSC 11, like crossterm/Ink), a folder-trust dialog,
a busy spinner with "esc to interrupt", a permission prompt, and a status line that repaints
every 5 s even when idle (like Claude Code's statusLine.refreshInterval)."""
import os, random, select, shutil, sys, termios, time, tty

out = sys.stdout
fd = sys.stdin.fileno()
cols, rows = shutil.get_terminal_size((120, 36))
lines = []
status_n = [0]


def w(s):
    out.write(s)
    out.flush()


def read_reply(timeout=2.0, end=b"R"):
    buf = b""
    deadline = time.time() + timeout
    while time.time() < deadline:
        r, _, _ = select.select([fd], [], [], 0.05)
        if fd in r:
            buf += os.read(fd, 64)
            if buf.endswith(end) or buf.endswith(b"\x07") or buf.endswith(b"\x1b\\"):
                return buf
    return None


def draw(prompt_text="", footer=None):
    w("\x1b[H\x1b[2J")
    body = lines[-(rows - 6):]
    for l in body:
        w(l[:cols] + "\r\n")
    w("\x1b[%d;1H" % (rows - 4))
    w("\x1b[38;5;240m" + "─" * cols + "\x1b[0m\r\n")
    w("\x1b[1m❯\x1b[0m " + prompt_text + "\r\n")
    w("\x1b[38;5;240m" + "─" * cols + "\x1b[0m\r\n")
    w(footer or ("\x1b[31m●\x1b[0m landfall · %d new · ? for shortcuts" % status_n[0]))


def key(timeout=None):
    r, _, _ = select.select([fd], [], [], timeout)
    return os.read(fd, 16).decode("utf-8", "replace") if fd in r else None


def menu(title, options):
    sel = 0
    while True:
        w("\x1b[H\x1b[2J" + title + "\r\n\r\n")
        for i, o in enumerate(options):
            w((" ❯ " if i == sel else "   ") + f"{i + 1}. {o}\r\n")
        w("\r\n Enter to confirm · Esc to cancel")
        k = key()
        if k in ("\x1b[B",):
            sel = min(sel + 1, len(options) - 1)
        elif k in ("\x1b[A",):
            sel = max(sel - 1, 0)
        elif k and k.isdigit() and 1 <= int(k) <= len(options):
            return int(k) - 1
        elif k == "\r":
            return sel
        elif k == "\x1b":
            return len(options) - 1


def spinner(seconds):
    frames = "·✢✳✶✻✽"
    end = time.time() + seconds
    i = 0
    while time.time() < end:
        draw(footer="\x1b[33m%s\x1b[0m Thinking… (%ds · esc to interrupt)" % (frames[i % len(frames)], int(end - time.time())))
        i += 1
        time.sleep(0.12)


def main():
    old = termios.tcgetattr(fd)
    tty.setraw(fd)
    try:
        w("\x1b[6n")
        cpr = read_reply()
        w("\x1b]11;?\x07")
        bg = read_reply(end=b"\x07")
        lines.append("fake-agent 0.1  cpr=%s  bg=%s" % ("ok" if cpr else "TIMEOUT", "ok" if bg else "TIMEOUT"))
        # Claude Code 2.1.283's folder-trust dialog, worded as in the installed binary. (The old
        # "Do you trust the files in this folder?" wording no longer occurs anywhere in it.)
        if menu(" Accessing workspace:\r\n\r\n " + os.getcwd() + "\r\n\r\n"
                " Quick safety check: Is this a project you created or one you trust? (Like your own code, a"
                " well-known open source project, or work from your team). If not, take a moment to review"
                " what's in this folder first.\r\n\r\n"
                " Claude Code'll be able to read, edit, and execute files here.\r\n\r\n Security guide",
                ["Yes, I trust this folder", "No, exit"]) != 0:
            return
        buf = ""
        last_status = time.time()
        draw()
        while True:
            k = key(0.5)
            if time.time() - last_status >= 5:
                status_n[0] += 1
                last_status = time.time()
                draw(buf)
            if k is None:
                continue
            if k == "\r":
                text, buf = buf, ""
                if text.strip() == "/exit":
                    break
                lines.append("\x1b[1m> " + text + "\x1b[0m")
                spinner(random.uniform(2.5, 4.5))
                if "tool" in text:
                    choice = menu("Tool use\r\n\r\n  landfall - query_signals (MCP)\r\n\r\nDo you want to proceed?",
                                  ["Yes", "Yes, and don't ask again for landfall commands", "No"])
                    lines.append("  ⎿ permission: " + ["allowed", "allowed always", "denied"][choice])
                    spinner(1.5)
                lines.append("⏺ Answer to: " + text)
                lines.append("  ⎿ p99 latency 2.4s → 380ms after rollback ✓")
                draw()
            elif k in ("\x7f", "\b"):
                buf = buf[:-1]
                draw(buf)
            elif k == "\x03":
                break
            else:
                buf += k
                draw(buf)
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
        w("\x1b[%d;1H\r\nbye\r\n" % rows)


if __name__ == "__main__":
    main()
