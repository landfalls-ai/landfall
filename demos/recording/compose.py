#!/usr/bin/env python3
"""compose.py: separately recorded streams -> one 1920x1080 H.264 film, on one wall clock.

Every stream carries the wall-clock epoch (ms) of its t=0 (ptydrive cast header
x_start_epoch_ms / browser_rec meta start_epoch_ms). T0 = the earliest start; each stream is
padded at the front by (start - T0) so all of them share the global timeline. That only holds if
every second of a stream's file is a second of wall time, so:

  - a terminal stream is given as {"cast": "<file>.cast"} and compose renders it itself with
    render_xterm.mjs --wallclock (no idle compression, speed 1, runs to the cast's meta
    duration_s), cached as <file>.cast.wallclock.mp4 until the cast or the render options change.
    Optional per stream: "render_args": ["--title", "Jhonny: Claude Code", ...].
  - a {"video": ...} stream is refused when its <video>.render.json says it was rendered
    "compressed" (render_xterm's default without a .meta.json, or with --idle/--speed).
  - start_epoch_ms may be omitted: it is read from the render sidecar, the cast meta/header, or a
    browser_rec <video>.meta.json.

The plan then cuts
that timeline into segments; each segment picks a layout, a speed (setpts, with a "sped up"
badge when > 1) and a chapter caption (a transparent PNG from captions.mjs; this ffmpeg build has
no drawtext). Segments are concatenated; CRF 20, +faststart; a poster PNG is extracted.

  python3 compose.py plan.json            # runs ffmpeg
  python3 compose.py plan.json --print    # prints the ffmpeg argv instead
"""
import json, os, shlex, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
RENDER = os.path.join(HERE, "render_xterm.mjs")

LAYOUTS = {
    # name -> list of (slot, box x, y, w, h); slot "main" = the focused stream in focus:<id>
    "grid": [("browser", 32, 32, 1216, 684), ("a", 1280, 32, 608, 342), ("b", 1280, 390, 608, 342)],
    "focus": [("main", 32, 32, 1392, 783), ("rest0", 1456, 32, 432, 243), ("rest1", 1456, 291, 432, 243)],
    "full": [("main", 0, 0, 1920, 1080)],
    # 2x2 of four people's screens, a caption strip below. Slot order comes from the plan's
    # "quad" list; "quad:<id>" outlines that pane as the one to watch.
    "quad": [("q0", 96, 20, 848, 477), ("q1", 976, 20, 848, 477), ("q2", 96, 517, 848, 477), ("q3", 976, 517, 848, 477)],
    # The same four screens edge to edge, no caption room; each pane may take the plan's "pane_crop"[id].
    "quadfull": [("q0", 0, 0, 960, 540), ("q1", 960, 0, 960, 540), ("q2", 0, 540, 960, 540), ("q3", 960, 540, 960, 540)],
    # "zoom:<id>" with "crop": [x, y, w, h] in that stream's own pixels, scaled to the whole frame.
    "zoom": [("main", 0, 0, 1920, 1080)],
}
HIGHLIGHT = "0x7ee2b8"


def _read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def cast_start_ms(cast):
    meta = cast + ".meta.json"
    if os.path.exists(meta):
        return _read_json(meta)["start_epoch_ms"]
    with open(cast, encoding="utf-8") as f:
        return json.loads(f.readline())["x_start_epoch_ms"]


def render_cast(sid, s, dry=False):
    """Render one cast stream in wall-clock mode (cached). Returns (video path, start_epoch_ms)."""
    cast = s["cast"]
    extra = list(s.get("render_args", []))
    bad = [a for a in extra if a in ("--idle", "--speed", "--no-wallclock", "--from", "--to")]
    if bad:
        sys.exit(f"compose: stream {sid!r}: render_args {bad} would break wall-clock sync; trim with segments instead")
    out = s.get("video") or cast + ".wallclock.mp4"
    argv = ["node", RENDER, cast, out, "--wallclock", *extra]
    side = out + ".render.json"
    fresh = False
    if os.path.exists(out) and os.path.exists(side):
        r = _read_json(side)
        fresh = (r.get("mode") == "wallclock" and r.get("argv") == argv[2:]
                 and abs(r.get("cast_mtime_ms", 0) - os.stat(cast).st_mtime * 1000) < 1)
    if dry:
        print(("# cached: " if fresh else "# would render: ") + " ".join(shlex.quote(a) for a in argv), file=sys.stderr)
        return out, cast_start_ms(cast)
    if not fresh:
        subprocess.run(argv, check=True, stdout=subprocess.DEVNULL)
    r = _read_json(side)
    if r.get("mode") != "wallclock":
        sys.exit(f"compose: {out} did not render in wall-clock mode")
    return out, r["start_epoch_ms"]


def resolve_streams(streams, dry=False):
    """Every stream -> {"video", "start_epoch_ms"} on wall time, rendering casts as needed."""
    out = {}
    for sid, s in streams.items():
        s = dict(s)
        if "cast" in s:
            video, start = render_cast(sid, s, dry)
            s["video"] = video
            s.setdefault("start_epoch_ms", start)
        side = s["video"] + ".render.json"
        if os.path.exists(side):
            r = _read_json(side)
            if r.get("mode") != "wallclock":
                sys.exit(f"compose: stream {sid!r}: {s['video']} was rendered '{r.get('mode')}' (idle compressed or "
                         f"sped up), so its file time is not wall time. Give the cast instead: {{\"cast\": \"{r.get('cast')}\"}}")
            if s.get("start_epoch_ms") is None:
                s["start_epoch_ms"] = r["start_epoch_ms"]
        if s.get("start_epoch_ms") is None and os.path.exists(s["video"] + ".meta.json"):
            s["start_epoch_ms"] = _read_json(s["video"] + ".meta.json")["start_epoch_ms"]
        if s.get("start_epoch_ms") is None:
            sys.exit(f"compose: stream {sid!r}: no start_epoch_ms given or found next to {s['video']}")
        out[sid] = s
    return out


def build(plan, dry=False):
    W, H = plan.get("canvas", [1920, 1080])
    fps = plan.get("fps", 30)
    bg = plan.get("bg", "0x0b0f14")
    streams = resolve_streams(plan["streams"], dry)
    ids = list(streams)
    t0 = plan.get("t0_epoch_ms") or min(s["start_epoch_ms"] for s in streams.values())
    segs = plan["segments"]
    inputs, graph = [], []

    def add_input(args):
        inputs.extend(args)
        return (len([a for a in inputs if a == "-i"]) - 1)

    # 1) normalise every stream onto the global clock
    total = max(s["to"] for s in segs if "still" not in s) + sum(s.get("hold", 0) + s.get("dur", 0) for s in segs)
    uses = {sid: 0 for sid in ids}
    for seg in segs:
        for sid in ([] if "still" in seg else placements(seg, ids, plan)):
            uses[sid[0]] += 1
    for sid in ids:
        s = streams[sid]
        k = add_input(["-i", s["video"]])
        off = (s["start_epoch_ms"] - t0) / 1000.0
        n = max(1, uses[sid])
        graph.append(f"[{k}:v]scale=out_range=tv,format=yuv420p,fps={fps},setpts=PTS-STARTPTS,"
                     f"tpad=start_duration={off:.3f}:color={bg}:stop_mode=clone:stop_duration={total + 5},"
                     f"split={n}" + "".join(f"[{sid}_{i}]" for i in range(n)))
    # 2) caption/badge images, one looped input each, split per use
    images = {}
    for seg in segs:
        for path in seg_images(seg):
            images.setdefault(path, 0)
            images[path] += 1
    img_label = {}
    for path, n in images.items():
        k = add_input(["-loop", "1", "-framerate", str(fps), "-i", path])
        tag = f"img{k}"
        graph.append(f"[{k}:v]format=rgba,split={n}" + "".join(f"[{tag}_{i}]" for i in range(n)))
        img_label[path] = [f"{tag}_{i}" for i in range(n)]
    # 3) segments
    used = {sid: 0 for sid in ids}
    out_labels = []
    for j, seg in enumerate(segs):
        if "still" in seg:  # a full-frame image (a slide) for "dur" seconds; no stream
            a = b = 0.0
            speed, hold, dur = 1, 0, seg["dur"]
        else:
            a, b, speed = seg["from"], seg["to"], seg.get("speed", 1)
            hold = seg.get("hold", 0)
            dur = (b - a) / speed + hold
        graph.append(f"color=c={bg}:s={W}x{H}:r={fps}:d={dur:.3f}[bg{j}]")
        cur = f"bg{j}"
        crop = seg.get("crop")
        for n, (sid, (x, y, w, h)) in enumerate([] if "still" in seg else placements(seg, ids, plan)):
            src = f"{sid}_{used[sid]}"
            used[sid] += 1
            pc = crop or (plan.get("pane_crop", {}).get(sid) if seg.get("layout", "").startswith("quadfull") else None)
            pre = f"crop={pc[2]}:{pc[3]}:{pc[0]}:{pc[1]}," if pc else ""
            tail = f",tpad=stop_mode=clone:stop_duration={hold:.3f}" if hold else ""
            graph.append(f"[{src}]trim=start={a:.3f}:end={b:.3f},setpts=(PTS-STARTPTS)/{speed},fps={fps}{tail},"
                         f"{pre}scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos[v{j}_{n}]")
            graph.append(f"[{cur}][v{j}_{n}]overlay=x={x}+({w}-overlay_w)/2:y={y}+({h}-overlay_h)/2:eof_action=pass[c{j}_{n}]")
            cur = f"c{j}_{n}"
        box = active_box(seg, plan)
        if box:
            x, y, w, h = box
            graph.append(f"[{cur}]drawbox=x={x - 6}:y={y - 6}:w={w + 12}:h={h + 12}:color={HIGHLIGHT}@0.95:t=5[{cur}h]")
            cur = f"{cur}h"
        for k, ov in enumerate([{"path": seg["still"]}] + seg.get("overlays", []) if "still" in seg else seg.get("overlays", [])):
            ov = ov if isinstance(ov, dict) else {"path": ov}
            lab = img_label[ov["path"]].pop(0)
            win = f":enable='between(t,{ov.get('from', 0):.3f},{ov.get('to', 1e6):.3f})'" if ("from" in ov or "to" in ov) else ""
            graph.append(f"[{lab}]trim=duration={dur:.3f},setpts=PTS-STARTPTS[{lab}t]")
            graph.append(f"[{cur}][{lab}t]overlay=0:0:eof_action=pass{win}[{cur}o{k}]")
            cur = f"{cur}o{k}"
        for key, window in (("badge", None), ("caption", seg.get("caption_secs"))):
            if seg.get(key):
                lab = img_label[seg[key]].pop(0)
                enable = f":enable='lte(t,{window})'" if window else ""
                graph.append(f"[{lab}]trim=duration={dur:.3f},setpts=PTS-STARTPTS[{lab}t]")
                graph.append(f"[{cur}][{lab}t]overlay=0:0:eof_action=pass{enable}[{cur}{key[0]}]")
                cur = f"{cur}{key[0]}"
        graph.append(f"[{cur}]format=yuv420p,setsar=1[seg{j}]")
        out_labels.append(f"[seg{j}]")
    graph.append("".join(out_labels) + f"concat=n={len(segs)}:v=1:a=0[out]")
    argv = ["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";\n".join(graph), "-map", "[out]",
            "-r", str(fps), "-c:v", "libx264", "-preset", plan.get("preset", "slow"), "-crf", str(plan.get("crf", 20)),
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", plan["out"]]
    return argv, t0


def mux_voice(plan):
    """Lay each narration clip at its time in the finished video and mux one AAC track."""
    video, voice = plan["out"], plan["voice"]
    tmp = video + ".novoice.mp4"
    os.replace(video, tmp)
    args = ["ffmpeg", "-v", "error", "-y", "-i", tmp]
    parts = []
    for k, v in enumerate(voice):
        args += ["-i", v["path"]]
        ms = int(round(v["at"] * 1000))
        parts.append(f"[{k + 1}:a]aresample=48000,aformat=channel_layouts=stereo,volume={v.get('gain', 1.0)},adelay={ms}|{ms}[a{k}]")
    mix = ";".join(parts) + ";" + "".join(f"[a{k}]" for k in range(len(voice))) + f"amix=inputs={len(voice)}:normalize=0:dropout_transition=0,volume={plan.get('voice_gain', 1.0)},loudnorm=I=-16:TP=-1.5:LRA=11,apad[aout]"
    args += ["-filter_complex", mix, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", video]
    subprocess.run(args, check=True)
    os.remove(tmp)


def seg_images(seg):
    ovs = [o["path"] if isinstance(o, dict) else o for o in seg.get("overlays", [])]
    return [*([seg["still"]] if "still" in seg else []), *ovs, *[seg[k] for k in ("caption", "badge") if seg.get(k)]]


def active_box(seg, plan):
    """The outlined pane of a "quad:<id>" segment, or None."""
    name, _, focus = seg.get("layout", "grid").partition(":")
    if name != "quad" or not focus:
        return None
    order = plan["quad"]
    if focus not in order:
        sys.exit(f"compose: quad focus {focus!r} is not in the plan's quad list {order}")
    return LAYOUTS["quad"][order.index(focus)][1:]


def placements(seg, ids, plan):
    """[(stream id, box)] for a segment's layout."""
    name, _, focus = seg.get("layout", "grid").partition(":")
    boxes = LAYOUTS[name]
    if name in ("quad", "quadfull"):
        return [(sid, box[1:]) for sid, box in zip(plan["quad"], boxes)]
    if name == "zoom" and not seg.get("crop"):
        sys.exit("compose: a zoom segment needs \"crop\": [x, y, w, h]")
    if name == "grid":
        order = ["browser"] + [i for i in ids if i != "browser"]
        return [(sid, box[1:]) for sid, box in zip(order, boxes)]
    rest = [i for i in ids if i != focus]
    order = [focus] + (rest if name == "focus" else [])
    return [(sid, box[1:]) for sid, box in zip(order, boxes)]


if __name__ == "__main__":
    plan = json.load(open(sys.argv[1]))
    argv, t0 = build(plan, dry="--print" in sys.argv)
    if "--print" in sys.argv:
        print(" ".join(shlex.quote(a) for a in argv))
        sys.exit(0)
    subprocess.run(argv, check=True)
    if plan.get("voice"):
        mux_voice(plan)
    if plan.get("poster"):
        p = plan["poster"]
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(p["at"]), "-i", plan["out"], "-frames:v", "1", p["path"]], check=True)
    print(json.dumps({"out": plan["out"], "t0_epoch_ms": t0, "poster": plan.get("poster", {}).get("path")}))
