# make_plan3.py: the narrated, slower cut. Each scene = one narration line + one or more source
# segments. Narration is synthesized with Kokoro (cached by text), then each scene's footage is fitted
# to its narration: slowed toward 1x (never slower) or frozen on its last frame when the narration is
# longer, and sped up when the footage runs far longer than the narration.
import datetime, hashlib, json, math, os, subprocess, sys

H = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
TOOLS = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
C, B, I, OUT = f"{H}/out/casts", f"{H}/out/browser", f"{H}/cuts/cut3/img", f"{H}/cuts/cut3"
VOICE = os.environ.get("VOICE", "af_heart")
PAD_BEFORE, PAD_AFTER = 0.5, 0.9       # seconds of picture before and after each narration line
MAX_SILENT_TAIL = 3.5                  # longest the footage may run past its narration before it is sped up


def meta(cast):
    return json.load(open(cast + ".meta.json"))["start_epoch_ms"]


streams = {
    "bj": {"video": f"{B}/jhonny-2026-09-29T09-43-24-920Z.mp4"},
    "bp": {"video": f"{B}/pickjonathan-2026-09-29T09-43-24-971Z.mp4"},
    "mem": {"video": f"{B}/jhonny-2026-09-29T11-01-45-737Z.mp4"},
    "claude": {"cast": f"{C}/jhonny-claude-20260929-124225-00.cast", "render_args": ["--dsf", "2", "--font-size", "15"]},
    "codex": {"cast": f"{C}/pick-codex-20260929-124225-00.cast", "render_args": ["--dsf", "2", "--font-size", "15"]},
    "shell": {"cast": f"{C}/pick-shell-20260929-124226-00.cast", "render_args": ["--dsf", "2", "--font-size", "15"]},
}
starts = {"bj": 1790675004946, "bp": 1790675004998, "mem": 1790679705767,
          **{k: meta(streams[k]["cast"]) for k in ("claude", "codex", "shell")}}
T0 = min(starts.values())


def at(hms):
    h, m, s = hms.split(":")
    base = datetime.datetime(2026, 9, 29, int(h), int(m), tzinfo=datetime.timezone.utc).timestamp()
    return (base * 1000 + float(s) * 1000 - T0) / 1000


CROP = {  # browser frames are 2880x1870, terminal renders 2232x1352; every crop is 16:9
    "dialog": [720, 531, 1440, 810], "wall": [340, 0, 2540, 1428], "walllow": [340, 380, 2540, 1429],
    "context": [340, 180, 1540, 866], "chatlow": [1890, 1100, 990, 557], "main": [340, 90, 1550, 872],
    "resolvepop": [1640, 0, 1240, 698], "shell": [0, 0, 1920, 1080], "status": [0, 452, 1600, 900],
    "mem": [340, 60, 2540, 1428],
}

# (id, strip title, narration, [(stream, from, to, max_speed, crop or None)], overlays)
SCENES = [
    ("title", None,
     "This is Landfall. When production breaks, every responder brings their own context: their terminal, their coding agent, their dashboards. Landfall brings all of it into one room. In this demo, two engineers work a checkout outage together, each with their own AI agent. The outage itself is simulated in a sandbox.",
     [("bj", "09:43:25", "09:43:26", 1, None)], ["title"]),
    ("declare", "Declare the incident",
     "It starts with a person. Jhonny sees checkout failing behind the CDN. He declares an incident, marks it severity two, and writes down what he sees so far.",
     [("bj", "09:43:27", "09:43:44", 1.5, "dialog")], []),
    ("room", "The war room",
     "Landfall opens a war room. The conversation is on the right, and a live canvas on the left. Jhonny copies a link that connects his own coding agent to this room, as him.",
     [("bj", "09:43:44", "09:44:05", 1.5, None)], []),
    ("claude-join", "His own agent joins",
     "He pastes the link into Claude Code, in his own terminal. Claude joins the room and reads the incident brief. Then it stops. It doesn't go off and investigate on its own. It waits for Jhonny, and the status line now shows the room he's in.",
     [("claude", "09:44:05", "09:44:30", 1.0, None)], []),
    ("runbook", "Shared context",
     "He asks Claude to share the team's runbook with the room, and pins it as context. Every agent that joins from now on starts from the same runbook.",
     [("claude", "09:44:36", "09:44:58", 1.5, None), ("bj", "09:44:55", "09:45:04", 1.0, "chatlow")], []),
    ("beacon-wall", "A live wall, on request",
     "Beacon is Landfall's own investigator, and it only works when someone asks. Jhonny asks for five hundred errors by region, origin latency, and healthy targets, from the team's web edge account. Beacon reads CloudWatch and builds live widgets on the canvas: a world map and a chart over time, refreshing every fifteen seconds. E U West 1 is failing first.",
     [("bj", "09:45:20", "09:46:00", 1.5, "wall")], []),
    ("codex-join", "A second person, a second agent",
     "pickjonathan joins from his own browser, and brings his own agent: Codex, with his own link. Codex reads the same brief. The same scope, the same runbook, and it can see who else is in the room.",
     [("bp", "09:47:24", "09:47:40", 2.0, None), ("codex", "09:47:43", "09:48:12", 1.3, None)], []),
    ("chat", "One conversation",
     "They split the work in the chat. Jhonny takes the edge, and pickjonathan takes the origin. The chat has mentions, threaded replies and reactions, and Beacon only answers when someone addresses it.",
     [("bj", "09:48:18", "09:48:41", 1.3, "chatlow")], []),
    ("parallel", "Each person drives their own agent",
     "Now each person asks their own agent, in their own words, at the same time. Jhonny asks which region failed first. pickjonathan asks how many origin targets are healthy. Both agents query the same connected sources, through Landfall.",
     [("bj", "09:48:49", "09:49:50", 4.0, None)], ["labels"]),
    ("claude-answer", "Answers stay private until shared",
     "Claude answers in Jhonny's terminal: E U West 1 failed first, at nine twenty three, and every other region six minutes later. Notice that it hasn't posted anything to the room. What gets shared is Jhonny's call.",
     [("claude", "09:49:18", "09:49:40", 1.0, None)], []),
    ("root-cause", "Found in the logs",
     "pickjonathan asks why the targets are failing. Codex reads the checkout logs and finds it. Version two point three point one starts with a database pool size of zero. It can't connect, so it crash-loops.",
     [("codex", "09:49:59", "09:50:30", 2.0, None)], []),
    ("red-herring", "Dead ends, marked for everyone",
     "Jhonny chases a suspicious change: a CDN invalidation in the same minute. Claude shows it's a coincidence. The paths are wrong, and so is the timing. It posts a note, and Jhonny marks it ruled out, so nobody chases it again.",
     [("claude", "09:51:24", "09:52:50", 5.0, None), ("bj", "09:53:03", "09:53:14", 1.0, "chatlow")], []),
    ("gate", "Nothing enters shared context unchecked",
     "Both agents post findings. But in Landfall, a finding doesn't enter the shared context just because an agent said it. It waits for a person to vouch for it. Jhonny challenges the crash loop finding: prove it's the pool. It stays out until someone backs it.",
     [("bj", "09:56:31", "09:56:47", 1.2, "context")], []),
    ("corroborate", "Admitted by people",
     "pickjonathan corroborates Jhonny's finding with his own reason, and it's admitted to the main context: the facts every agent in the room builds on.",
     [("bp", "09:57:50", "09:58:07", 1.3, "context")], []),
    ("news", "News without interruption",
     "And Landfall never interrupts anyone. News from the room shows up in the status line, and reaches each agent with the person's next message.",
     [("claude", "09:58:02", "09:58:10", 1.0, "status"), ("codex", "09:58:46", "09:59:08", 2.0, None)], []),
    ("handoff", "Agents hand off in markdown",
     "To answer the challenge, Codex writes its evidence up as a markdown handoff and shares it with the room. Jhonny's Claude reads that handoff directly, with no copy and paste, checks it against the edge log, and adds what it was missing: the canary gate that let the bad release through.",
     [("codex", "09:59:08", "09:59:33", 3.0, None), ("claude", "10:00:06", "10:01:05", 3.0, None)], []),
    ("canvas", "A canvas that answers back",
     "On the canvas, anyone can drag across a chart to re-read a narrower window. Then Jhonny changes his vote, and the crash loop is admitted too.",
     [("bj", "10:01:08", "10:01:30", 1.5, "wall"), ("bj", "10:01:50", "10:02:05", 1.3, "context")], []),
    ("arrangement", "One wall for the whole team",
     "Cards from any agent can be pinned to the shared canvas. Jhonny arranges the wall and shares his arrangement, and pickjonathan chooses to follow it.",
     [("bj", "10:03:08", "10:03:50", 4.0, None), ("bp", "10:03:48", "10:03:58", 1.0, None)], []),
    ("focus", "Beacon, steered by a person",
     "Jhonny steers Beacon: focus on the new version's hosts, and chart restarts per host. The focus is recorded for every agent in the room. Beacon answers from the data: the pool size is zero, and all four new hosts restart every minute.",
     [("bj", "10:04:20", "10:05:00", 2.0, "walllow")], []),
    ("suggest", "Agents suggest. People apply.",
     "pickjonathan asks Codex how to fix it. Landfall's agents suggest, they never execute. Codex proposes one change, with its blast radius and how to undo it, and records the suggestion in the room.",
     [("codex", "10:05:36", "10:06:00.9", 2.0, None)], []),
    ("apply", "Applied by a person",
     "The fix is applied by a person, outside Landfall. pickjonathan downloads the config in his own shell, sets the pool size to twenty, and uploads it.",
     [("shell", "10:06:51", "10:07:36", 2.5, "shell")], []),
    ("recovery", "Recovery, live on the wall",
     "The wall shows the recovery as it happens. The hosts restart one by one, healthy targets climb back to six, and errors fall below half a percent in every region.",
     [("bj", "10:07:36", "10:11:00", 15.0, "wall")], []),
    ("confirm", "Verified, then recorded",
     "Jhonny asks Claude whether the fix is holding. Claude checks the logs and the metrics against the runbook's bar, and tells the room. pickjonathan confirms, and records the fix as applied outside Landfall, so the record shows who changed what, and when.",
     [("claude", "10:12:43", "10:13:30", 3.0, None), ("bp", "10:13:50", "10:14:10", 1.3, "chatlow")], []),
    ("comms", "People approve what goes out",
     "Stakeholder updates are drafted from the room's own state, and nothing goes out until a person approves it. Jhonny edits the draft and approves it, and the live status page shows only what people approved.",
     [("bj", "10:14:24", "10:14:50", 1.6, "main")], []),
    ("mobile", None,
     "Managers don't have to join the room at all. With Claude on their phone, connected to Landfall, a manager can ask by voice what's happening, what's waiting on a decision, or for a fresh look at the signals, without touching the investigation.",
     [("bj", "10:14:50", "10:14:51", 1.0, None)], ["phone"]),
    ("postmortem", "The postmortem writes itself",
     "When it's over, Jhonny resolves the incident with a note. The postmortem is already written, from the room itself: the findings that were established, who found them and who vouched for them, the fix and who applied it, the widgets, and the full timeline.",
     [("bj", "10:14:52", "10:15:10", 1.5, "resolvepop"), ("bj", "10:15:14", "10:15:56", 3.0, "main")], []),
    ("memory", "Organization memory",
     "Finally, Landfall proposes what the organization should remember. The team keeps what's true and rejects the rest. It lands in the organization's memory, so the next incident, and every agent in it, starts from what this team learned.",
     [("bj", "10:16:38", "10:16:52", 1.3, "chatlow"), ("mem", "11:01:47", "11:02:00", 1.3, "mem")], []),
    ("end", None,
     "Landfall. Every responder's context, and every agent's, in one room.",
     [("bj", "10:16:52", "10:16:53", 1.0, None)], ["end"]),
]


def tts(text):
    """One narration line, cached by (voice, text). Returns (wav path, seconds)."""
    key = hashlib.sha1(f"{VOICE}|{os.environ.get('VO_SPEED', '1.0')}|{text}".encode()).hexdigest()[:12]
    wav = f"{OUT}/vo/{key}.wav"
    if not os.path.exists(wav):
        os.makedirs(f"{OUT}/vo", exist_ok=True)
        env = {**os.environ, "VIRTUAL_ENV": f"{H}/tts", "PATH": f"{H}/tts/bin:" + os.environ["PATH"]}
        subprocess.run([f"{H}/tts/bin/python", f"{TOOLS}/voice/say_kokoro.py", VOICE, wav, text], check=True, env=env,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav],
                               capture_output=True, text=True, check=True).stdout)
    return wav, dur


def layout_for(stream, crop):
    return f"zoom:{stream}" if crop else f"full:{stream}"


def fit(segs, narration):
    """Speeds (and a hold on the last segment) so the scene lasts about narration + pads."""
    src = [at(t) - at(f) for _, f, t, _, _ in segs]
    speeds = [m for *_, m, _ in segs]
    want = narration + PAD_BEFORE + PAD_AFTER
    cur = sum(s / v for s, v in zip(src, speeds))
    if cur > want + MAX_SILENT_TAIL:                       # footage far longer: speed it up
        k = cur / (want + MAX_SILENT_TAIL)
        speeds = [v * k for v in speeds]
    elif cur < want:                                        # footage shorter: slow toward 1x, then hold
        k = cur / want
        speeds = [max(1.0, v * k) for v in speeds]
    cur = sum(s / v for s, v in zip(src, speeds))
    hold = max(0.0, want - cur)
    frames = [math.ceil(s / v * 30 - 1e-6) for s, v in zip(src, speeds)]
    frames[-1] = math.ceil((src[-1] / speeds[-1] + hold) * 30 - 1e-6)
    return speeds, hold, sum(frames) / 30


strips = []
segments, voice, clock, report = [], [], 0.0, []
for n, (sid, title, text, segs, overlays) in enumerate(SCENES):
    wav, ndur = tts(text)
    speeds, hold, dur = fit(segs, ndur)
    cap = None
    if title:
        strips.append({"id": f"s_{sid}", "kind": "strip", "text": title})
        cap = f"{I}/s_{sid}.png"
    for k, ((stream, f, t, _, crop), sp) in enumerate(zip(segs, speeds)):
        seg = {"from": round(at(f), 3), "to": round(at(t), 3), "speed": round(sp, 3),
               "layout": ("quad:claude" if "labels" in overlays else layout_for(stream, crop)),
               "overlays": [f"{I}/{o}.png" for o in overlays]}
        if crop:
            seg["crop"] = CROP[crop]
        if k == len(segs) - 1 and hold > 0:
            seg["hold"] = round(hold, 3)
        if cap:
            seg["caption"] = cap
        if sp >= 1.5:
            seg["badge"] = f"{I}/x{('%g' % round(sp, 1)).replace('.', '_')}.png"
        segments.append(seg)
    voice.append({"at": round(clock + PAD_BEFORE, 3), "path": wav})
    report.append(f"{sid:14s} narration {ndur:5.1f}s  scene {dur:5.1f}s  speeds {[round(x, 1) for x in speeds]} hold {hold:.1f}")
    clock += dur

badges = sorted({s["badge"] for s in segments if "badge" in s})
json.dump(strips + [{"id": os.path.basename(b)[:-4], "kind": "badge", "text": os.path.basename(b)[1:-4].replace('_', '.') + "x speed"} for b in badges],
          open(f"{OUT}/caps.json", "w"))
plan = {"out": f"{OUT}/landfall-demo-narrated.mp4", "canvas": [1920, 1080], "fps": 30,
        "preset": sys.argv[1] if len(sys.argv) > 1 else "medium", "crf": 16, "t0_epoch_ms": T0,
        "streams": streams, "quad": ["bj", "claude", "bp", "codex"], "segments": segments, "voice": voice,
        "poster": {"at": 40, "path": f"{OUT}/poster.png"}}
json.dump(plan, open(f"{OUT}/plan.json", "w"), indent=1)
print("\n".join(report))
print(f"total {clock:.1f}s ({int(clock // 60)}:{int(clock % 60):02d})")
