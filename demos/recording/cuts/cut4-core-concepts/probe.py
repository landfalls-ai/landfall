# probe.py: one frame per (stream, UTC time, crop) -> a labelled contact sheet, to choose crops.
import datetime, json, subprocess, sys
import os
H = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
C, B = f"{H}/out/casts", f"{H}/out/browser"
V = {"bj": (f"{B}/jhonny-2026-09-29T09-43-24-920Z.mp4", 1790675004946),
     "bp": (f"{B}/pickjonathan-2026-09-29T09-43-24-971Z.mp4", 1790675004998)}
for k, c in (("claude", "jhonny-claude-20260929-124225-00"), ("codex", "pick-codex-20260929-124225-00"), ("shell", "pick-shell-20260929-124226-00")):
    V[k] = (f"{C}/{c}.cast.wallclock.mp4", json.load(open(f"{C}/{c}.cast.wallclock.mp4.render.json"))["start_epoch_ms"])
def sec(stream, hms):
    h, m, s = hms.split(":")
    t = datetime.datetime(2026, 9, 29, int(h), int(m), tzinfo=datetime.timezone.utc).timestamp() * 1000 + float(s) * 1000
    return (t - V[stream][1]) / 1000
items = json.loads(sys.argv[1]); out = sys.argv[2]
files = []
for n, (stream, hms, crop) in enumerate(items):
    os.makedirs(f"{H}/cuts/cut4/probe", exist_ok=True)
    f = f"{H}/cuts/cut4/probe/_{n}.png"
    vf = (f"crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]}," if crop else "") + "scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{sec(stream, hms):.2f}", "-i", V[stream][0], "-frames:v", "1", "-vf", vf, f], check=True)
    files.append(f)
while len(files) % 2: files.append(files[-1])
args = sum([["-i", f] for f in files], [])
rows = len(files) // 2
fc = "".join(f"[{2*r}][{2*r+1}]hstack[r{r}];" for r in range(rows)) + "".join(f"[r{r}]" for r in range(rows)) + f"vstack=inputs={rows}" if rows > 1 else "[0][1]hstack"
subprocess.run(["ffmpeg", "-v", "error", "-y", *args, "-filter_complex", fc, out], check=True)
print(out)
