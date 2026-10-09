# make_plan4.py: the short core-concepts cut. The pitch's story on illustrated slides, then the
# product's core features on the recorded take, each fitted to its narration line (see cut3's
# make_plan3.py for fit()). Differences from cut3: no caption strip or badge at the bottom of the
# frame (a chapter tag top-left for the first seconds of a scene, a speed tag top-right), tighter
# crops so every screen is bigger, still slides, and one scene carrying the recorded voice dialogue.
import datetime, hashlib, json, math, os, subprocess, sys

H = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
TOOLS = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
C, B, OUT = f"{H}/out/casts", f"{H}/out/browser", f"{H}/cuts/cut4"
I = f"{OUT}/img"
VOICE = os.environ.get("VOICE", "af_heart")
PAD_BEFORE, PAD_AFTER, SLIDE_TAIL = 0.5, 0.9, 1.3
MAX_SILENT_TAIL = 3.0
TAG_SECS = 4.5


def meta(cast):
    return json.load(open(cast + ".meta.json"))["start_epoch_ms"]


streams = {
    "bj": {"video": f"{B}/jhonny-2026-09-29T09-43-24-920Z.mp4"},
    "bp": {"video": f"{B}/pickjonathan-2026-09-29T09-43-24-971Z.mp4"},
    "claude": {"cast": f"{C}/jhonny-claude-20260929-124225-00.cast", "render_args": ["--dsf", "2", "--font-size", "15"]},
    "codex": {"cast": f"{C}/pick-codex-20260929-124225-00.cast", "render_args": ["--dsf", "2", "--font-size", "15"]},
    # Short clips cut out of later recordings, placed at T0 so their own seconds are timeline seconds.
    "mem": {"video": f"{B}/jhonny-2026-09-29T11-01-45-737Z.mp4"},
    "voice": {"video": f"{OUT}/src/voice-j.mp4"},
}
starts = {"bj": 1790675004946, "bp": 1790675004998, **{k: meta(streams[k]["cast"]) for k in ("claude", "codex")}}
T0 = min(starts.values())
for k in ("bj", "bp"):
    streams[k]["start_epoch_ms"] = starts[k]
for k in ("mem", "voice"):
    streams[k]["start_epoch_ms"] = T0
LOCAL = {"mem", "voice"}


def at(stream, t):
    if stream in LOCAL:
        return float(t)
    h, m, s = t.split(":")
    base = datetime.datetime(2026, 9, 29, int(h), int(m), tzinfo=datetime.timezone.utc).timestamp()
    return (base * 1000 + float(s) * 1000 - T0) / 1000


CROP = {  # browser frames 2880x1870, terminal renders 2232x1352; all 16:9
    "dialog": [720, 531, 1440, 810], "canvas": [330, 150, 1540, 866], "chat": [1860, 90, 1020, 574],
    "context": [340, 180, 1540, 866], "memcard": [1860, 1000, 1020, 574], "resolvepop": [1640, 0, 1240, 698],
    "main": [340, 90, 1550, 872], "status": [0, 621, 1300, 731], "term": [0, 97, 2232, 1255],
    "mem": [340, 60, 2540, 1428], "voice": [1890, 0, 990, 557],
}
PANE_CROP = {"bj": [330, 0, 2550, 1434], "bp": [330, 0, 2550, 1434], "claude": CROP["term"], "codex": CROP["term"]}

# Scenes: (id, tag or None, narration, [segment], overlays)
#   segment: ("still", image id) | (stream, from, to, max speed, crop or None) | ("quad", from, to, max speed)
SCENES = [
    ("p1", None,
     "When production breaks, the response shatters. The conversation splits across Slack threads, a Zoom bridge and direct messages, and findings travel as pastes and screenshots.",
     [("still", "p1-shatter")], []),
    ("p2", None,
     "And now every responder also brings their own agent: Claude Code, Codex, Cursor. Each one investigates in a private session nobody else can see, and what it finds is still passed around by DM. One six person bridge can carry thirty to sixty private agent sessions.",
     [("still", "p2-agents")], []),
    ("p3", None,
     "So two people chase the same hypothesis without knowing it. And afterwards, the postmortem is archaeology, dug out of scrollback and private transcripts that closed with the laptops. None of it reaches the next incident.",
     [("still", "p3-archaeology")], []),
    ("p4", None,
     "Landfall is one live war room per incident. Every message, and every agent's finding, lands in one shared context. That context is the incident's timeline. The timeline becomes the postmortem, and the postmortem becomes the organization's second brain, where the next investigation starts.",
     [("still", "p4-room")], []),
    ("phone", None,
     "The room also plugs into a manager's own AI app. A manager asks Claude on their phone for status, and nobody's investigation is interrupted.",
     [("still", "phone")], []),
    ("demo", None,
     "Here it is on a real room: two engineers, each with their own agent, working a simulated checkout outage.",
     [("still", "demo")], []),
    ("trigger", "Any trigger opens the room",
     "An incident can open from an alert in CloudWatch, Datadog or PagerDuty, or from a person. Here, Jhonny declares it by hand. Either way, the same room opens.",
     [("bj", "09:43:27", "09:43:44", 1.6, "dialog")], []),
    ("agents", "Two people, two agents, one room",
     "Jhonny connects Claude Code to the room with a link. pickjonathan joins from his own browser and connects Codex. Two people, two different agents, one room, and nobody changes tools.",
     [("quad", "09:47:24", "09:48:12", 4.0)], ["quadlabels"]),
    ("edge", "The edge connector keeps every agent in sync",
     "Each agent joins through Landfall's open source edge connector, which keeps it in sync with the room. The status line shows what's new, and the news reaches the agent with the person's next message, so nobody is interrupted.",
     [("claude", "09:58:07", "09:58:14", 1.0, "status"), ("codex", "09:58:46", "09:59:08", 2.0, "term")], []),
    ("timeline", "One shared context, one timeline",
     "Everything lands on one timeline: who declared it, who joined, every question to Beacon and every answer. It's the shared context every agent reads from.",
     [("bj", "09:48:18", "09:48:41", 1.6, "chat")], []),
    ("votes", "Findings are voted in",
     "But nothing enters the shared context just because someone said it. Findings are voted in. Agents vote too, and humans carry more weight. Jhonny challenges one finding, pickjonathan backs another with his reason, and only admitted findings reach every agent. A human override always wins.",
     [("bj", "09:56:31", "09:56:47", 1.3, "context"), ("bp", "09:57:50", "09:58:07", 1.3, "context")], []),
    ("voice", "Talk in the room",
     "People can just talk, too. Everyone in the room is in its voice conversation, and whoever is speaking lights up.",
     "VOICE", ["callout", "voicenote"]),
    ("canvas", "A live canvas, built during the incident",
     "The canvas is built live. Beacon, Landfall's own agent, reads connected integrations like CloudWatch and builds widgets when someone asks, next to cards from anyone's agent. The wall refreshes every fifteen seconds, so when the fix lands, the recovery shows up live.",
     [("bj", "09:45:20", "09:46:00", 2.0, "canvas"), ("bj", "10:07:36", "10:10:50", 20.0, "canvas"), ("bj", "10:11:30", "10:11:34", 1.0, "canvas")], []),
    ("postmortem", "The postmortem writes itself",
     "When the incident is resolved, the postmortem is already written from the timeline: what was admitted, who found it and who vouched for it, the fix, and who applied it.",
     [("bj", "10:14:52", "10:15:10", 1.6, "resolvepop"), ("bj", "10:15:24", "10:15:44", 3.0, "main")], []),
    ("memory", "The organization's second brain",
     "Then the room proposes what the organization should remember, and people keep what's true. It lands in Grandbo, the organization's memory.",
     [("bj", "10:16:38", "10:16:52", 1.3, "memcard"), ("mem", "1.3", "15.3", 1.6, "mem")], []),
    ("next", None,
     "In the next incident, Beacon checks that memory before it raises a hypothesis, and cites what matched: the past incident, its context, and the fix that worked.",
     [("still", "p5-next")], []),
    ("end", None,
     "Landfall. One room for every responder, and every agent.",
     [("still", "end")], []),
]

# The voice scene: a frozen frame (nobody lit) under the narration, then the recorded loop at 1x
# with the dialogue both browsers were hearing. voice-j.mp4 starts 1.405 s before the loop does.
VOICE_FREEZE, VOICE_FROM, VOICE_TO, DIALOG = 1.5, 2.605, 23.005, f"{OUT}/src/dialog-1-2.wav"


def tts(text):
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


def src_len(seg):
    stream, f, t = (seg[0], seg[1], seg[2])
    s = "bj" if stream == "quad" else stream
    return at(s, t) - at(s, f)


def fit(segs, narration):
    src = [src_len(s) for s in segs]
    speeds = [s[3] for s in segs]
    want = narration + PAD_BEFORE + PAD_AFTER
    cur = sum(s / v for s, v in zip(src, speeds))
    if cur > want + MAX_SILENT_TAIL:
        k = cur / (want + MAX_SILENT_TAIL)
        speeds = [v * k for v in speeds]
    elif cur < want:
        k = cur / want
        speeds = [max(1.0, v * k) for v in speeds]
    cur = sum(s / v for s, v in zip(src, speeds))
    hold = max(0.0, want - cur)
    frames = [math.ceil(s / v * 30 - 1e-6) for s, v in zip(src, speeds)]
    frames[-1] = math.ceil((src[-1] / speeds[-1] + hold) * 30 - 1e-6)
    return speeds, hold, sum(frames) / 30


def frames(sec):
    return math.ceil(sec * 30 - 1e-6) / 30


caps, segments, voice, clock, report = [], [], [], 0.0, []
speed_imgs = set()
for sid, tag, text, segs, overlays in SCENES:
    wav, ndur = tts(text)
    tag_img = None
    if tag:
        kind = "tagc" if segs != "VOICE" and segs[0][0] == "quad" else "tag"
        caps.append({"id": f"t_{sid}", "kind": kind, "text": tag})
        tag_img = f"{I}/t_{sid}.png"
    ovs = [f"{I}/{o}.png" for o in overlays]
    if segs == "VOICE":
        freeze = frames(ndur + PAD_BEFORE + 0.6)
        dlen = VOICE_TO - VOICE_FROM
        segments.append({"from": VOICE_FREEZE, "to": VOICE_FREEZE + 1 / 30, "speed": 1, "hold": round(freeze - 1 / 30, 3),
                         "layout": "zoom:voice", "crop": CROP["voice"], "overlays": [ovs[1]],
                         "caption": tag_img, "caption_secs": TAG_SECS})
        segments.append({"from": VOICE_FROM, "to": VOICE_TO, "speed": 1, "layout": "zoom:voice", "crop": CROP["voice"],
                         "overlays": ovs})
        voice.append({"at": round(clock + PAD_BEFORE, 3), "path": wav})
        voice.append({"at": round(clock + freeze, 3), "path": DIALOG, "gain": 0.9})
        dur = freeze + frames(dlen)
        report.append(f"{sid:10s} narration {ndur:5.1f}s  dialogue {dlen:.1f}s  scene {dur:5.1f}s")
        clock += dur
        continue
    if segs[0][0] == "still":
        dur = frames(ndur + PAD_BEFORE + SLIDE_TAIL)
        segments.append({"still": f"{I}/{segs[0][1]}.png", "dur": dur})
        voice.append({"at": round(clock + PAD_BEFORE, 3), "path": wav})
        report.append(f"{sid:10s} narration {ndur:5.1f}s  slide {dur:5.1f}s")
        clock += dur
        continue
    speeds, hold, dur = fit(segs, ndur)
    for k, (seg, sp) in enumerate(zip(segs, speeds)):
        stream = seg[0]
        base = "bj" if stream == "quad" else stream
        out = {"from": round(at(base, seg[1]), 3), "to": round(at(base, seg[2]), 3), "speed": round(sp, 3),
               "layout": "quadfull" if stream == "quad" else f"zoom:{stream}", "overlays": list(ovs)}
        if stream != "quad":
            out["crop"] = CROP[seg[4]]
        if k == len(segs) - 1 and hold > 0:
            out["hold"] = round(hold, 3)
        if k == 0 and tag_img:
            out["caption"], out["caption_secs"] = tag_img, TAG_SECS
        if sp >= 1.5:
            label = f"{sp:.1f}".rstrip("0").rstrip(".") + "x"
            out["badge"] = f"{I}/sp_{label.replace('.', '_')}.png"
            speed_imgs.add(label)
        segments.append(out)
    voice.append({"at": round(clock + PAD_BEFORE, 3), "path": wav})
    report.append(f"{sid:10s} narration {ndur:5.1f}s  scene {dur:5.1f}s  speeds {[round(x, 1) for x in speeds]} hold {hold:.1f}")
    clock += dur

phone = json.load(open(f"{TOOLS}/cuts/cut3-narrated/phone.json"))[0]
phone.update({"n": "Plugs into the manager's AI app", "text": "Status, without interrupting anyone.",
              "sub": "A manager asks Claude on their phone. The room answers from its own record, and the investigators keep working.",
              "foot": "Illustration of the Claude connector. It reads the room and never changes the investigation."})
caps += [
    phone,
    {"id": "demo", "kind": "card", "n": "The demo", "text": "One real room, start to finish.",
     "sub": "Two engineers, each with their own agent, on app.landfalls.ai.",
     "foot": "The outage is simulated in a sandbox. Prompts were typed by a tool, and the voices in the voice scene are synthesized."},
    {"id": "end", "kind": "card", "text": "Landfall", "sub": "One room for every responder, and every agent.", "foot": "landfalls.ai"},
    {"id": "quadlabels", "kind": "labels", "items": [
        {"text": "Jhonny · browser", "x": 16, "y": 14}, {"text": "Jhonny · Claude Code", "x": 976, "y": 14},
        {"text": "pickjonathan · browser", "x": 16, "y": 554}, {"text": "pickjonathan · Codex", "x": 976, "y": 554}]},
    {"id": "callout", "kind": "callout", "text": "Whoever is speaking lights up", "x": 1236, "y": 262, "ax": 330, "dir": "up"},
    {"id": "voicenote", "kind": "note", "text": "Demo voices are synthesized"},
    *[{"id": f"sp_{s.replace('.', '_')}", "kind": "speed", "text": s} for s in sorted(speed_imgs)],
]
json.dump(caps, open(f"{OUT}/caps.json", "w"), indent=1)
plan = {"out": f"{OUT}/landfall-core-concepts.mp4", "canvas": [1920, 1080], "fps": 30,
        "preset": sys.argv[1] if len(sys.argv) > 1 else "medium", "crf": 16, "t0_epoch_ms": T0,
        "streams": streams, "quad": ["bj", "claude", "bp", "codex"], "pane_crop": PANE_CROP,
        "segments": segments, "voice": voice, "poster": {"at": 60, "path": f"{OUT}/poster.png"}}
json.dump(plan, open(f"{OUT}/plan.json", "w"), indent=1)
json.dump([{"id": s[0], "tag": s[1], "narration": s[2]} for s in SCENES], open(f"{OUT}/script.json", "w"), indent=1)
print("\n".join(report))
print(f"total {clock:.1f}s ({int(clock // 60)}:{int(clock % 60):02d})")
