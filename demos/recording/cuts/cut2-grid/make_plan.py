import json, sys
import os
H = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
TOOLS = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
C = f"{H}/out/casts"; B = f"{H}/out/browser"; I = f"{H}/cuts/cut2/img"
def meta(cast): return json.load(open(cast + ".meta.json"))["start_epoch_ms"]
streams = {
  "bj": {"video": f"{B}/jhonny-2026-09-29T09-43-24-920Z.mp4"},
  "bp": {"video": f"{B}/pickjonathan-2026-09-29T09-43-24-971Z.mp4"},
  "claude": {"cast": f"{C}/jhonny-claude-20260929-124225-00.cast", "render_args": ["--dsf", "2", "--font-size", "15"]},
  "codex":  {"cast": f"{C}/pick-codex-20260929-124225-00.cast",   "render_args": ["--dsf", "2", "--font-size", "15"]},
  "shell":  {"cast": f"{C}/pick-shell-20260929-124226-00.cast",   "render_args": ["--dsf", "2", "--font-size", "15"]},
}
starts = {"bj": 1790675004946, "bp": 1790675004998, "claude": meta(streams["claude"]["cast"]), "codex": meta(streams["codex"]["cast"]), "shell": meta(streams["shell"]["cast"])}
T0 = min(starts.values())
def at(hms):
    h, m, s = map(float, hms.split(":"))
    import datetime
    ms = int(datetime.datetime(2026, 9, 29, int(h), int(m), tzinfo=datetime.timezone.utc).timestamp() * 1000 + s * 1000)
    return (ms - T0) / 1000
CROP = {
  "dialog": [720, 531, 1440, 810], "wall": [340, 0, 2540, 1428], "context": [340, 180, 1540, 866],
  "chatlow": [1890, 1100, 990, 557], "canvas": [340, 150, 1550, 872], "main": [340, 90, 1550, 872], "walllow": [340, 380, 2540, 1429], "shell": [0, 0, 1920, 1080], "resolvepop": [1640, 0, 1240, 698],
}
L = f"{I}/labels.png"
beats = [
  # (from, to, speed, layout, crop, caption, badge)
  ("09:43:25", "09:43:30", 1, "full:bj", None, None, None, [f"{I}/title.png"]),
  ("09:43:27", "09:43:44", 2.5, "zoom:bj", "dialog", "c1", None, []),
  ("09:43:58", "09:44:30", 4, "quad:claude", None, "c2", None, [L]),
  ("09:45:25", "09:45:58", 4, "zoom:bj", "wall", "c3", "x3", []),
  ("09:48:45", "09:50:05", 10, "quad:codex", None, "c4", "x10", [L]),
  ("09:50:33", "09:50:47", 2, "full:codex", None, "c5", None, []),
  ("09:51:40", "09:52:50", 15, "quad:claude", None, "c6", "x15", [L]),
  ("09:53:05", "09:53:14", 1.2, "zoom:bj", "chatlow", "c6", None, []),
  ("09:56:24", "09:56:44", 3, "zoom:bj", "context", "c7", None, []),
  ("09:57:46", "09:58:05", 3, "zoom:bp", "context", "c7", None, []),
  ("09:58:12", "09:59:36", 15, "quad:codex", None, "c8", "x15", [L]),
  ("09:59:45", "10:01:08", 15, "quad:claude", None, "c8", "x15", [L]),
  ("10:03:38", "10:03:58", 3, "quad:bp", None, "c9", None, [L]),
  ("10:04:22", "10:05:00", 5, "zoom:bj", "walllow", "c10", None, []),
  ("10:05:05", "10:05:55", 10, "quad:codex", None, "c11", "x10", [L]),
  ("10:06:50", "10:07:36", 6, "zoom:shell", "shell", "c11", "x6", []),
  ("10:07:36", "10:11:00", 20, "zoom:bj", "wall", "c12", "x20", []),
  ("10:12:40", "10:13:32", 8, "quad:claude", None, "c12", None, [L]),
  ("10:13:56", "10:14:10", 2.5, "zoom:bp", "chatlow", "c13", None, []),
  ("10:14:18", "10:14:45", 4, "zoom:bj", "main", "c13", None, []),
  ("10:14:50", "10:15:10", 3, "zoom:bj", "resolvepop", "c14", None, []),
  ("10:15:14", "10:15:56", 5, "zoom:bj", "main", "c14", None, []),
  ("10:16:38", "10:16:52", 2.5, "zoom:bj", "chatlow", "c14", None, []),
  ("10:16:52", "10:16:56", 1, "full:bj", None, None, None, [f"{I}/end.png"]),
]
segs, total = [], 0
SPEEDS = set()
for f, t, sp, lay, crop, cap, badge, ov in beats:
    a, b = at(f), at(t)
    seg = {"from": round(a, 3), "to": round(b, 3), "speed": sp, "layout": lay, "overlays": ov}
    if crop: seg["crop"] = CROP[crop]
    if cap: seg["caption"] = f"{I}/{cap}.png"
    if sp >= 2: seg["badge"] = f"{I}/x{str(sp).replace('.', '_')}.png"; SPEEDS.add(sp)
    segs.append(seg); total += (b - a) / sp
plan = {"out": f"{H}/cuts/cut2/landfall-demo.mp4", "canvas": [1920, 1080], "fps": 30, "preset": sys.argv[1] if len(sys.argv) > 1 else "medium", "crf": 16,
        "t0_epoch_ms": T0, "streams": streams, "quad": ["bj", "claude", "bp", "codex"], "segments": segs,
        "poster": {"at": 20, "path": f"{H}/cuts/cut2/poster.png"}}
json.dump(plan, open(f"{H}/cuts/cut2/plan.json", "w"), indent=1)
json.dump([{"id": "x" + str(s).replace(".", "_"), "kind": "badge", "text": f"{s:g}x speed"} for s in sorted(SPEEDS)], open(f"{H}/cuts/cut2/badges.json", "w"))
print(f"segments {len(segs)}  total {total:.1f}s ({int(total//60)}:{int(total%60):02d})")
