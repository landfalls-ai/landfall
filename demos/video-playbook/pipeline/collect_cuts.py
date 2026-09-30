#!/usr/bin/env python3
"""collect_cuts.py: copy each finished cut's recipe (EDL, slides, generator scripts) into the repo.

    python3 collect_cuts.py <repo demos/video-playbook dir>

Build output, logs, frame checks and footage-derived stills stay in ~/.landfall-demo with the footage.
"""
import os, re, shutil, sys

SRC = os.path.expanduser("~/.landfall-demo/cuts/series")
DST = os.path.join(sys.argv[1], "cuts")
KIT = re.compile(r'(?:file://)?/Users/[^"\']*/demos/video-playbook/build/slidekit\.css')
n = 0
for vid in sorted(os.listdir(SRC)):
    s = os.path.join(SRC, vid)
    if not os.path.isfile(os.path.join(s, "edl.json")):
        continue
    d = os.path.join(DST, vid)
    os.makedirs(os.path.join(d, "slides"), exist_ok=True)
    shutil.copy2(os.path.join(s, "edl.json"), d)
    for f in os.listdir(s):
        if re.match(r"(make|gen)_.*\.py$", f):
            shutil.copy2(os.path.join(s, f), d)
    for f in sorted(os.listdir(os.path.join(s, "slides"))) if os.path.isdir(os.path.join(s, "slides")) else []:
        if f.endswith((".html", ".css")):
            t = open(os.path.join(s, "slides", f), encoding="utf-8").read()
            t = KIT.sub("../../../kit/slidekit.css", t)
            open(os.path.join(d, "slides", f), "w", encoding="utf-8").write(t)
    n += 1
print(f"copied {n} cuts to {DST}")
