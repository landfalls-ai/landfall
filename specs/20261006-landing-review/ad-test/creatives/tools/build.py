#!/usr/bin/env python3
"""build.py: the six self-contained ad pages, from templates/ and the raw 2x demo recordings.

    python3 build.py            # writes ../<name>.html for every templates/<name>.html

Each still is one frame of a raw recording (the take 2 and take 3 streams of demos/recording/build_video.py,
under ~/.landfall-demo/out), cropped in that frame's own pixels. Every handle inside a crop is painted over
in the pixels themselves before the crop is embedded, so no page carries a handle even under its role chip.
The HTML then lays a role chip over each painted rect. Fonts are embedded from fonts/, so a page needs no
network. Render the PNGs with `node render.mjs`, then check them with `swift check.swift ../*.png`.
"""
import base64, datetime, io, json, os, re, subprocess, sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.dirname(HERE)
HOME = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
B, C = f"{HOME}/out/browser", f"{HOME}/out/casts"
CACHE = f"{HOME}/cache/ad-frames"

# The streams these ads use, as registered in demos/recording/build_video.py (STREAMS). Browser streams are
# 2880x1870 (1800x1169 viewport at 2x); the casts are rendered 2232x1352 by render_xterm.mjs at --dsf 2.
STREAMS = {
    "bj": {"video": f"{B}/jhonny-2026-09-29T09-43-24-920Z.mp4", "start": 1790675004946},
    "bp3": {"video": f"{B}/pickjonathan-2026-09-29T22-02-22-659Z.mp4", "start": 1790719342686},
    "claude": {"cast": f"{C}/jhonny-claude-20260929-124225-00.cast"},
    "codex": {"cast": f"{C}/pick-codex-20260929-124225-00.cast"},
}
DAY = "2026-09-29"

# Mono cell grid of the codex cast render: the 'P' of "Participants:" starts at x=107, 18.07 px a cell.
CELL, CELL0 = 18.07, 104.0


def pchip(i, j, text):
    """A role chip over cells i..j of the participants row (y 643-673 in the frame)."""
    return (CELL0 + CELL * i, 639, CELL * (j - i), 38, text, "mono", 28)


# One entry per still: stream, UTC time (HH:MM:SS.s on DAY), crop (x, y, w, h) in frame pixels, and chips:
# (x, y, w, h, text, style, size) where size is the chip's type size in frame pixels. "paint" rects are filled
# with the panel colour and get no chip: they clear the tops of a cut line where a crop has to reach past it
# (the avatar squares of the A headers are taller than their header row).
STILLS = {
    # Angle A: Landfall 166, take 2, the room's conversation at 09:59:52 (v03 "Whose agent posted what").
    "a_title": {"stream": "bj", "t": "09:59:52.0", "crop": (515, 12, 1120, 60), "chips": []},
    "a1_hd": {"stream": "bj", "t": "09:59:52.0", "crop": (1900, 165, 976, 48), "paint": [(1958, 196, 918, 17)],
              "chips": [(1958, 170, 73, 25, "the IC’s", "sans", 17.5)]},
    "a1_bd": {"stream": "bj", "t": "09:59:52.0", "crop": (1955, 412, 921, 83), "chips": []},
    "a2_hd": {"stream": "bj", "t": "09:59:52.0", "crop": (1900, 1045, 976, 50), "paint": [(1958, 1086, 918, 9)],
              "chips": [(1955, 1051, 124, 26, "origin owner’s", "sans", 17)]},
    "a2_bd": {"stream": "bj", "t": "09:59:52.0", "crop": (1955, 1113, 921, 127), "chips": []},
    "a1_bd_line": {"stream": "bj", "t": "09:59:52.0", "crop": (1955, 412, 921, 34), "chips": []},
    # Angle B: the two terminals of take 2 (v03 scenes 5 and 6).
    "b_claude": {"stream": "claude", "t": "09:44:27.5", "crop": (0, 345, 2232, 232), "chips": []},
    "b_codex_brief": {"stream": "codex", "t": "09:48:13.0", "crop": (0, 455, 2232, 82), "chips": []},
    "b_codex_people": {"stream": "codex", "t": "09:48:13.0", "crop": (0, 636, 2232, 44), "chips": [
        pchip(14, 26, "origin owner"), pchip(37, 43, "the IC"), pchip(54, 66, "origin owner"), pchip(85, 91, "the IC"),
    ]},
    "b_codex_joined": {"stream": "codex", "t": "09:48:13.0", "crop": (0, 960, 2232, 118), "chips": []},
    # Angle C: Landfall 167, take 3, one finding staged then admitted (v02 scenes 6 and 7).
    "c_staged": {"stream": "bp3", "t": "22:07:12.0", "crop": (350, 286, 1504, 157), "chips": [
        (406, 390, 73, 26, "the IC’s", "sans", 18),
        (886, 390, 60, 26, "the IC", "sans", 18),
    ]},
    "c_admitted": {"stream": "bp3", "t": "22:07:19.8", "crop": (455, 1128, 1400, 304), "chips": [
        (620, 1145, 79, 26, "the IC’s", "sans", 18),
        (759, 1189, 75, 26, "the IC’s", "sans", 18),
        (588, 1228, 152, 28, "origin owner", "sans", 18),
        (772, 1313, 76, 26, "the IC’s", "sans", 18),
    ]},
    "c_story_narrow": {"stream": "bp3", "t": "22:07:19.8", "crop": (455, 1128, 605, 222), "chips": "c_admitted"},
}


def stream_file(name):
    s = STREAMS[name]
    if "cast" in s:
        video = s["cast"] + ".wallclock.mp4"
        start = json.load(open(video + ".render.json"))["start_epoch_ms"]
        return video, start
    return s["video"], s["start"]


def frame(stream, t):
    """One frame of a stream at a UTC wall time, cached as PNG."""
    os.makedirs(CACHE, exist_ok=True)
    out = f"{CACHE}/{stream}_{t.replace(':', '-')}.png"
    if not os.path.exists(out):
        video, start = stream_file(stream)
        hh, mm, ss = t.split(":")
        day = datetime.datetime.strptime(DAY, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc).timestamp() * 1000
        sec = (day + (int(hh) * 3600 + int(mm) * 60 + float(ss)) * 1000 - start) / 1000
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "%.3f" % sec, "-i", video, "-frames:v", "1", out], check=True)
    return Image.open(out).convert("RGB")


def ground(im, x, y, w, h):
    """The background colour around a rect: the commonest colour on a 3 px ring just outside it."""
    counts = {}
    px = im.load()
    for yy in range(max(0, y - 3), min(im.height, y + h + 3)):
        for xx in range(max(0, x - 3), min(im.width, x + w + 3)):
            inside = x <= xx < x + w and y <= yy < y + h
            if not inside:
                c = px[xx, yy]
                counts[c] = counts.get(c, 0) + 1
    return max(counts, key=counts.get)


def chips_of(spec):
    c = spec["chips"]
    return STILLS[c]["chips"] if isinstance(c, str) else c


def still_html(sid, scale, extra=""):
    spec = STILLS[sid]
    im = frame(spec["stream"], spec["t"])
    cx, cy, cw, ch = spec["crop"]
    crop = im.crop((cx, cy, cx + cw, cy + ch))
    chips = chips_of(spec)
    for (x, y, w, h, *_rest) in list(chips) + [(*r, None) for r in spec.get("paint", [])]:
        # Paint the handle out of the pixels themselves (the chip lands on top of this rect).
        rx, ry, rw, rh = round(x - cx), round(y - cy), round(w), round(h)
        col = ground(crop, rx, ry, rw, rh)
        crop.paste(col, (rx, ry, rx + rw, ry + rh))
    dw, dh = round(cw * scale), round(ch * scale)
    if (dw, dh) != (cw, ch):
        crop = crop.resize((dw, dh), Image.LANCZOS)
    buf = io.BytesIO()
    crop.save(buf, "PNG", optimize=True)
    uri = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
    parts = [f'<div class="still {extra}" data-still="{sid}" style="width:{dw}px;height:{dh}px">',
             f'<img alt="" src="{uri}" width="{dw}" height="{dh}">']
    for (x, y, w, h, text, style, size) in chips:
        l, t = (x - cx) * scale, (y - cy) * scale
        cls = "rchip mono" if style == "mono" else "rchip"
        parts.append(f'<span class="{cls}" style="left:{l:.1f}px;top:{t:.1f}px;width:{w * scale:.1f}px;'
                     f'height:{h * scale:.1f}px;font-size:{size * scale:.2f}px">{text}</span>')
    parts.append("</div>")
    return "".join(parts)


FONTS = [
    ("IBM Plex Sans", "100 700", "plexsans-var"),
    ("IBM Plex Mono", "400", "plexmono-400"),
    ("IBM Plex Mono", "500", "plexmono-500"),
    ("IBM Plex Mono", "600", "plexmono-600"),
    ("Silkscreen", "400", "silkscreen-400"),
    ("Silkscreen", "700", "silkscreen-700"),
    ("Press Start 2P", "400", "pressstart2p-400"),
]


def css():
    faces = []
    for fam, wt, f in FONTS:
        data = base64.b64encode(open(f"{HERE}/fonts/{f}.woff2", "rb").read()).decode()
        faces.append(f"@font-face{{font-family:'{fam}';font-style:normal;font-weight:{wt};font-display:block;"
                     f"src:url(data:font/woff2;base64,{data}) format('woff2')}}")
    return "\n".join(faces) + "\n" + open(f"{HERE}/slidekit-ad.css").read()


DASHES = re.compile("[\u2013\u2014]")


def build(name):
    tpl = open(f"{HERE}/templates/{name}.html").read()
    # Readable copy only: the template, before stills and fonts go in. No em or en dash may reach a reader.
    bad = DASHES.findall(re.sub(r"<!--.*?-->", "", tpl, flags=re.S))
    if bad:
        sys.exit(f"{name}: {len(bad)} em/en dash(es) in the template")
    html = tpl.replace("{{css}}", css())
    html = re.sub(r"\{\{still (\S+) ([0-9.]+)(?: ([^}]+))?\}\}", lambda m: still_html(m.group(1), float(m.group(2)), m.group(3) or ""), html)
    if "{{" in html:
        sys.exit(f"{name}: unresolved placeholder {html[html.index('{{'):html.index('{{') + 40]}")
    out = f"{OUT_DIR}/{name}.html"
    open(out, "w").write(html)
    print(out, f"{len(html) // 1024} KB")


if __name__ == "__main__":
    names = sys.argv[1:] or sorted(f[:-5] for f in os.listdir(f"{HERE}/templates") if f.endswith(".html"))
    for n in names:
        build(n)
