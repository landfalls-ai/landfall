#!/usr/bin/env python3
"""build_video.py: one short video from an edit decision list (EDL) -> a finished MP4.

    python3 build_video.py <edl.json> [--out <dir>] [--preset medium] [--draft]

The EDL (written per video, see demos/video-playbook/kit/EDL.md) lists segments in order. Each
footage segment names a stream and a span; the builder cuts that span into a short clip first, so
streams recorded hours apart never share one padded clock, then composes everything with
compose.py: crops, speed, holds, overlays (tags, callouts, outline boxes, masks, notes), slides,
narration synthesized with Kokoro and laid at each line's time, and any extra audio (the dialogue).

Narration always fits: a segment is held on its last frame for as long as its lines need.
Only one build composes at a time per machine and TTS is serialized, both through lock dirs, so
several agents can call this in parallel.
"""
import datetime, hashlib, json, math, os, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
H = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
B, C = f"{H}/out/browser", f"{H}/out/casts"
FPS = 30

# Stream registry. UTC streams take "HH:MM:SS(.f)" on their day; LOCAL streams take seconds.
STREAMS = {
    "bj": {"video": f"{B}/jhonny-2026-09-29T09-43-24-920Z.mp4", "start": 1790675004946, "day": "2026-09-29"},
    "bp": {"video": f"{B}/pickjonathan-2026-09-29T09-43-24-971Z.mp4", "start": 1790675004998, "day": "2026-09-29"},
    "claude": {"cast": f"{C}/jhonny-claude-20260929-124225-00.cast", "day": "2026-09-29"},
    "codex": {"cast": f"{C}/pick-codex-20260929-124225-00.cast", "day": "2026-09-29"},
    "shell": {"cast": f"{C}/pick-shell-20260929-124226-00.cast", "day": "2026-09-29"},
    "bj3": {"video": f"{B}/jhonny-2026-09-29T22-02-22-607Z.mp4", "start": 1790719342634, "day": "2026-09-29"},
    "bp3": {"video": f"{B}/pickjonathan-2026-09-29T22-02-22-659Z.mp4", "start": 1790719342686, "day": "2026-09-29"},
    "claude3": {"cast": f"{C}/jhonny-claude-20260930-010046-00.cast", "day": "2026-09-29"},
    "bj4": {"video": f"{B}/jhonny-2026-09-29T22-27-36-598Z.mp4", "start": 1790720856629, "day": "2026-09-29"},
    "bp4": {"video": f"{B}/pickjonathan-2026-09-29T22-27-36-653Z.mp4", "start": 1790720856674, "day": "2026-09-29"},
    "claude4": {"cast": f"{C}/jhonny-claude-20260930-012710-00.cast", "day": "2026-09-29"},
    "mem": {"video": f"{B}/jhonny-2026-09-29T11-01-45-737Z.mp4", "local": True},
    "voice": {"video": f"{H}/cuts/cut4/src/voice-j.mp4", "local": True},
}
RENDER_ARGS = ["--dsf", "2", "--font-size", "15"]


def run(argv, **kw):
    return subprocess.run(argv, check=True, **kw)


class Lock:
    def __init__(self, name, slots=1):
        self.paths = [f"{H}/run/lock-{name}-{i}" for i in range(slots)]
        self.held = None

    def __enter__(self):
        os.makedirs(f"{H}/run", exist_ok=True)
        while True:
            for p in self.paths:
                try:
                    os.mkdir(p)
                    self.held = p
                    open(f"{p}/pid", "w").write(str(os.getpid()))
                    return self
                except FileExistsError:
                    try:  # a lock whose owner died is free
                        pid = int(open(f"{p}/pid").read())
                        os.kill(pid, 0)
                    except (OSError, ValueError, FileNotFoundError):
                        shutil.rmtree(p, ignore_errors=True)
            time.sleep(2)

    def __exit__(self, *a):
        shutil.rmtree(self.held, ignore_errors=True)


def cast_video(cast):
    """The wall-clock render of a cast (rendered once, cached next to it)."""
    out = cast + ".wallclock.mp4"
    side = out + ".render.json"
    if not (os.path.exists(out) and os.path.exists(side)):
        with Lock("render"):
            if not os.path.exists(side):
                run(["node", f"{HERE}/render_xterm.mjs", cast, out, "--wallclock", *RENDER_ARGS], stdout=subprocess.DEVNULL)
    return out, json.load(open(side))["start_epoch_ms"]


def source(stream):
    s = STREAMS[stream]
    if "cast" in s:
        v, start = cast_video(s["cast"])
        return v, start, s
    return s["video"], s.get("start"), s


def to_sec(stream, t):
    """A span point -> seconds into the stream's own file."""
    video, start, s = source(stream)
    if s.get("local"):
        return float(t)
    hh, mm, ss = str(t).split(":")
    day = datetime.datetime.strptime(s["day"], "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)
    epoch = day.timestamp() * 1000 + (int(hh) * 3600 + int(mm) * 60 + float(ss)) * 1000
    return (epoch - start) / 1000


def probe_dur(path):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                                capture_output=True, text=True, check=True).stdout)


def tts(text, voice, work):
    key = hashlib.sha1(f"{voice}|{os.environ.get('VO_SPEED', '1.0')}|{text}".encode()).hexdigest()[:12]
    cache = f"{H}/vo/cache"
    os.makedirs(cache, exist_ok=True)
    wav = f"{cache}/{key}.wav"
    if not os.path.exists(wav):
        with Lock("tts"):
            if not os.path.exists(wav):
                env = {**os.environ, "VIRTUAL_ENV": f"{H}/tts", "PATH": f"{H}/tts/bin:" + os.environ["PATH"]}
                run([f"{H}/tts/bin/python", f"{HERE}/voice/say_kokoro.py", voice, wav, text], env=env,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return wav, probe_dur(wav)


def main():
    edl_path = sys.argv[1]
    args = sys.argv[2:]
    edl = json.load(open(edl_path))
    base = os.path.dirname(os.path.abspath(edl_path))
    out_dir = args[args.index("--out") + 1] if "--out" in args else base
    preset = args[args.index("--preset") + 1] if "--preset" in args else "medium"
    draft = "--draft" in args
    work = f"{base}/work"
    os.makedirs(f"{work}/clips", exist_ok=True)
    os.makedirs(f"{work}/img", exist_ok=True)
    voice = edl.get("voice", "af_heart")
    T0 = 1790000000000  # every clip is its own stream at T0; timeline seconds = clip seconds

    caps, streams, segments, vo_clips, report = [], {}, [], [], []
    clock = 0.0
    for i, seg in enumerate(edl["segments"]):
        lines = []
        for v in seg.get("vo", []):
            wav, d = tts(v["text"], voice, work)
            lines.append((float(v.get("at", 0.3)), wav, d, v["text"]))
        need = max([a + d + 0.25 for a, _, d, _ in lines] or [0])
        if seg["kind"] == "footage":
            video, _, _ = source(seg["stream"])
            a, b = to_sec(seg["stream"], seg["from"]), to_sec(seg["stream"], seg["to"])
            if b <= a:
                b = a + 1 / FPS
            clip = f"{work}/clips/s{i:02d}.mp4"
            if not os.path.exists(clip) or os.path.getmtime(clip) < os.path.getmtime(edl_path):
                run(["ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-i", video, "-t", f"{b - a:.3f}", "-an",
                     "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", clip])
            speed = float(seg.get("speed", 1.0))
            src_len = min(b - a, probe_dur(clip))
            dur = src_len / speed + float(seg.get("hold", 0))
            hold = float(seg.get("hold", 0)) + max(0.0, need - dur)
            if seg.get("dur"):  # a fixed length: hold (never cut) to reach it
                hold = max(hold, float(seg["dur"]) - src_len / speed)
            dur = src_len / speed + hold
            sid = f"s{i:02d}"
            streams[sid] = {"video": clip, "start_epoch_ms": T0}
            out = {"from": 0.0, "to": round(src_len, 3), "speed": speed, "layout": f"zoom:{sid}" if seg.get("crop") else f"full:{sid}",
                   "overlays": []}
            if seg.get("crop"):
                out["crop"] = [int(x) for x in seg["crop"]]
            if hold > 0:
                out["hold"] = round(hold, 3)
        else:  # slide or card: an HTML document rendered to PNG
            png = f"{work}/img/slide{i:02d}.png"
            html = os.path.join(base, seg["html"])
            caps.append({"id": f"slide{i:02d}", "kind": "html", "file": html})
            dur = max(float(seg.get("dur", 3)), need)
            out = {"still": png, "dur": round(math.ceil(dur * FPS) / FPS, 3), "overlays": []}
        dur = math.ceil(dur * FPS) / FPS
        speed_tag = seg.get("kind") == "footage" and float(seg.get("speed", 1)) >= 1.5 and not seg.get("noSpeedTag")
        ovs = list(seg.get("overlays", []))
        if speed_tag:
            ovs.append({"type": "speed", "text": f"{float(seg['speed']):g}x"})
        for k, ov in enumerate(ovs):
            oid = f"ov{i:02d}{k:02d}"
            spec = {"id": oid, "kind": ov["type"], "text": ov.get("text", "")}
            for key in ("x", "y", "w", "h", "ax", "dir", "color", "items", "size", "align", "width"):
                if key in ov:
                    spec[key] = ov[key]
            caps.append(spec)
            entry = {"path": f"{work}/img/{oid}.png"}
            if "from" in ov or "to" in ov:
                entry["from"], entry["to"] = float(ov.get("from", 0)), float(ov.get("to", dur))
            out["overlays"].append(entry)
        segments.append(out)
        for at, wav, d, text in lines:
            vo_clips.append({"at": round(clock + at, 3), "path": wav, "text": text})
        for au in edl.get("audio", []):
            if au.get("segment") == i:
                vo_clips.append({"at": round(clock + float(au.get("at", 0)), 3), "path": au["path"], "gain": au.get("gain", 1.0)})
        report.append(f"{i:02d} {seg['kind']:8s} {seg.get('stream', seg.get('html', '')):22s} {dur:6.2f}s  vo {sum(d for _, _, d, _ in lines):5.2f}s")
        clock += dur

    json.dump(caps, open(f"{work}/caps.json", "w"), indent=1)
    run(["node", f"{HERE}/captions.mjs", f"{work}/caps.json", f"{work}/img"], stdout=subprocess.DEVNULL)
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, f"{edl['id']}.mp4")
    plan = {"out": out_file, "canvas": [1920, 1080], "fps": FPS, "preset": "veryfast" if draft else preset,
            "crf": 22 if draft else 17, "t0_epoch_ms": T0, "streams": streams, "segments": segments,
            "voice": [{"at": v["at"], "path": v["path"], **({"gain": v["gain"]} if "gain" in v else {})} for v in vo_clips],
            "poster": {"at": min(clock / 2, 8), "path": os.path.join(out_dir, f"{edl['id']}.poster.png")}}
    json.dump(plan, open(f"{work}/plan.json", "w"), indent=1)
    with Lock("compose", slots=2):
        run([sys.executable, f"{HERE}/compose.py", f"{work}/plan.json"], stdout=subprocess.DEVNULL)
    transcript = " ".join(v["text"] for v in vo_clips if "text" in v)
    open(os.path.join(out_dir, f"{edl['id']}.transcript.txt"), "w").write(transcript + "\n")
    print("\n".join(report))
    print(json.dumps({"out": out_file, "duration_s": round(clock, 2), "words": len(transcript.split())}))


if __name__ == "__main__":
    main()
