#!/usr/bin/env python3
"""gen_edl.py: writes edl.json for v05-postmortem-from-admitted (PRE-RELEASE CUT, entry held).

Scenes 3, 5, 6 and 7 are take 2 (room Landfall 166) spans the entry names as layout references for an
internal animatic; scene 4 is a placeholder card (the two-harness take is not recorded). Every chip below
covers the operator's personal handle with 'origin owner' (entry HANDLE RULE, v09 chip style), measured on
take 2's own frames in output coordinates (1920x1080 after the crop).
"""
import hashlib, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
F = 1 / 30
H = os.environ.get("LANDFALL_DEMO_HOME", os.path.expanduser("~/.landfall-demo"))
sys.path.insert(0, "/Users/pickjonathan/WorkSpace/landfall/demos/recording")

CHIP_BG = "#001d6c;border:2px solid #3ddbd9;border-radius:6px;box-sizing:border-box"
CHIP_TX = "#eef4ff;font-family:Silkscreen,monospace;font-weight:400;line-height:1;letter-spacing:.02em;text-shadow:none;white-space:nowrap"


def chip(x0, y0, x1, y1, size, frm=None, to=None, dy=0):
    w, h = x1 - x0, y1 - y0
    m = {"type": "mask", "x": x0, "y": y0, "w": w, "h": h, "color": CHIP_BG}
    t = {"type": "text", "text": "origin owner", "x": x0, "y": round(y0 + (h - size) / 2 + dy), "width": w,
         "size": size, "align": "center", "color": CHIP_TX}
    for o in (m, t):
        if frm is not None:
            o["from"] = round(frm, 3)
        if to is not None:
            o["to"] = round(to, 3)
    return [m, t]


def box(x, y, w, h, frm, to):
    return {"type": "box", "x": x, "y": y, "w": w, "h": h, "color": "#3ddbd9;border-width:3px", "from": frm, "to": to}


REF = "Animatic: take 2 layout reference"

# Scene 3: resolvechat2 crop; state 1 until the chat jumps to the resolved row at 10:15:06.80, output frame 9 of 3b
# (0.300 s; frame 8 at 0.267 s is still the old layout, measured on draft 2).
S3_STATE1 = [(120, 505, 321, 547), (751, 767, 971, 812), (157, 1003, 391, 1053)]  # 10:15:01.5 to 05.77
S3_STATE1B = [(120, 483, 321, 524), (751, 745, 971, 790), (157, 983, 391, 1029)]  # 06.13 to 06.80 (chat 22 px higher)
S3_STATE2 = [(48, 438, 249, 481)]
JUMP_3B = 0.30

seg3a_ov = [{"type": "tag", "text": "Resolved, with a note on the fix", "from": 0, "to": 2.133},
            {"type": "labels", "items": [{"text": REF, "x": 1520, "y": 94}]}]
for c in S3_STATE1:
    seg3a_ov += chip(*c, size=22)

seg3b_ov = [{"type": "tag", "text": "Resolved, with a note on the fix", "from": 0, "to": 1.467},
            {"type": "labels", "items": [{"text": REF, "x": 1520, "y": 94}]}]
for c in S3_STATE1B:
    seg3b_ov += chip(*c, size=22, frm=0, to=JUMP_3B - 0.015)
for c in S3_STATE2:
    seg3b_ov += chip(*c, size=22, frm=JUMP_3B - 0.01)

# Scene 4 placeholder: panels at x 120/700/1280, y 340, 520x300; outlines 9 px clear.
PAN = {"A": 120, "B1": 700, "B2": 1280}
seg4_ov = [{"type": "tag", "text": "The postmortem draft", "from": 0, "to": 3.1},
           {"type": "tag", "text": "From the draft's timeline", "from": 3.1, "to": 8.6},
           box(PAN["A"] - 9, 331, 538, 318, 0, 3.1),
           box(PAN["B1"] - 9, 331, 538, 318, 3.1, 5.6),
           box(PAN["B2"] - 9, 331, 538, 318, 5.6, 8.6)]

# Scene 5: main crop; the take-2 'No root cause established yet' lines are masked in the page ground (#0e0e0e after encoding: 13,13,13),
# standing in for the entry's 'drop the root cause's last row first' (take 2 admitted no hypothesis).
seg5_ov = [{"type": "tag", "text": "Who found each one", "from": 0, "to": 4.5},
           {"type": "note", "text": REF},
           {"type": "mask", "x": 0, "y": 92, "w": 1320, "h": 100, "color": "#0e0e0e"}]
seg5_ov += chip(41, 653, 188, 685, size=16)
seg5_ov += chip(1386, 802, 1533, 835, size=16)

# Scene 6: main crop; the timeline box jumps at 10:15:37.517 and 38.450, which land on the segment's own frames 25
# and 53 (0.833 s and 1.767 s, measured on draft 3); each chip switches between those frames.
seg6_ov = [{"type": "tag", "text": "The attributed timeline", "from": 0, "to": 4.5},
           {"type": "note", "text": REF}]
seg6_ov += chip(1695, 346, 1841, 381, size=16)
seg6_ov += chip(261, 716, 423, 749, size=16, frm=0, to=0.82)
seg6_ov += chip(261, 820, 423, 853, size=16, frm=1.75)

# Scene 7: ledger crop, static.
seg7_ov = [{"type": "tag", "text": "Suggest only", "from": 0, "to": 4.5},
           {"type": "note", "text": REF}]
seg7_ov += chip(42, 269, 194, 305, size=16)
seg7_ov += chip(199, 937, 348, 970, size=16)
seg7_ov += chip(193, 998, 342, 1031, size=16)

L = ["Afterwards, the postmortem is archaeology.",
     "Slack scrollback and closed agent sessions are not a record.",
     "In Landfall, the room keeps its own record.",
     "The root cause comes only from what the room admitted, with who raised it and who checked it.",
     "Below it, every other admitted finding, with who found it.",
     "Everything else in the draft is the timeline: who did what, and when.",
     "And the fix is on the record: Codex suggested it, a person applied it outside Landfall and recorded it."]

SEG3A = 64 / 30  # 10:15:01.5 to 10:15:05.7667 at 2x

# L4 in two parts (entry scene 4 notes and TIMING): the ONE Kokoro synthesis of the whole line, cut at its own
# pause at 4.25 s (silences 2.88-3.30 and 4.15-4.35; no re-synthesis, prosody unchanged). Part 1 is laid at
# 0.15 s ('with who raised it' over B1), part 2 at 5.60 s ('and who checked it' over B2). The builder takes only
# text, so each part is primed into the builder's TTS cache under its own fragment's key; the fragments join back
# to the entry's exact line, so the builder's transcript stays word for word. A copy of each part is kept in
# work/vo/. If the cache is ever wiped, run this script again before building (it re-primes both parts).
L4A = "The root cause comes only from what the room admitted, with who raised it"
L4B = "and who checked it."
L4_SPLIT = 4.25
assert f"{L4A} {L4B}" == L[3]


def _key(text):
    return hashlib.sha1(f"af_heart|{os.environ.get('VO_SPEED', '1.0')}|{text}".encode()).hexdigest()[:12]


def prime_l4():
    from build_video import tts
    whole, d = tts(L[3], "af_heart", None)
    sr = int(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate",
                             "-of", "csv=p=0", whole], capture_output=True, text=True, check=True).stdout)
    cut = int(round(L4_SPLIT * sr))
    os.makedirs(os.path.join(HERE, "work", "vo"), exist_ok=True)
    for text, filt, name in ((L4A, f"atrim=end_sample={cut}", "L4a.wav"),
                             (L4B, f"atrim=start_sample={cut},asetpts=PTS-STARTPTS", "L4b.wav")):
        for dst in (f"{H}/vo/cache/{_key(text)}.wav", os.path.join(HERE, "work", "vo", name)):
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", whole, "-af", filt, "-c:a", "pcm_s16le", dst], check=True)
    return d


prime_l4()

edl = {
    "id": "v05-postmortem-from-admitted",
    "voice": "af_heart",
    "note": ("PRE-RELEASE CUT (entry held: nothing in v05 is recorded yet; it waits for the two-harness take after "
             "2026-10-28). Scenes 1-2 are the new p3 slide (Illustration). Scenes 3, 5, 6, 7 are the entry's take 2 "
             "layout-reference spans (internal animatic, labelled on screen); scene 4 is a placeholder card whose "
             "outlines step A, B1, B2 at 3.1 and 5.6 s, so L4 is laid in two parts split at its own pause (4.25 s), "
             "at 0.15 and 5.60 s, as the entry specifies (gen_edl.py primes both parts from one synthesis). Handle chips per the entry's HANDLE RULE. Timeline: 3.9, 4.3, 3.6 "
             "(2.133 + 1.467), 8.6, 4.9, 4.8, 7.4, end 6.5 = 44.0 s. Lines L2 and L3 ride a later segment with a "
             "negative 'at' so each lands 0.15 s into its own scene without the builder lengthening a segment."),
    "segments": [
        {"kind": "slide", "html": "slides/p3.html", "dur": 3.9, "vo": [{"at": 0.15, "text": L[0]}]},
        {"kind": "slide", "html": "slides/p3.html", "dur": 4.3},
        {"kind": "footage", "stream": "bj", "from": "10:15:01.500", "to": "10:15:05.7665", "speed": 2,
         "crop": [1908, 69, 948, 533],
         "vo": [{"at": round(-4.3 + 0.15, 3), "text": L[1], "note": "scene 2 line, lands 0.15 s into scene 2"}],
         "overlays": seg3a_ov},
        {"kind": "footage", "stream": "bj", "from": "10:15:06.200", "to": "10:15:08.200", "speed": 2, "dur": 1.466,
         "crop": [1908, 69, 948, 533],
         "vo": [{"at": round(-SEG3A + 0.15, 3), "text": L[2], "note": "scene 3 line, lands 0.15 s into scene 3"}],
         "overlays": seg3b_ov},
        {"kind": "slide", "html": "slides/s4-placeholder.html", "dur": 8.6,
         "vo": [{"at": 0.15, "text": L4A, "note": "L4 part 1: clip 0 to 4.25 s of the one L4 synthesis"},
                {"at": 5.60, "text": L4B, "note": "L4 part 2: clip 4.25 to 5.60 s, 'and who checked it' over B2"}],
         "overlays": seg4_ov},
        {"kind": "footage", "stream": "bj", "from": "10:15:27.500", "to": "10:15:28.100", "speed": 1, "dur": 4.9,
         "crop": [340, 90, 1550, 872], "vo": [{"at": 0.15, "text": L[4]}], "overlays": seg5_ov},
        {"kind": "footage", "stream": "bj", "from": "10:15:36.700", "to": "10:15:40.700", "speed": 1, "dur": 4.8,
         "crop": [340, 90, 1550, 872], "vo": [{"at": 0.15, "text": L[5]}], "overlays": seg6_ov},
        {"kind": "footage", "stream": "bj", "from": "10:15:32.200", "to": "10:15:32.700", "speed": 1, "dur": 7.4,
         "crop": [340, 238, 1520, 855], "vo": [{"at": 0.15, "text": L[6]}], "overlays": seg7_ov},
        {"kind": "slide", "html": "slides/end.html", "dur": 6.5},
    ],
}
json.dump(edl, open(os.path.join(HERE, "edl.json"), "w"), indent=1)
print("wrote", os.path.join(HERE, "edl.json"))
