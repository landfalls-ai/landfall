# Ad creatives: the three static images of the paid POC

Rendered 2026-10-06 for the paid test plan's ads RD-A, RD-B, RD-C (Reddit) and LI-A, LI-B, LI-C (LinkedIn
Israel). Each angle has a 1200x1200 image (both platforms use the same file) and a 1200x627 variant for
LinkedIn link previews. Every page is a self-contained HTML file: fonts and stills are embedded, and a page
makes no network request. The PNGs are those pages rendered in Chromium at deviceScaleFactor 1.

**Status.** A and B are ready for the operator's approval. **C is held** (it carries "Pre-release. Not for
publishing." on the image): see [Why C is held](#why-c-is-held).

| File                             | Angle                                | Ads                   | utm_content | Status             |
| -------------------------------- | ------------------------------------ | --------------------- | ----------- | ------------------ |
| `a-img1-1200x1200.png` (`.html`) | A, channels scatter                  | RD-A, LI-A            | `a-img1`    | ready for approval |
| `a-img1-1200x627.png` (`.html`)  | A                                    | LinkedIn link preview | `a-img1`    | ready for approval |
| `b-img1-1200x1200.png` (`.html`) | B, teammates' agents work in private | RD-B, LI-B            | `b-img1`    | ready for approval |
| `b-img1-1200x627.png` (`.html`)  | B                                    | LinkedIn link preview | `b-img1`    | ready for approval |
| `c-img1-1200x1200.png` (`.html`) | C, a pasted hypothesis reads as fact | RD-C, LI-C            | `c-img1`    | held               |
| `c-img1-1200x627.png` (`.html`)  | C                                    | LinkedIn link preview | `c-img1`    | held               |

The campaign codes, from the plan's UTM scheme (every value is typed statically, no macros):

- RD-A: `utm_source=reddit`, `utm_medium=paid_social`, `utm_campaign=poc1-rd-sre-a` (SRE/platform ad group)
  and `poc1-rd-sys-a` (sysadmin/network ad group), `utm_content=a-img1`.
- RD-B: `reddit`, `paid_social`, `poc1-rd-sre-b` (SRE/platform only), `b-img1`.
- RD-C: `reddit`, `paid_social`, `poc1-rd-sre-c` and `poc1-rd-sys-c`, `c-img1`.
- LI-A, LI-B, LI-C: `linkedin`, `paid_social`, `poc1-li-il-a`, `poc1-li-il-b`, `poc1-li-il-c`, with
  `a-img1`, `b-img1`, `c-img1`.
- The 1200x627 variants are for organic LinkedIn link posts: `utm_medium=organic_social`,
  `utm_campaign=org1-li-a`, `org1-li-b`, `org1-li-c`. The scheme defines one creative code per angle, so they
  carry the same `utm_content` as their square. If the readout ever needs to tell the two sizes apart,
  `a-img1-li` fits the scheme's pattern (`^[a-z0-9][a-z0-9_-]{0,39}$`).

## What is on each image

Every image has three parts: the slide's headline and its Illustration on top (the 1200x627 variants drop
the illustration), a band of real product stills, and a strip that is identical on all six:

> Landfall: one war room beside your channels. It suggests fixes and never runs one. `landfalls.ai`
> Real product. Simulated outage on a sandbox. Two accounts driven by our team; prompts and votes entered by a tool.

The plan asks for "Real product. Simulated outage on a sandbox."; the last sentence is the video playbook's
end-card disclosure for this same footage, added because the stills show two accounts our team drove, with
their prompts and the pictured vote entered by a tool. The playbook's release gate (d) puts "Two accounts
driven by our team; prompts typed by a tool." on every end card (`demos/video-playbook/README.md`), and v02,
whose take 3 stills C uses, says "prompts and votes entered by a tool" (`videos/v02-admission-gate.md:48`, and
:176: both seats were the team's accounts, driven by a tool). `render.mjs` fails if either strip line wraps,
so the strip stays identical on all six. Anything not recorded carries an "Illustration" tag. Each still's
legend says the handles were replaced with roles and what IC means, and a dashed rule marks lines left out.

| Image | Headline (from)                                                                    | Band line (from)                                                                           |
| ----- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A     | "The response shatters." (the w03 slide RD-A names)                                | "Keep your channels. Add one room where the findings land." (LI-A intro and RD-A headline) |
| B     | "Every agent works in private." (RD-B asset_work, changed from "harness")          | "Each one joins the same room from its own terminal." (RD-B and LI-B intros)               |
| C     | "A pasted guess reads as fact." (the v02 slide, the first half of LI-C's headline) | "Let the room admit it first." (the second half of LI-C's headline)                        |

B also carries the stat block from v01, worded as the plan asks: "About 39% of professional developers
worldwide use Claude Code at work", "JetBrains, Aug 2026"
(https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/, 15,000+ respondents, May to July
2026). Its kicker is v01's "When an incident hits" instead of v03's "Then the harnesses", to keep the bare
word "harness" off the image (plan risk: harness.io advertises to this audience).

## The stills and where each came from

All stills are single frames of the raw 2x recordings in `~/.landfall-demo/out` (the `STREAMS` table of
`demos/recording/build_video.py`), cropped in the frame's own pixels. Browser frames are 2880x1870; the two
terminals are casts rendered 2232x1352 by `render_xterm.mjs`. Times are UTC on 2026-09-29.

| Still                 | Stream and file                                            | Time       | Crop (x, y, w, h)       | Shows                                                                                                      | Used in    |
| --------------------- | ---------------------------------------------------------- | ---------- | ----------------------- | ---------------------------------------------------------------------------------------------------------- | ---------- |
| `a_title`             | `bj`, `browser/jhonny-2026-09-29T09-43-24-920Z.mp4`        | 09:59:52.0 | 515, 12, 1120, 60       | Landfall 166's title bar: LIVE, the title, SEV2, open                                                      | A          |
| `a1_hd`               | `bj`                                                       | 09:59:52.0 | 1900, 165, 976, 48      | the header of the IC's Claude Code note (v03 "Whose agent posted what")                                    | A          |
| `a1_bd`, `a1_bd_line` | `bj`                                                       | 09:59:52.0 | 1955, 412, 921, 83 (34) | "eu-west-1 was the first region to fail on E123ABC, at 09:23Z." and its observation chip                   | A          |
| `a2_hd`               | `bj`                                                       | 09:59:52.0 | 1900, 1045, 976, 50     | the header of the origin owner's Codex finding                                                             | A          |
| `a2_bd`               | `bj`                                                       | 09:59:52.0 | 1955, 1113, 921, 127    | lines 2 to 5 of that finding                                                                               | A          |
| `b_claude`            | `claude`, `casts/jhonny-claude-20260929-124225-00.cast`    | 09:44:27.5 | 0, 345, 2232, 232       | "I joined the Landfall war room as "Claude Code"..." and the incident line (v03 scene 5)                   | B          |
| `b_codex_brief`       | `codex`, `casts/pick-codex-20260929-124225-00.cast`        | 09:48:13.0 | 0, 455, 2232, 82        | `get_brief` and the incident line (v03 scene 6)                                                            | B          |
| `b_codex_people`      | `codex`                                                    | 09:48:13.0 | 0, 636, 2232, 44        | the brief's participants line: both people and both agents                                                 | B          |
| `b_codex_joined`      | `codex`                                                    | 09:48:13.0 | 0, 960, 2232, 118       | Codex's own summary: "Joined the incident room." and the SEV2 line                                         | B square   |
| `c_staged`            | `bp3`, `browser/pickjonathan-2026-09-29T22-02-22-659Z.mp4` | 22:07:12.0 | 350, 286, 1504, 157     | the Needs your vote strip, Landfall 167, take 3 (v02 scene 6)                                              | C          |
| `c_admitted`          | `bp3`                                                      | 22:07:19.8 | 455, 1128, 1400, 304    | the same finding's story after the vote, to "Reached the agents" and "In the shared context" (v02 scene 7) | C square   |
| `c_story_narrow`      | `bp3`                                                      | 22:07:19.8 | 455, 1128, 605, 222     | the story rows only                                                                                        | C 1200x627 |

No docs picture from `apps/docs/public/images` was used. The one war room picture there
(`edge/incident.jpg`) has its conversation blurred out and shows "Org Memory" in its footer, and none shows a
terminal joining a room or the ledger.

### The crop checklist, as applied

- **Handles.** Every handle inside a crop is painted out of the pixels themselves before the crop is
  embedded (so no page carries one, even under a chip), and a role chip is laid over the painted rect:
  "the IC" or "the IC's" for the account that ran the incident, "origin owner" or "origin owner's" for the
  other. A chip has to fit the width of the handle it covers in the product's own line, which is why the chip
  says "the IC" and not "the incident commander" (the plan's "the commander"); the legend on every image
  spells it out. The "PI" avatar beside a name is covered with its chip. The terminal window bars ("the IC's
  terminal") are drawn by the page, not recorded.
- **Hosts and links.** No crop contains a host or a join link. The `api-dev` share URL (Claude's prompt
  line, Codex's `join_war_room` call), the `~/demo/<handle>` paths, and the model and status lines are all
  outside the crops. There is no production hostname in any still.
- **The credit tip.** The `$10 in usage credits` tip is not in these frames (Claude Code's frame shows a
  model tip at the top, also cropped out).
- **Dashes.** No crop contains an em or en dash. Lines that hold one (the note "E123ABC invalidation checked
  ...", the crash loop's first line "09:23 to 09:31", the brief's "No findings or open items yet ...", the
  ledger's numbered lines) are left out, and checked against the recorded text (`take2-events.txt`, the cast
  text). The terminal's wide hyphens in "eu-west-1" and "worst-affected" are ASCII hyphens in the cast, and
  "(-5 and -6)" draws at the same width as the known hyphen in "-4".
- **Old labels.** No crop contains Grandbo, the context lake, "Main context", "Org Memory" or the pre-rename
  menu: the left navigation, the old Context tab and the chat footer are all outside the crops.
- **Third parties.** Slack, Zoom, Teams, Claude Code and Codex are named descriptively; there is no logo.
- **Cut lines.** A dashed rule marks every place lines are left out. Where an A header's avatar is taller
  than its row, the tops of the cut line below it are painted to the panel colour (`paint` in `build.py`).

## Why C is held

The plan says: "Confirm in the full-resolution frame that the pictured claim is a hypothesis or cause, not a
plain observation, so the image does not imply that every finding waits." It is not. Every claim a responder's
agent shared in the recordings (take 2, take 3 and session R2) was shared as a finding, and a finding from the
CLI is staged as an observation (`apps/core-api/src/edge/edge-staging.service.ts:53`, finding to
`observation`, hypothesis to `causal`). The ledger in the very frame shows "Finding · observation". No
recording has a hypothesis from a responder's agent waiting and then admitted.

The image is otherwise complete and passes every check below, and its pictured mechanism is true for that
claim (an observation nobody had re-checked against the source waits for a person;
`libs/vetting/src/admission.ts:235` auto-admits only a platform-verified observation). It is held because it
pictures an observation under an angle whose copy says "your agent's hypothesis waits".

Two ways to release it, for the operator:

1. **Preferred:** record a short take in which a responder's agent shares a hypothesis (a cause) and a
   teammate admits it, then point `c_staged` and `c_admitted` in `tools/build.py` at the new frames. Re-check
   the two step lines against the new story: in an incident room a causal claim needs two corroborators and a
   member among them (`libs/vetting/src/kinds.ts:45`), so "one other person must confirm" may change.
2. Approve it as it is, knowing the pictured finding is an observation.

Either way, remove the `held` line from both C templates and rebuild. The step line says "That counts as the
responder's vote" rather than "its author's vote", because in the product a posting counts as the vote of
the person who runs the agent (`libs/warroom-ui/src/governance/story.ts:169`, "Posting it counts as X's
vote"), and an agent has no vote of its own. The stills are of 2026-09-29: the live strip now reads "Needs 1
more person other than ..." (`libs/warroom-ui/src/governance/itemView.ts:95` and its tests), so a new take
will show that wording.

## How to rebuild and check

```
cd specs/20261006-landing-review/ad-test/creatives/tools
python3 build.py          # templates/*.html -> ../*.html (needs ffmpeg and the recordings in ~/.landfall-demo/out)
node render.mjs           # ../*.html -> ../*.png, 1200x1200 or 1200x627, deviceScaleFactor 1
swift check.swift ../*.png
```

- `build.py` fails on an em or en dash in a template. It caches extracted frames in
  `~/.landfall-demo/cache/ad-frames`.
- `render.mjs` fails, and writes no PNG, when a page asks the network for anything, a font face does not load,
  the visible text holds an em or en dash, anything spills past the canvas, or the band crowds the copy or the
  strip.
- `check.swift` reads every PNG back with macOS Vision OCR and fails on a handle, a `-dev` or production
  host, a join link, an email address, a money amount, the credit tip, price or plan words, "replaces", an old
  feature name, or Cursor. Run against a raw frame it flags the handles, the `api-dev` link and Grandbo, so it
  does see them.

Files in `tools/`: `build.py`, `render.mjs`, `check.swift`, `slidekit-ad.css` (the 1:1 and 1.91:1 variant
of `demos/video-playbook/kit/slidekit.css`, same tokens), `templates/`, and `fonts/` (IBM Plex Sans and Mono,
Silkscreen, Press Start 2P, latin subsets from Google Fonts, all under the SIL Open Font License).

## Where this departs from the plan, and why

- **C's admitted still is bp3 22:07:19.8, not bj3 22:09:00.4 to 22:09:09.4.** The plan names a frame from the
  other account's browser; the bp3 frame seven seconds after the staged one shows the same finding's story
  through "Reached the agents", so the pair is one finding, before and after.
- **Role chips say "the IC" and "origin owner", not "the commander".** A chip has to fit the handle it
  covers (see the crop checklist); every legend spells IC out.
- **The disclosure is longer than the plan's** (see What is on each image): it adds the playbook's own
  end-card sentence for this footage.

- **B's terminal stills are stacked, not side by side.** Side by side, each 2232 px frame would be about 540 px
  wide, about a quarter of its size, and its text would be about 7 px. Stacked, each is at 0.47 and its text
  is about 14 px.
- **The 1:1 slidekit variant lives here** (`tools/slidekit-ad.css`), because `demos/video-playbook/kit/` is
  outside this package.
- **The 1200x627 variants** keep the headline, the band and the strip, and drop the illustration (and B's
  stat): at that height the stills would otherwise fall below a legible size.
- **C's illustration** says "summarize the thread" where the v02 slide says "summarize #inc-checkout", so the
  prompt fits its card on one line.
