# The hook's push-in: the no-wordmark 2x p1-shatter, crop A held 0.4 s, eased to crop B by 5.2 s, held to 6.0 s.
# Crops in 1920x1080 slide coordinates (doubled on the 2x render). Sub-pixel boxes, so no zoompan jitter.
import subprocess
from PIL import Image
SRC, OUT, FPS, DUR = "src/p1-nobrand@2x.png", "src/p1push.mp4", 30, 6.0
A, B = (860, 60, 1060, 596.25), (1200, 590, 720, 405)
T1, T2 = 0.4, 5.2
im = Image.open(SRC).convert("RGB")
ff = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "1920x1080", "-r", str(FPS), "-i", "-",
                       "-c:v", "libx264", "-preset", "slow", "-crf", "12", "-pix_fmt", "yuv420p", OUT], stdin=subprocess.PIPE)
for n in range(int(DUR * FPS)):
    t = n / FPS
    u = min(1.0, max(0.0, (t - T1) / (T2 - T1)))
    s = u * u * u * (u * (6 * u - 15) + 10)  # smootherstep
    x, y, w = (a + (b - a) * s for a, b in zip(A[:3], B[:3]))
    h = w * 9 / 16
    box = tuple(v * 2 for v in (x, y, x + w, y + h))
    ff.stdin.write(im.resize((1920, 1080), Image.LANCZOS, box=box).tobytes())
ff.stdin.close(); ff.wait()
print(OUT)
