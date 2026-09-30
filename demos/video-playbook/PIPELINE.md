# How the playbook and its videos were made, and how to run it again

The playbook ran as five Claude Code workflows plus four small scripts, and a sixth workflow researched which AI
tools to add. It started from the investor set
(`pitch/`) and the recorded rooms (`demos/recording/`), and ended with sixteen checked videos. Everything
below ran on 2026-09-29 and 2026-09-30. The scripts are in `pipeline/`, and their outputs from those runs are
in `pipeline/runs/`.

A workflow script is run by Claude Code, not by node. Ask Claude Code to "run the workflow at
`demos/video-playbook/pipeline/<file>`" and pass its `args`. Scripts 1 and 2 take none and are large fan-outs,
so expect tens of agents each. Scripts 3 to 5 name their args in a comment at the top.

## The steps

| Step | Script | What it does | In | Out |
|---|---|---|---|---|
| 1 | `1-plan-feature-series.js` | Plans the feature series from the investor set and the footage maps. It drafts one video per differentiator, has three reviewers read the whole series (market and investor fit, product truth and demo feasibility, clarity), revises, and then two evaluators score it. | `pitch/`, `demos/recording/`, the take 2 event log | `runs/feature.json` |
| 2 | `2-plan-wiifm-series.js` | The same for "what's in it for me", preceded by the role research (what each seat gains, verified against the code) and the manager status loop. | as step 1 | `runs/wiifm.json` |
| 3 | `3-final-verification.js` | Two fresh evaluators re-score every entry, and the failures are fixed in place and re-scored, for up to three rounds. It is file-based: `args.dir` holds one `<id>.json` per video. | `runs/verify/<series>/` | the entries edited in place, `runs/verify-*.json` |
| 4 | `4-context-update.js` | Re-checks every entry against a product change, here the Context tab's ledger (#2302 to #2307), in the live product. It applies the last round's pending fixes and marks the entries that need a new recording. | `runs/args-ctx*.json` | `runs/ctx-update-*.json` |
| 5 | `5-produce.js` | One editor per video writes the slides and the EDL, builds drafts, checks frames and renders the final. Then a second, independent reviewer checks the final frame by frame and may fix and re-render it. | the entries | `~/.landfall-demo/final/<series>/`, `runs/produce-*.json` |
| 6 | `6-ai-video-tools-research.js` | Separate from the cuts. It researches current AI video tools in seven categories, fact-checks each category adversarially, and recommends what to add to this pipeline. | `args.today` | `research/ai-video-tools.md`, `runs/ai-video-tools-research.json` |

Then, from `demos/video-playbook/`:

```
python3 pipeline/assemble.py pipeline/runs data          # entries, research, rounds, QA -> data/
# posters: one still per cut, 640 px wide
for f in ~/.landfall-demo/final/*/*.poster.png; do
  ffmpeg -v error -y -i "$f" -vf scale=640:-1 -q:v 5 "data/posters/$(basename "$f" .poster.png).jpg"; done
python3 kit/render_playbook.py data .                     # README.md, videos/, research/, playbook.html
python3 pipeline/collect_cuts.py .                        # each cut's EDL, slides and generator into cuts/
python3 pipeline/deliver.py data                          # MP4s + transcripts + README.txt to the Desktop
```

`playbook.html` is the shareable page. It is published as a private artifact
(https://claude.ai/artifact/7nFS2Si42eKBJHVY2ERvZh) and is not committed.

## Rules every step carried

- **Silence.** Nothing is played aloud: renders are checked from frames, `ffprobe` and `silencedetect`, and
  recorders run muted with a silent mic (`demos/recording/README.md`, Silence).
- **Real product only.** Every demo second is real footage. Anything that was not recorded appears only on a
  slide labelled Illustration. Every end card carries the disclosure.
- **Claims.** Claims follow the investor set: the shared context layer for live incidents, suggest only, never
  "replaces". Beacon's findings are never called staged. The manager connector's brief is not shown working
  until its bug is fixed (`demos/recording/FIXES.md`).
- **Held cuts.** A cut that still needs a recording or an operator decision is built anyway as a pre-release
  cut. Its end card says "Pre-release cut. Not for publishing." and `pipeline/assemble.py` records why
  (`HELD_REASON`).

## Where the inputs live

- Footage: `~/.landfall-demo/out` (take 2) and the take 3 and R2 files named in the `STREAMS` table of
  `demos/recording/build_video.py`. Their maps are the take 2 cut plans in `demos/recording/cuts/` and
  `demos/recording/takes/take3-footage.md` (take 3, room 166's ledger walk, the manager connector answers).
- Narration: Kokoro, cached in `~/.landfall-demo/vo/cache`. Each cut's working dir is
  `~/.landfall-demo/cuts/series/<id>/`, and the repo copy is `cuts/<id>/`.

## Known builder quirks

- `build_video.py` writes the spoken spelling into the transcript ("landfalls dot A I"). Fix the transcript by
  hand after a rebuild.
- v05 splits one voice line in two: run `cuts/v05-postmortem-from-admitted/gen_edl.py` before rebuilding it,
  because it primes the two halves into the voice cache.
- Chapter tags are 92% opaque. Over busy text, put a solid mask under the tag, as v01 and v04 do.
