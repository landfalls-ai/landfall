#!/usr/bin/env python3
"""Test seats.sh + stop_all.sh without launching claude, codex or the sim feed.

STANDIN=1 puts fake_agent.py where claude and codex go (same env, cwd, ports), the shell seat is
real (zsh -f, one harmless echo), browsers run headless on a scratch profile root, and the sim
feed is only printed (DRY_RUN). Everything writes under out/test-seats.

  .venv/bin/python tests/test_seats.py
"""
import hashlib
import http.client
import json
import mmap
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import time

REC = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO_HOME = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
T = os.path.join(DEMO_HOME, "out", "test-seats")
HOME = os.path.expanduser("~")
DEMO_REAL = os.path.realpath(os.path.join(HOME, "demo"))
PICK_CFG = os.path.join(DEMO_HOME, "home2", ".config")
SEAT_CLAUDE_KNOBS = {"CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY", "CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION", "CLAUDE_CODE_DISABLE_AGENT_VIEW"}
TC = "/tmp/lfd/tc"   # short: a unix socket path must fit in 104 bytes
# Outbound network denied except localhost and unix sockets, for the codex config probe.
NO_NET = ('(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote unix-socket))'
          '(allow network-outbound (remote ip "localhost:*"))')
results = []
ENV = dict(os.environ, STANDIN="1", BROWSER_ARGS="--headless", PROFILE_ROOT=os.path.join(T, "profiles"),
           CAST_DIR=os.path.join(T, "casts"), RUN_DIR=os.path.join(T, "run"),
           XDG_CONFIG_HOME="/bogus/should-not-leak", AWS_PROFILE="should-be-unset", AWS_ENDPOINT_URL="http://should-be-unset")


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))


def sh(*args, env=ENV):
    return subprocess.run([os.path.join(REC, args[0]), *args[1:]], capture_output=True, text=True, env=env, cwd=REC)


def call(port, method, path, body=None, timeout=60):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    c.request(method, path, body=json.dumps(body).encode() if body is not None else None)
    r = c.getresponse()
    txt = r.read().decode()
    try:
        return r.status, json.loads(txt)
    except json.JSONDecodeError:
        return r.status, txt


def child_env(pid):
    out = subprocess.run(["ps", "eww", "-p", str(pid)], capture_output=True, text=True).stdout
    return out


def cwd_of(pid):
    out = subprocess.run(["lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], capture_output=True, text=True).stdout
    return next((l[1:] for l in out.splitlines() if l.startswith("n")), None)


def listening(port):
    return subprocess.run(["lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN"], capture_output=True).returncode == 0


def seats_var(name):
    for line in open(os.path.join(REC, "seats.sh"), encoding="utf-8"):
        if line.startswith(f"{name}='"):
            return line.split("'", 2)[1]
    raise KeyError(name)


def binary_has(path, phrase):
    with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        return m.find(phrase.encode()) != -1


def codex_mcp_names(override, codex_home):
    """Names `codex mcp list --json` reports for one -c override: how Codex split the key path."""
    env = {k: v for k, v in os.environ.items() if k != "OPENAI_API_KEY"}
    env["CODEX_HOME"] = codex_home
    p = subprocess.run(["sandbox-exec", "-p", NO_NET, "codex", "mcp", "list", "--json",
                        "-c", "check_for_update_on_startup=false", "-c", override],
                       capture_output=True, text=True, env=env, timeout=60)
    return [s["name"] for s in json.loads(p.stdout)]


def shell_line(port, cmd, rx, timeout=10):
    call(port, "POST", "/type", {"text": cmd, "pace": "instant"})
    code, r = call(port, "POST", "/wait_for", {"regex": rx, "timeout": timeout})
    call(port, "POST", "/wait_idle", {"seconds": 0.4, "timeout": 10})
    return code, r


def landfall_paths(xdg_config, xdg_runtime):
    """Where the landfall CLI (internal/auth/credentials.go cacheDir, internal/hooks/socket.go RuntimeDir)
    looks for credentials and the daemon socket, given the two env vars."""
    cfg = xdg_config or os.path.join(HOME, ".config")
    rt = os.path.join(xdg_runtime, "landfall") if xdg_runtime else os.path.join(HOME, ".local", "state", "landfall", "run")
    return os.path.join(cfg, "landfall", "credentials.json"), os.path.join(rt, "daemon.sock")


def main():
    subprocess.run(["rm", "-rf", T])
    # --- 1. dry run prints every seat, starts nothing ---
    r = sh("seats.sh", "start", "all", env=dict(ENV, DRY_RUN="1", STANDIN=""))
    out = r.stdout
    check("DRY_RUN start all exits 0", r.returncode == 0, r.stderr)
    check("dry run names all six seats", all(f"# {s} " in out for s in
          ("jhonny-claude", "pick-codex", "pick-shell", "sim-feed", "browser-jhonny", "browser-pickjonathan")))
    check("dry run launched nothing", not any(listening(p) for p in (7801, 7802, 7803, 7804, 7811, 7812)))
    lines = {l.split()[1]: l for l in out.splitlines() if l.startswith("# ")}
    cmds = [l for l in out.splitlines() if not l.startswith("# ")]
    claude_cmd = shlex.split(next(c for c in cmds if " claude " in c))
    codex_cmd = shlex.split(next(c for c in cmds if " codex " in c))
    sim_cmd = next(c for c in cmds if "sim-feed" in c)
    i = claude_cmd.index("claude")
    check("claude argv: setting-sources, settings, mcp-config, strict", claude_cmd[i:i + 3] == ["claude", "--setting-sources", "project,local"]
          and "--strict-mcp-config" in claude_cmd and any(x.endswith("jhonny-claude.settings.json") for x in claude_cmd)
          and any(x.endswith("jhonny-claude.mcp.json") for x in claude_cmd))
    j = codex_cmd.index("codex")
    tui = codex_cmd[j:]
    check("codex argv: -a never -s read-only, shell tools off, MCP approve",
          "never" in tui and "read-only" in tui and "shell_tool" in tui and "unified_exec" in tui
          and 'mcp_servers.landfall.default_tools_approval_mode="approve"' in tui)
    check("sim seat runs the live feed from the repo checkout with sandbox env",
          "simulation:web-edge-demo:live" in sim_cmd and os.path.realpath(os.path.join(REC, "..", "..")) in sim_cmd
          and "AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai" in sim_cmd)
    settings = json.load(open(os.path.join(DEMO_HOME, "seats", "jhonny-claude.settings.json")))
    check("claude settings: exactly hooks, statusLine, permissions", sorted(settings) == ["hooks", "permissions", "statusLine"]
          and sorted(settings["hooks"]) == ["FileChanged", "PreToolUse", "Stop", "UserPromptSubmit"]
          and settings["hooks"]["FileChanged"][0]["matcher"] == "room_events"
          and settings["statusLine"] == {"type": "command", "command": "landfall status", "refreshInterval": 5})

    # --- 1b. the folder-trust rule keys on words the INSTALLED Claude Code actually shows ---
    trust_rx = json.load(open(os.path.join(DEMO_HOME, "seats", "expect-claude-trust.json")))[0]["regex"]
    check("expect-claude-trust.json carries seats.sh TRUST_RX", trust_rx == seats_var("TRUST_RX"), trust_rx)
    claude_bin = shutil.which("claude")
    if claude_bin:
        real = os.path.realpath(claude_bin)
        present = [p for p in ("Quick safety check", "Yes, I trust this folder") if binary_has(real, p)]
        check(f"installed claude ({real.split('/')[-2]}) shows the 2.1.283 trust wording", len(present) == 2, present)
        check("the old 'Do you trust the files in this folder' wording is gone from it (why the old rule never fired)",
              not binary_has(real, "Do you trust the files in this folder"))
        check("the trust rule matches every trust phrase the binary carries",
              present and all(re.search(trust_rx, p) for p in present))
        check("DIALOG_RX flags the trust dialog by its own words, not only its footer",
              all(re.search(seats_var("DIALOG_RX"), p) for p in present))
        check("the OLD rule matches none of them (negative control)",
              not any(re.search("(?i)do you trust the files in this folder", p) for p in present))
    else:
        check("claude binary found for the trust-wording check", False, "claude not on PATH")

    # --- 1c. the Codex per-session trust key names the real cwd ---
    trust_arg = next(a for a in tui if a.startswith("projects."))
    want_path = f"{DEMO_REAL}/pickjonathan"
    check("codex trust override is unquoted: projects.<path>.trust_level=\"trusted\"",
          trust_arg == f'projects.{want_path}.trust_level="trusted"', trust_arg)
    check("codex -C and the seat cwd are the same path the key names", tui[tui.index("-C") + 1] == want_path)
    key_path = trust_arg[len("projects."):trust_arg.index(".trust_level=")]
    if shutil.which("codex") and shutil.which("sandbox-exec"):
        ch = os.path.join(T, "codex-home-empty")
        os.makedirs(ch, exist_ok=True)
        # Same key path, probed through a table Codex will list: mcp_servers.<key path>.command.
        names = codex_mcp_names(f'mcp_servers.{key_path}.command="echo"', ch)
        check("probe: Codex parses the generated key path to exactly the cwd", names == [want_path], names)
        names_old = codex_mcp_names(f'mcp_servers."{want_path}".command="echo"', ch)
        check("probe: the OLD quoted form keeps the quotes in the key (negative control)", names_old == [f'"{want_path}"'], names_old)
        check("probe touched only the scratch CODEX_HOME", not os.path.exists(os.path.join(ch, "config.toml")))
    else:
        check("codex + sandbox-exec present for the key probe", False)

    # a demo root with a '.' cannot be named by the -c key: the codex seat is refused, the rest still print
    dotted = os.path.join(T, "demo.v2")
    os.makedirs(dotted, exist_ok=True)
    r = sh("seats.sh", "print", "claude", "codex", env=dict(ENV, DEMO_ROOT=dotted, STANDIN=""))
    check("dotted DEMO_ROOT: print refuses the codex seat (rc 1) and says why",
          r.returncode == 1 and "pick-codex: refusing" in r.stderr and "split on '.'" in r.stderr, r.stderr)
    check("dotted DEMO_ROOT: the claude seat still prints, codex does not",
          "# jhonny-claude " in r.stdout and "# pick-codex " not in r.stdout)
    r = sh("seats.sh", "start", "codex", env=dict(ENV, DEMO_ROOT=dotted, DRY_RUN="1"))
    check("dotted DEMO_ROOT: start codex fails and launches nothing", r.returncode == 1 and not listening(7802), r.stderr)

    # CLAUDE_SEAT_CONFIG may never point at the operator's own Claude config
    for bad in (os.path.join(HOME, ".claude"), os.path.join(HOME, ".claude", "x"), HOME):
        r = sh("seats.sh", "print", "claude", env=dict(ENV, CLAUDE_SEAT_CONFIG=bad, STANDIN=""))
        check(f"CLAUDE_SEAT_CONFIG={bad.replace(HOME, '~')} is refused", r.returncode == 1 and "refused" in r.stderr, r.stderr)

    # --- 2. start the default set with stand-ins ---
    r = sh("seats.sh", "start")
    print(r.stdout.strip())
    check("start (default set) exits 0", r.returncode == 0, r.stderr[-400:])
    check("start prints port and pid per seat", all(s in r.stdout for s in ("jhonny-claude", "pick-codex", "pick-shell",
                                                                             "browser-jhonny", "browser-pickjonathan")) and "pid" in r.stdout)
    check("sim feed NOT started by default", not listening(7804))
    run = {f[:-5]: json.load(open(os.path.join(T, "run", f))) for f in os.listdir(os.path.join(T, "run")) if f.endswith(".json")}
    for seat, info in run.items():
        pgid = subprocess.run(["ps", "-o", "pgid=", "-p", str(info["pid"])], capture_output=True, text=True).stdout.strip()
        check(f"{seat}: detached into its own process group", pgid == str(info["pid"]), pgid)

    # stand-in env/cwd checks (the real claude/codex would get exactly this env)
    _, st = call(7801, "GET", "/status")
    e = child_env(st["child_pid"])
    check("jhonny seat env: XDG_RUNTIME_DIR/STATE_HOME=/tmp/lfj, NOTIFY=0",
          "XDG_RUNTIME_DIR=/tmp/lfj " in e + " " and "XDG_STATE_HOME=/tmp/lfj/state" in e and "LANDFALL_NOTIFY=0" in e)
    check("jhonny seat env: XDG_CONFIG_HOME unset (default ~/.config/landfall)", "XDG_CONFIG_HOME=" not in e)
    # Only the quiet-mode knobs seats.sh sets on purpose; anything else CLAUDE_CODE_* leaked from the director's session.
    stray = set(re.findall(r"\bCLAUDE_CODE_[A-Z_]+(?==)", e)) - SEAT_CLAUDE_KNOBS
    check("jhonny seat env: no CLAUDECODE, no inherited CLAUDE_CODE_* (only the seat's own quiet-mode knobs)", "CLAUDECODE=" not in e and not stray, sorted(stray))
    check("jhonny seat cwd is ~/demo/jhonny", cwd_of(st["child_pid"]) == os.path.join(HOME, "demo", "jhonny"), cwd_of(st["child_pid"]))
    _, st = call(7802, "GET", "/status")
    e = child_env(st["child_pid"])
    check("pick codex seat env: XDG_CONFIG_HOME=$LANDFALL_DEMO_HOME/home2/.config", "XDG_CONFIG_HOME=" + os.path.join(DEMO_HOME, "home2", ".config") in e)
    check("pick codex seat env: /tmp/lfp runtime+state, HARNESS=codex, NOTIFY=0",
          "XDG_RUNTIME_DIR=/tmp/lfp" in e and "XDG_STATE_HOME=/tmp/lfp/state" in e and "LANDFALL_HARNESS=codex" in e and "LANDFALL_NOTIFY=0" in e)
    check("pick codex seat cwd is ~/demo/pickjonathan", cwd_of(st["child_pid"]) == os.path.join(HOME, "demo", "pickjonathan"))
    shim_dir = os.path.join(DEMO_HOME, "seats", "pick-bin")
    check("pick codex seat env: the landfall shim dir is first on PATH", f" PATH={shim_dir}:" in " " + e, e[:200])

    # The shim pins pickjonathan's dirs even when the caller (a Codex hook with a filtered env) passes
    # none, or the wrong ones. A fake landfall later on PATH stands in for the real one.
    fakebin = os.path.join(T, "fakebin")
    os.makedirs(fakebin, exist_ok=True)
    with open(os.path.join(fakebin, "landfall"), "w") as f:
        f.write('#!/bin/sh\necho "ARGS=$*"\nenv | grep -E "^(XDG_|LANDFALL_|PATH=)" | sort\n')
    os.chmod(os.path.join(fakebin, "landfall"), 0o755)
    for label, extra in (("a stripped env", {}), ("the operator's defaults", {"XDG_RUNTIME_DIR": "/wrong", "XDG_CONFIG_HOME": "/wrong"})):
        out = subprocess.run(["landfall", "hooks", "stop"], capture_output=True, text=True,
                             env={"PATH": f"{shim_dir}:{fakebin}:/usr/bin:/bin", "HOME": HOME, **extra}).stdout
        lines = set(out.splitlines())
        check(f"shim under {label}: runs the next landfall with args intact and pick's dirs pinned",
              "ARGS=hooks stop" in lines and f"XDG_CONFIG_HOME={PICK_CFG}" in lines and "XDG_RUNTIME_DIR=/tmp/lfp" in lines
              and "XDG_STATE_HOME=/tmp/lfp/state" in lines and "LANDFALL_NOTIFY=0" in lines, out)
        check(f"shim under {label}: drops itself from PATH (no loop)", not any(l.startswith("PATH=") and "pick-bin" in l for l in lines))

    # stand-in TUI is drivable through its seat port; its trust menu reads as a dialog, not a prompt
    _, st = call(7801, "GET", "/status")
    check("claude seat: a menu is reported as dialog, not as the input prompt", st["dialog"] and not st["prompt_visible"], st)
    check("claude seat: the stand-in shows the 2.1.283 trust wording and DIALOG_RX names it",
          (st["dialog"] or "").lower() == "quick safety check", st["dialog"])
    code, r = call(7801, "POST", "/wait_idle", {"seconds": 1, "timeout": 15})
    check("claude seat: wait_idle at the trust dialog returns 409 'dialog'", code == 409 and r["result"] == "dialog", (code, r.get("result")))
    call(7801, "POST", "/keys", {"keys": "1"})
    code, r = call(7801, "POST", "/wait_idle", {"seconds": 1, "timeout": 15})
    check("claude seat (stand-in): prompt regex matches a ❯ prompt row", code == 200 and r["result"] == "idle", r.get("result"))
    check("claude seat: no dialog once the menu is answered", r.get("dialog") is None, r.get("dialog"))

    # --- 3. the real shell seat ---
    code, r = call(7803, "POST", "/wait_idle", {"seconds": 0.5, "timeout": 10})
    check("shell seat shows 'pickjonathan % ' and goes idle", code == 200 and r["screen"][0].startswith("pickjonathan %"), r["screen"][:2])
    call(7803, "POST", "/type", {"text": 'echo "hello from pickjonathan"', "pace": "fast"})
    code, r = call(7803, "POST", "/wait_for", {"regex": r"^hello from pickjonathan$", "timeout": 10})
    check("shell seat runs a harmless echo", code == 200, r)
    call(7803, "POST", "/type", {"text": 'echo "profile=${AWS_PROFILE-unset} endpoint=${AWS_ENDPOINT_URL-unset} cfg=$AWS_CONFIG_FILE claude=${CLAUDECODE-unset}"', "pace": "instant"})
    code, r = call(7803, "POST", "/wait_for", {"regex": r"^profile=unset endpoint=unset cfg=/tmp/lfd/shell-b/config claude=unset$", "timeout": 10})
    check("shell seat env: AWS_PROFILE/AWS_ENDPOINT_URL unset, config file set, no CLAUDECODE", code == 200, "\n".join(r["screen"][:6]))
    # pickjonathan's own shell must reach pickjonathan's landfall, never Jhonny's or the operator's daemon
    # Compared inside the shell: printed, the config path wraps the 120-column screen, and macOS
    # `ps eww` shows no environment for this zsh.
    code, r = shell_line(7803, f'[[ $XDG_CONFIG_HOME == {PICK_CFG} && $XDG_RUNTIME_DIR == /tmp/lfp && $XDG_STATE_HOME == /tmp/lfp/state'
                               ' && $LANDFALL_NOTIFY == 0 ]] && print -r -- PICK_ENV_OK || print -r -- PICK_ENV_BAD', r"^PICK_ENV_(OK|BAD)$")
    check("shell seat env: pickjonathan's XDG config/runtime/state, notify off (checked by the zsh itself)",
          code == 200 and r.get("match") == "PICK_ENV_OK", r.get("match"))
    if r.get("match") == "PICK_ENV_OK":
        creds_path, sock_path = landfall_paths(PICK_CFG, "/tmp/lfp")
        check("shell seat: a typed `landfall ...` would read pickjonathan's credentials",
              creds_path == os.path.join(PICK_CFG, "landfall", "credentials.json"), creds_path)
        check("shell seat: ... and dial /tmp/lfp, not the operator's daemon socket",
              sock_path == "/tmp/lfp/landfall/daemon.sock" and ".local/state" not in sock_path, sock_path)
    code, r = call(7803, "POST", "/wait_idle", {"seconds": 0.5, "timeout": 10})
    check("shell prompt returns after the command", code == 200 and r["screen"][[i for i, l in enumerate(r["screen"]) if l.strip()][-1]].startswith("pickjonathan %"))
    cfg = open("/tmp/lfd/shell-b/config").read()
    check("shell AWS config: us-east-1, path-style S3", "region = us-east-1" in cfg and "addressing_style = path" in cfg)
    check("shell AWS credentials: test/test", "aws_access_key_id = test" in open("/tmp/lfd/shell-b/credentials").read())
    # restart the shell recording: rehearsal stays out of the take
    code, rr = call(7803, "POST", "/record/restart", {"label": "take"})
    check("shell record/restart ok", code == 200 and rr["previous"]["reason"] == "restart")

    # --- 4. browsers ---
    for port, person in ((7811, "jhonny"), (7812, "pickjonathan")):
        code, st = call(port, "GET", "/status")
        check(f"browser {person} on {port}, profile under PROFILE_ROOT/{person}", code == 200 and st["person"] == person
              and st["profile"] == os.path.join(T, "profiles", person), st)

    r = sh("seats.sh", "status")
    print(r.stdout.strip())
    check("status lists every running seat as alive", r.stdout.count(" alive ") == 5, r.stdout)
    r = sh("seats.sh", "screen", "shell")
    check("seats.sh screen shell prints the screen", "hello from pickjonathan" in r.stdout)
    r = sh("seats.sh", "start", "shell")
    check("starting a running seat again is a no-op", "already running" in r.stdout, r.stdout + r.stderr)

    # --- 5. stop everything ---
    pids = {s: i["pid"] for s, i in run.items()}
    children = {}
    for port, seat in ((7801, "jhonny-claude"), (7802, "pick-codex"), (7803, "pick-shell")):
        children[seat] = call(port, "GET", "/status")[1]["child_pid"]
    r = sh("stop_all.sh")
    print(r.stdout.strip())
    check("stop_all exits 0", r.returncode == 0, r.stderr)
    time.sleep(0.5)

    def alive(pid):
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False

    check("every seat server is gone", not any(alive(p) for p in pids.values()), pids)
    check("every TUI child is gone", not any(alive(p) for p in children.values()), children)
    check("no seat port left listening", not any(listening(p) for p in (7801, 7802, 7803, 7811, 7812)))
    check("run files cleared", not [f for f in os.listdir(os.path.join(T, "run")) if f.endswith(".json")])
    metas = [json.load(open(os.path.join(T, "casts", f))) for f in os.listdir(os.path.join(T, "casts")) if f.endswith(".meta.json")]
    check("every open cast was finalised on stop (reason quit)", sum(1 for m in metas if m["reason"] == "quit") == 3,
          [(os.path.basename(m["cast"]), m["reason"]) for m in metas])

    # --- 6. AUTO_TRUST answers the 2.1.283 dialog by itself; CLAUDE_SEAT_CONFIG seeds trust ---
    ccfg = os.path.join(T, "claude-cfg")
    os.makedirs(ccfg, exist_ok=True)
    with open(os.path.join(ccfg, ".claude.json"), "w") as f:   # as if /login already wrote session state
        json.dump({"oauthAccount": {"keep": "me"}, "projects": {"/elsewhere": {"hasTrustDialogAccepted": False}}}, f)
    env6 = dict(ENV, AUTO_TRUST="1", CLAUDE_SEAT_CONFIG=ccfg)
    r = sh("seats.sh", "start", "claude", env=env6)
    check("AUTO_TRUST + CLAUDE_SEAT_CONFIG: claude seat starts", r.returncode == 0, r.stderr[-300:])
    code, r = call(7801, "POST", "/wait_idle", {"seconds": 1, "timeout": 15, "stop_on_dialog": False})
    check("AUTO_TRUST: the trust dialog is answered with no keys sent, the prompt comes up", code == 200 and r["result"] == "idle",
          (code, r.get("result"), r.get("screen", [])[:6]))
    slog = [json.loads(l) for l in open(os.path.join(T, "casts", "jhonny-claude.server.jsonl"))]
    check("AUTO_TRUST: the claude-folder-trust expect rule is what answered it",
          any(x["kind"] == "expect" and x.get("name") == "claude-folder-trust" for x in slog))
    _, st = call(7801, "GET", "/status")
    e = child_env(st["child_pid"])
    check("CLAUDE_SEAT_CONFIG: the seat runs with CLAUDE_CONFIG_DIR=<that dir>", f"CLAUDE_CONFIG_DIR={os.path.realpath(ccfg)}" in e)
    seeded = json.load(open(os.path.join(ccfg, ".claude.json")))
    check("CLAUDE_SEAT_CONFIG: trust for ~/demo/jhonny seeded as projects[<path>].hasTrustDialogAccepted",
          seeded["projects"].get(f"{DEMO_REAL}/jhonny", {}).get("hasTrustDialogAccepted") is True, seeded)
    check("CLAUDE_SEAT_CONFIG: existing state merged, not overwritten",
          seeded.get("oauthAccount") == {"keep": "me"} and "/elsewhere" in seeded["projects"])
    check("CLAUDE_SEAT_CONFIG: file mode 600", oct(os.stat(os.path.join(ccfg, ".claude.json")).st_mode & 0o777) == "0o600")
    sh("seats.sh", "stop", "claude")

    # --- 7. the sim seat reaches no landfall identity (SIM_TYPED: a prompt, the feed never runs) ---
    simwt = os.path.join(T, "sim-wt")
    os.makedirs(simwt, exist_ok=True)
    env7 = dict(ENV, SIM_TYPED="1", SIM_WORKTREE=simwt)
    r = sh("seats.sh", "start", "sim", env=env7)
    check("sim seat (typed, feed not run) starts", r.returncode == 0, r.stderr[-300:])
    code, r = shell_line(7804, 'print -r -- "SIM cfg=${XDG_CONFIG_HOME-unset} rt=${XDG_RUNTIME_DIR-unset} st=${XDG_STATE_HOME-unset} d=${LANDFALL_DAEMON-unset}"',
                         r"^SIM cfg=\S+ rt=\S+ st=\S+ d=\S+$")
    m = re.search(r"SIM cfg=(\S+) rt=(\S+) st=(\S+) d=(\S+)", r.get("match") or "")
    check("sim seat env: config+runtime at /tmp/lfd/sim, LANDFALL_DAEMON=0",
          m and m.groups() == ("/tmp/lfd/sim", "/tmp/lfd/sim", "/tmp/lfd/sim/state", "0"), r.get("match"))
    if m:
        creds_path, sock_path = landfall_paths(m.group(1), m.group(2))
        check("sim seat: no credentials where landfall would look", not os.path.exists(creds_path), creds_path)
        check("sim seat: its landfall socket path is neither the operator's nor either seat's",
              sock_path == "/tmp/lfd/sim/landfall/daemon.sock", sock_path)
    sh("seats.sh", "stop", "sim")

    # --- 8. seats.sh check: finds each agent's own daemon, and flags a leak into the default dir ---
    subprocess.run(["rm", "-rf", TC])
    envc = dict(ENV, LFP=f"{TC}/p", LFJ=f"{TC}/j", DEFAULT_RUNTIME=f"{TC}/default")
    pick_key = hashlib.sha256(f"{DEMO_REAL}/pickjonathan".encode()).hexdigest()[:16]
    r = sh("seats.sh", "check", "codex", env=envc)
    check("check codex before any landfall call: rc 1, FAIL for socket and log",
          r.returncode == 1 and r.stdout.count("FAIL") == 2 and pick_key == "5d6f48401f2947cf", r.stdout)
    os.makedirs(f"{TC}/p/landfall/{pick_key}", exist_ok=True)
    srv = socket.socket(socket.AF_UNIX)
    srv.bind(f"{TC}/p/landfall/daemon.sock")
    with open(f"{TC}/p/landfall/daemon.log", "w") as f:
        f.write(f"[landfall] 15:02:52 attached codex-mcp-client:{pick_key}:7249 (agent) to 01a0-room at cursor 28; 1 reader(s) connected\n")
    r = sh("seats.sh", "check", "codex", env=envc)
    check("check codex with pick's own daemon up and the room attached: rc 0, no FAIL/WARN",
          r.returncode == 0 and "FAIL" not in r.stdout and "WARN" not in r.stdout and "attached codex-mcp-client" in r.stdout, r.stdout)
    check("check codex names the Stop-hook step still to do by hand", "Stop hook" in r.stdout)
    os.makedirs(f"{TC}/default/{pick_key}", exist_ok=True)
    r = sh("seats.sh", "check", "codex", env=envc)
    check("check codex flags a trace of this workspace in the DEFAULT runtime dir (WARN, rc 1)",
          r.returncode == 1 and "WARN" in r.stdout and "DEFAULT runtime dir" in r.stdout, r.stdout)
    os.rmdir(f"{TC}/default/{pick_key}")
    with open(f"{TC}/default/daemon.log", "w") as f:
        f.write(f"[landfall] 16:00:00 attached codex-mcp-client:{pick_key}:9 (agent) to r at cursor 0; 2 reader(s) connected\n")
    r = sh("seats.sh", "check", "codex", env=envc)
    check("check codex flags this workspace attached to the operator's daemon (WARN, rc 1)",
          r.returncode == 1 and "operator's" in r.stdout, r.stdout)
    r = sh("seats.sh", "check", "claude", env=envc)
    check("check claude looks at Jhonny's runtime only", r.returncode == 1 and f"{TC}/j/landfall" in r.stdout
          and f"{TC}/p/landfall" not in r.stdout, r.stdout)
    srv.close()
    subprocess.run(["rm", "-rf", TC])

    # --- 9. seats.sh creds: expiry per identity, never a token ---
    now_ms = time.time() * 1000
    for who, exp in (("jcfg", now_ms + 10 * 60000), ("pcfg", now_ms - 5 * 60000)):
        os.makedirs(os.path.join(T, who, "landfall"), exist_ok=True)
        with open(os.path.join(T, who, "landfall", "credentials.json"), "w") as f:
            json.dump({"access_token": "SECRET-ACCESS", "refresh_token": "SECRET-REFRESH", "expires_at": int(exp), "org_slug": "demo-org"}, f)
    r = sh("seats.sh", "creds", env=dict(ENV, JHONNY_XDG_CONFIG=os.path.join(T, "jcfg"), PICK_XDG_CONFIG=os.path.join(T, "pcfg")))
    out = r.stdout
    check("creds: Jhonny shows minutes left, pickjonathan shows EXPIRED, both with a refresh token",
          r.returncode == 0 and re.search(r"Jhonny.*\b(9|10) min left.*refresh token present", out)
          and re.search(r"pickjonathan.*EXPIRED 5 min ago.*refresh token present", out), out)
    check("creds: prints no token", "SECRET" not in out + r.stderr)
    check("creds: tells the operator to refresh before a take", "Before a take" in out)

    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    try:
        main()
    finally:
        subprocess.run([os.path.join(REC, "stop_all.sh")], env=ENV, capture_output=True)
