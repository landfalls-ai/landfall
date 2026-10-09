# The edit decision list (EDL) a playbook video is built from

One file per video, `<build dir>/<video id>/edl.json`, built into a finished MP4 by:

```sh
python3 demos/recording/build_video.py <build dir>/<id>/edl.json --out <output dir> [--draft]
```

`--draft` renders fast at lower quality for checking; leave it off for the final. The builder cuts each
footage span into its own clip, renders slides and overlays to PNG (captions.mjs), synthesizes each
narration line with Kokoro (af_heart, cached), holds a segment on its last frame when its lines need
longer, and composes it all with compose.py. It prints each segment's length and the total.

```json
{
  "id": "v02-admission-gate",
  "voice": "af_heart",
  "segments": [
    { "kind": "slide", "html": "slides/hook.html", "dur": 3.0,
      "vo": [{ "at": 0.2, "text": "A pasted guess reads as fact." }] },
    { "kind": "footage", "stream": "bj3", "from": "22:05:17.2", "to": "22:05:36.0", "speed": 1.5,
      "crop": [330, 90, 1550, 872], "hold": 0.5,
      "vo": [{ "at": 0.3, "text": "In Landfall, your agent's finding waits until someone checks it." }],
      "overlays": [
        { "type": "tag", "text": "Your agent's finding waits", "from": 0, "to": 4.5 },
        { "type": "box", "x": 640, "y": 410, "w": 900, "h": 60, "from": 1.0, "to": 6.0 },
        { "type": "callout", "text": "Posting it counts as your vote", "x": 700, "y": 490, "dir": "up", "ax": 60, "from": 1.5, "to": 6.0 },
        { "type": "mask", "x": 100, "y": 200, "w": 400, "h": 40, "color": "#0d1117" }
      ] }
  ],
  "audio": [{ "segment": 3, "at": 0.0, "path": "/abs/path/dialog.wav", "gain": 0.9 }]
}
```

- **Streams.** Take 2 (room Landfall 166, 2026-09-29): `bj` and `bp` (browsers, frames 2880x1870),
  and `claude`, `codex`, `shell` (terminal renders 2232x1352). Take 3 (the new Context tab, 22:02 to
  22:09 UTC): `bj3`, `bp3` and `claude3`. For these, `from` and `to` are UTC `HH:MM:SS.s`. Then `mem`
  (the Grandbo clip) and `voice` (the voice-room clip), where `from` and `to` are seconds into the clip.
  The footage maps are the cut plans in `demos/recording/cuts/` for take 2, and
  `~/.landfall-demo/take3/FOOTAGE.md` for take 3 and the room 166 Ledger.
- **`crop`** is `[x, y, w, h]` in the stream's own pixels, 16:9 (w/h = 1.778) so it fills the frame.
- **`speed`**: a playback multiplier. At 1.5x or more a speed tag is added top right, unless you set
  `"noSpeedTag": true`. **`hold`**: seconds frozen on the last frame. **`dur`**: a fixed segment length,
  reached by holding.
- **Overlay coordinates** are in the 1920x1080 output frame; `from` and `to` are seconds into the
  segment. Types:
  - `tag`: the chapter tag, top left; give it `from: 0, to: 4.5`.
  - `tagc`: the tag, centred.
  - `callout`: a pointer label; `x`, `y` is its top left, `dir` is `up`, `down` or `none`, and `ax` is
    the arrow's offset.
  - `box`: an outline around something on screen.
  - `mask`: a filled rectangle that hides something, such as a `/j/` code or a path.
  - `note`: a small note, top right.
  - `text`: free text, with `x`, `y`, `size`, `width`, `align` and `color`.
  - `labels`: pane names, as `items: [{text, x, y}]`.
- **Nothing may cover the bottom of the frame.** Keep overlays above y = 900, except `mask`.
- **Slides and cards** are HTML documents that link `demos/video-playbook/kit/slidekit.css` (Storm
  to Shore) and set `<body class="dark">` or `<body class="light">`. Kit classes:
  - layout and type: `frame`, `eyebrow`, `headline`, `sub`, `small`, `foot`, `cols`, `card`, `chip`;
  - `ill`: the Illustration label, required on anything not recorded;
  - mock-ups: `thread`/`msg`/`av` (a generic team chat), `term`, `phone`, `end`.
  - Never draw a real product's logo or look; name channels in words ("Slack thread").
