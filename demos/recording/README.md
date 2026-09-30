# Recording a Landfall demo

How to record a real, multi-person incident on app.landfalls.ai and cut it into a customer video: two
people in their own browsers, each driving their own agent in a real terminal (Jhonny with Claude Code,
pickjonathan with Codex), Beacon in the room, and a simulated outage with live data on the hosted
sandbox. Every browser and every terminal is recorded separately on one wall clock, then composed.

This is the process used for the 2026-09-29 demo. Its outputs:
- `~/Movies/landfall-demo-2026-09-29.mp4`: 2:40, four screens at once.
- `~/Desktop/landfall-demo-narrated-2026-09-29.mp4`: 7:52, narrated.
- `~/Desktop/landfall-core-concepts-2026-09-29.mp4`: 4:27, the pitch story and the core features.

Read these alongside this guide:
- [TAKE-SCRIPT.md](TAKE-SCRIPT.md): the approved 49-shot script, one line per seat.
- [FIXES.md](FIXES.md): every bug the recordings surfaced, what it looked like in the room, and its PR.
  Read it before a take: most room problems on camera look like something else.

## The rules (operator directives)

- **Customer-facing.** Show what a customer buys, not internals. Never show a demo banner, a scenario's
  fix instructions, a path, or the Overview's "Guided demo in progress" card.
- **A human types every instruction; agents never act on their own.** The operator does not type. The
  director (a Claude session) types each person's approved prompts at human pace. Disclose that on a
  card, and never claim the typing is live or unscripted. Synthesized voices are disclosed the same way.
- **Record everything separately.** Each browser and each terminal is its own recording, composed later.
- **Full screen.** A browser at 1800x1169 CSS px (this MacBook's full screen), recorded at 2880x1870. A
  small window squashes the canvas and the widgets. (The 1280x720 take was thrown away for this.)
- **Slow enough to follow, and nothing covering the bottom of the frame.** After seeing the 2:40 cut the
  operator asked for slower, narrated cuts with bigger screens. Captions sit top-left, the speed tag
  top-right, and crops are tight.
- **No em dashes or other AI-tell symbols** in anything on screen or in the narration script.
- **Identity.** Commits and PRs as `Jhonny <jhonny@landfalls.ai>` (CLAUDE.md). Production is the AWS
  environment named `dev` (api.landfalls.ai); never type a password or create an account there. The
  browser profiles hold sessions the operator signed in by hand.

## Layout

```text
demos/recording/            the tools (this repo, versioned)
  seats.sh                  prepare, start, stop and check every recording seat
  ptyserve.py, ptydrive.py  one recorded terminal behind an HTTP API (asciicast + pyte screen model)
  browser_rec.mjs           one recorded Chrome behind an HTTP API (screencast to H.264, wall-clock frames)
  take_reset.sh             fresh sandbox + seed, before a take
  render_xterm.mjs          a cast rendered to MP4 on wall time
  compose.py                every stream on one clock -> one film (layouts, crops, overlays, slides, voice)
  captions.mjs              caption art, slides and cards as PNGs (this ffmpeg has no drawtext)
  voice/                    Kokoro narration, the two-person dialogue, mic-loop sync
  cuts/                     the three cut plans from 2026-09-29 (examples to copy)
  tests/                    the tools' own tests
  assets/web-edge-runbook.md the runbook Jhonny pins to the room
~/.landfall-demo/           state (LANDFALL_DEMO_HOME), never in the repo
  .venv/ tts/ xt/           python for the seats, Kokoro, xterm.js
  profiles/{jhonny,pickjonathan}   signed-in Chrome profiles (live sessions: private)
  home2/.config/landfall/   pickjonathan's landfall CLI credentials (Jhonny's are ~/.config/landfall)
  seats/ run/               generated seat configs; pid and port files and seat logs
  out/casts/ out/browser/   raw recordings: .cast + .meta.json, .mp4 + .meta.json
  cuts/cut2 cut3 cut4 vo/   each cut's images, narration cache, plan and film
~/demo/jhonny, ~/demo/pickjonathan   the agents' working directories (the runbook lives in jhonny/runbooks)
/tmp/lfj /tmp/lfp /tmp/lfd  each seat's landfall runtime (daemon socket, room state); recreated by prepare
```

Ports: 7801 Claude, 7802 Codex, 7803 pickjonathan's shell, 7804 simulation feed, 7811 Jhonny's browser,
7812 pickjonathan's browser. Every seat API refuses requests with an Origin or `Sec-Fetch-*` header, so no
web page can reach them.

## Setup (once per machine)

1. `demos/recording/setup.sh` builds `~/.landfall-demo`: the seat venv (pyte), xterm.js, and the Kokoro
   venv (about 900 MB). It then checks the prerequisites: ffmpeg, node, claude, codex, landfall, aws,
   Homebrew's espeak-ng, Google Chrome, and `@playwright/test` in a checkout.
2. `demos/recording/seats.sh prepare` writes the seat configs:
   - Claude's settings, with Landfall hooks and status line, MCP only, shell and edit tools denied;
   - Claude's MCP config;
   - the Codex landfall shim, which pins pickjonathan's dirs;
   - the shell seat's sandbox AWS config.
3. Identities (the operator does these by hand):
   - Jhonny's landfall CLI is `~/.config/landfall`, shared with the operator on purpose.
   - pickjonathan's is `XDG_CONFIG_HOME=~/.landfall-demo/home2/.config landfall login`.
   - `seats.sh creds` shows each token's expiry without printing it. Refresh before a take: an expired
     token mid-take cannot be fixed on camera.
4. Browser profiles: `seats.sh start bj` (headed), sign in to app.landfalls.ai by hand, then `seats.sh stop
   bj`. Same for `bp`. The profile keeps the session. The recorder never types a password.
5. Check the tools: `python3 tests/test_seats.py`, `python3 tests/test_browser_ext.py`,
   `python3 tests/test_render_wallclock.py`, and `~/.landfall-demo/.venv/bin/python tests/test_ptyserve.py`
   (that one imports pyte). All four passed on 2026-09-29 after the move into the repo.

## The incident: web-edge-demo on the hosted sandbox

`libs/simulation`'s `web-edge-demo` (#2283) runs from this Mac against the hosted sandbox beside
production: `AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai`, keys `test`/`test`, region `us-east-1`.

- **Story.** Healthy for an hour. At seed minus 18 minutes, v2.3.1 is canaried to eu-west-1 (origin-1
  and -2). It reads `production.env` with `DB_POOL_MAX=0`, so checkout crash-loops on "pool size 0".
  The deploy gate passes on the global 5xx (2.9%). At minus 12 minutes the full rollout pauses at 2 of 6
  healthy hosts: global 5xx about 6.2%, eu-west-1 about 12.4%.
  - Red herring: a marketing-site deploy with a CloudFront invalidation in the same minute.
  - Red herring: an eu-west-1 edge warning whose upstreams are the canary hosts.
  - Side finding: the config bucket is world-readable and versioned, and the previous file had 20.
- **Commands** (from the repo root, with the sandbox env): `pnpm nx run simulation:web-edge-demo:seed`,
  `:live` (the feed, a recorded seat: `seats.sh start sim`), `:status` (prints the answer, off camera
  only), `:reset` (restores the fault for another take).
- **The fix is real.** Live mode holds the fault every 15 s until a real S3 upload of `production.env`
  with `DB_POOL_MAX > 0` (checked every tick), a control file, or SIGUSR1/SIGUSR2. It then restarts the
  four broken hosts one at a time over about 3 minutes, eu-west-1 last.
- **Queryable data:** CloudFront 5xx per region and Global, ALB healthy hosts, checkout pool errors and
  restarts per host, and deploy counts. Log groups: `/landfall/deployments/web-edge`,
  `/landfall/deployments/marketing-site`, `/landfall/services/checkout`, `/landfall/cloudfront/E123ABC`,
  `/landfall/alb/web-edge`.
- **Sandbox caveats:**
  - LocalStack ignores CloudWatch Logs `filterPattern`, so agents read whole groups.
  - CloudWatch data cannot be deleted. `take_reset.sh` recreates the LocalStack container (over SSM) and
    reseeds.
  - Chart start times should be minute-aligned.
- **The org's sandbox connection.** An AWS connection `web-edge` ("web-edge (us-east-1)") points at the
  sandbox and is deliberately kept. Room 166's widgets re-read through it, so removing it breaks that
  room's canvas. With two AWS connections, every read must name the connection; the prompts say "web-edge
  connection" for that reason.

## Running a take

Take 2 (2026-09-29, 09:43:25 to 10:16:57 UTC, room Landfall 166) is the reference run. The times below
are from it.

### Before the take (about 10 minutes, off camera)

1. **Know what is deployed.** Don't record while `deploy-aws-dev` runs: each deploy restarts
   realtime-gateway and the core services. Check the Actions tab.
2. **Tokens and versions.**
   - `seats.sh creds`. Refresh anything that could expire during the take (`node refresh_cli_token.mjs`,
     and again with `XDG_CONFIG_HOME=$H/home2/.config` for pickjonathan). Never refresh mid-take: it
     rotates the token the running agent's landfall holds.
   - `landfall --version` must match the repo's CLI pin (v0.8.15 on 2026-09-29).
   - Check the Codex quota.
3. **Org setting for the take.** Turn off "Admins may admit items directly" (Settings, Governance; API:
   `PATCH /o/landfall/governance-settings {"adminAdmitEnabled": false}`). Then an admission needs the
   second person's vote, and no admin override shows on Jhonny's cards. Restore it after approval.
4. **Clear the previous take** (re-takes only):
   - `seats.sh stop` everything.
   - Stop each seat's landfall daemon by PID: `lsof -t /tmp/lf{j,p}/landfall/daemon.sock`, then kill only
     the PIDs whose command is `landfall daemon`.
   - Empty `rooms` in `/tmp/lf{j,p}/landfall/daemon/state.json` and remove
     `/tmp/lf{j,p}/landfall/*/status-cache.json`.
   - If the previous take's org-memory fact would show up as already remembered, soft-delete it
     (`DELETE /o/landfall/memory/<id>`), with the operator's OK.
5. **Fresh incident data.** Run `take_reset.sh`. It stops the sim seat, recreates the sandbox's LocalStack
   container over SSM, waits for CloudWatch, seeds, and prints the status. **Note the canary minute it
   prints** (09:23 on take 2): every time in TAKE-SCRIPT.md is written against 08:35, so shift them all by
   the difference.
6. **Start the seats:**
   ```sh
   seats.sh start sim && VIEWPORT=1800x1169 BROWSER_ARGS="--video 2880x1870" seats.sh start claude codex shell bj bp
   ```
   Terminal seats record their casts from launch. Browsers record only after `/record/start`.
7. **Prepare the pages.** Send both browsers to `https://app.landfalls.ai/o/landfall` (`/goto`), expand
   the sidebar, and confirm the viewport and UTC with a `/run`. Take one `/screenshot` each and look at
   them.
8. **Roll.** `curl -X POST localhost:7811/record/start` and the same on 7812. Then post
   `{"label":"take N start"}` to `/marker` on 7801 to 7804.

### Driving the shots

- **A terminal prompt.** Post `/marker {"label":"shot N"}` to the seat, then run
  `say.sh <port> "<prompt>"`. It types at human pace, then waits until the seat is idle with its prompt
  showing: `^❯` for Claude, `^›` for Codex (busy is `esc to interrupt|Working`), `%` for the shell. The
  script's paired shots (13/14, 15/16, 20/21, 26/27) run in parallel, the second started 6 s after the
  first.
- **A browser action** is a Playwright function run in the live page:
  `curl -X POST localhost:7811/run -H 'content-type: application/json' -d @shots/sNN.json` (take 2's
  final versions are in `shots/`). Typing into the composer can go through `/type`, with selector
  `textarea[placeholder^="Tell the room"]` and `"enter": true`.
- **Declare (shot 2)** runs from Jhonny's Overview. Its dialog takes the title, `SEV2 · Major` and the
  description. Read the incident id from the page URL (`incident=`).
- **pickjonathan opens the room by URL:** `/goto https://app.landfalls.ai/?warroom=1&slug=landfall&incident=<id>`.
  The Overview does not list the new room, and a room's `/o/.../incidents/<id>` URL shows a demo banner.
- **Share links (shots 3/4 and 9/10).** `shots/s03.json` opens Share, then Share with agent, reads the
  link from the dialog's input, clicks Copy link for the camera, and closes. Write the link to a file,
  then `say.sh 7801 "$(cat link.txt)"`. Never print it; blur the code in the edit.
- **Dialogs.** `/wait_idle` returns 409 with the dialog's text as soon as a modal settles (permission,
  trust, approval). Answer it with `/keys`. Codex's "Approaching rate limits. Switch to ...?" took
  `{"keys":"3"}` (keep the current model, do not ask again), then `{"keys":"enter"}`.
- **Pacing.** These limits decide the timing more than the script does:
  - Wait 10 to 20 s after any page load before an agent call or a send. Wait 20 s after pickjonathan's
    page load before Codex joins; take 1's `get_brief` got a 429 there.
  - Run heavy agent reads one at a time: the sandbox allows 20 requests per 10 s.
  - After the fix upload, give the recovery 3 minutes on the wall.
- **Marking time.** Only terminal seats take markers. Browser shots were aligned afterwards from the
  room's events (`room_events.py <incident> --since <UTC>`), so keep a line per shot with its UTC time as
  you go. The edit is built from those times.

### What take 2 changed from the script

These changes keep the script honest against the product as it is:
- **Shot 8:** the map card was dragged, because Beacon built a map that time.
- **Shot 15:** re-asked ("try the edge log again") after a sandbox 429. After that, shots 17 and 18 ran
  one at a time.
- **Shots 22 and 24:** went through the Context tab.
- **Shot 31:** skipped "Compact", to keep the full-screen look.
- **Shot 33:** the prompt gained ", web-edge account".
- **Shots 41 and 42:** skipped, because Beacon raised no hypothesis that time, so the postmortem's root
  cause stayed empty.
- **Shot 46:** "Export to file" was not clicked.
- **Shot 47:** accepted one fact and rejected the other, with no edit (see FIXES.md).
- **Shots 48 and 49** (the coda) were not run.
- **Codex's quota ran out right after shot 34's suggestion was shared.** No later shot needed Codex, and
  the limit line was cut in the edit.

### After the last shot

- Stop the browser recordings with `/record/stop` on 7811 and 7812, then `seats.sh stop claude codex shell sim`.
- Videos land in `$H/out/browser/<person>-<ISO time>.mp4` with a `.meta.json` carrying `start_epoch_ms`.
  Casts land in `$H/out/casts/<seat>-<local time>-NN.cast`, with `.meta.json` and a typist log.
- Render the casts on wall time before cutting. compose does this itself, and caches the result next to
  each cast.

### Reading the room from a script

`python3 room_events.py <incident id> --since 2026-09-29T09:43:00 --type 'agent\.|chat'` reads the room's
timeline through Jhonny's signed-in browser seat, so it works with an expired CLI token.

## Editing

The editor is `compose.py`, driven by a plan JSON that a per-cut Python script writes. Start from the
closest example in `cuts/` and copy it.

- **One clock.** Every stream carries the epoch of its first frame: a cast's `x_start_epoch_ms`, and a
  browser video's `.meta.json` `start_epoch_ms`. compose pads each stream by its start minus T0, so a
  segment's `from`/`to` are seconds on one shared timeline. Casts are rendered on wall time by
  `render_xterm.mjs --wallclock` (cached next to the cast; the sidecar records the argv). A compressed
  render is refused, because its seconds are not wall seconds.
- **Layouts:**
  - `full:<id>`: one stream in the frame.
  - `zoom:<id>` + `crop [x,y,w,h]`: a 16:9 crop in the stream's own pixels; browser frames are
    2880x1870 and terminal renders 2232x1352.
  - `quad` (with a caption strip) and `quadfull` (edge to edge, with the plan's `pane_crop` per stream):
    the four screens. `quad:<id>` outlines the active pane.
  - `grid`, `focus`.
- **Segment keys:**
  - `speed`: a sped-up segment gets a speed tag.
  - `hold`: freeze the last frame.
  - `overlays`: full-frame PNGs, optionally `{path, from, to}` for a window.
  - `caption` + `caption_secs`.
  - `still` + `dur`: a slide with no stream.
- **Voice:** the plan's `voice` list, `[{at, path, gain?}]`, is laid on the finished video and mixed:
  `amix`, then `loudnorm -16 LUFS`, AAC 160k. The 2026-09-29 cuts measure -16.1 LUFS, peak -1.4 dBFS.
- **Captions and slides** (`captions.mjs spec.json outdir`), by kind:
  - `tag`: a top-left chapter tag. `tagc` is the same, centred for a quad.
  - `speed`, `note`: top right.
  - `callout`: a pointer label.
  - `labels`: pane names.
  - `card`, `phone`: full-frame title and end cards, and the manager-phone illustration.
  - `html`: a full slide document.
  - `strip`, `badge`, `chapter`: the older bottom captions. Do not use them; the operator vetoed anything
    covering the bottom of the frame.
- **Narration** (`voice/say_kokoro.py <voice> <out.wav> <text>`, run with `~/.landfall-demo/tts`):
  - Voices: `af_heart` narrates, `am_michael` is Jhonny, `am_fenrir` is pickjonathan.
  - The cut scripts cache each line by voice, speed and text. `fit()` then slows a scene's footage toward
    1x or holds its last frame to match the line, and speeds it up when the footage runs more than 3 s
    past the narration.
- **Choosing crops.** `cuts/cut4-core-concepts/probe.py '[["bj","09:45:55",[330,150,1540,866]], ...]'
  sheet.png` renders one frame per stream, UTC time and crop into a contact sheet. Check every scene's
  middle frame after a render. On 2026-09-29 that caught the postmortem scene showing the Status tab,
  and an info panel showing a card stuck on "building".
- **A cut, end to end** (cut4 as the example; H=~/.landfall-demo, T=demos/recording):
  ```sh
  mkdir -p $H/cuts/cut4 && cd $H/cuts/cut4
  python3 $T/cuts/cut4-core-concepts/slides4.py && node $T/captions.mjs slides.json img   # slides
  python3 $T/cuts/cut4-core-concepts/make_plan4.py      # narration, fit, caps.json, plan.json
  node $T/captions.mjs caps.json img                    # tags, cards, callouts
  python3 $T/compose.py plan.json                       # the film (about 90 s on this Mac), + voice, + poster
  ```
  A 720p copy for sending: `ffmpeg -i in.mp4 -vf scale=1280:720 -crf 26 -c:a aac -b:a 128k out.mp4`.
  File uploads to the operator's phone timed out at 30 s even at 9 MB; leave the file on the Desktop and
  say where it is.

## Silence (operator directive, 2026-09-30)

Recordings must make no sound on this Mac. `browser_rec.mjs` launches every recorder with `--mute-audio` (nothing
plays through the speakers) and a silent file as its microphone (`~/.landfall-demo/vo/silence-48k.wav`), never the
real mic and never Chrome's beeping test device. A voice take passes `--fake-mic-file <spoken English wav>`; the
audio then travels only inside the room's voice call, and the edit lays the same file under the clip. Stop voice
seats the moment the take ends: Chrome loops the file for as long as the page is open. Narration is synthesized
to files and never played; check renders from frames and `ffprobe`, not by listening.

## Voice in the room

The room's voice conversation runs on LiveKit (the `/rtc` route on the API domain). Everyone joins on
page load with the mic on. Whoever LiveKit hears lights up with a ring on their avatar in the room bar,
about 1.3 s behind the audio. The screencast has no audio, so the edit lays the dialogue under the clip.

1. Write the exchange as `dialog.json` (see `voice/make_dialog.py` for the shape; `voice/example-timeline.json`
   is the 2026-09-29 one) and build it with the Kokoro venv:
   `$H/tts/bin/python voice/make_dialog.py dialog.json $H/vo/dialog`. You get one mic file per person
   (only their lines, silence elsewhere, the same length) and `dialog-mix.wav` for the edit.
2. Start each browser with its own mic file:
   `VIEWPORT=1800x1169 BROWSER_ARGS="--video 2880x1870 --fake-mic-file $H/vo/dialog/mic-jhonny.wav" seats.sh start bj`
   (the same with `mic-pickjonathan.wav` for `bp`). Chrome loops the file as the microphone.
3. Open the room in both browsers, start both recordings, then run `python3 voice/sync_mics.py sync
   --period <timeline total>`. Chrome starts a file at capture time, so two pages drift apart. The script
   reloads one page and holds the other page's capture to the same point in the loop (35 ms apart on
   2026-09-29). `sync_mics.py sample` prints who is lit against the loop phase in both browsers.
4. If a page shows "Join the voice conversation" after loading, its voice token POST was refused by the
   edge (429) and not retried. Wait 15 s and reload it, or click Join.
5. Autoplay is blocked without a click ("could not playback audio"). The browsers do not hear each other,
   which does not matter: speaker detection is on the server.

## Short videos from the playbook

`build_video.py <edl.json> [--draft] [--out dir]` builds one short video from an edit decision list (see
`demos/video-playbook/kit/EDL.md`): it cuts each footage span into its own clip (so takes recorded hours
apart never share one padded clock), renders slides and overlays, synthesizes the narration with Kokoro, holds
segments for their lines, and composes. Slides use `demos/video-playbook/kit/slidekit.css` (Storm to Shore).

Every playbook video's EDL and slides are kept in `demos/video-playbook/cuts/<id>/`. Rebuild one in place with
`python3 build_video.py ../video-playbook/cuts/<id>/edl.json --out ~/.landfall-demo/final/<feature|wiifm>`
(`--draft` first for a fast check). The footage it reads stays out of the repo, in `~/.landfall-demo`: the
stream ids are the `STREAMS` table at the top of `build_video.py`, and `takes/take3-footage.md` maps
take 3, room 166's ledger walk and the manager connector answers by UTC time. The shared opening and closing
slides come from `demos/video-playbook/kit/common_slides.py`. Check a render from frames and `ffprobe`, never
by playing it (Silence, above). The whole pipeline that planned, checked and cut the series is
`demos/video-playbook/PIPELINE.md`.

## The manager connector, from a script

`manager_connect.py start --resource https://api-dev.landfalls.ai/o/landfall/mcp` registers a local client with
the connector's own OAuth (dynamic registration, PKCE) and waits. Open the authorize URL it writes in a recorder
browser that is signed in on app.landfalls.ai (the consent page on dev.landfalls.ai asks to sign in; the same
page on app.landfalls.ai does not), check the read-only scope and click Approve. The token and an MCP config
land in `~/.landfall-demo/manager/`. Ask with `claude -p "..." --mcp-config ~/.landfall-demo/manager/mcp.json
--strict-mcp-config --allowedTools "mcp__landfall__*" --output-format stream-json --verbose`, and save the
trace. Run `manager_connect.py revoke` when done. Known issue: the brief and memory search fail on UUID-shaped
text (FIXES.md).

## After the take

- `seats.sh stop` (or `stop_all.sh`) sends `/quit` to each seat, which finalises casts and videos, then
  TERM. It never matches processes by name.
- Before approval, keep everything. After the operator approves:
  - restore any org setting changed for the take (`adminAdmitEnabled`, under Settings, Governance);
  - decide about the take's org-memory facts;
  - leave the `web-edge` connection and the profiles unless told otherwise.
- Record what happened in the take's memory note: file names, start epochs, shot markers, and anything
  still owed.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| "Failed to fetch", a card that cannot open, a message that vanished | The edge's 429 (FIXES.md). Wait 15 to 20 s after any page load before an agent call or a send; never reload both browsers together; run heavy agent reads one at a time. |
| An agent's read fails with throttling | The sandbox's 20 per 10 s. Ask again ("try the edge log again"); keep reads sequential. |
| Codex shows "Approaching rate limits" | `/keys {"keys":"3"}` (keep the current model, do not ask again), then Enter. Check the Codex quota before a take: on 2026-09-29 it ran out mid-take (reset 2026-10-28). |
| Codex shares something nobody asked for | CLI older than v0.8.15. Restart the seats on the pinned CLI. |
| Claude Code shows surveys, update notes or suggestions | The Claude seat sets CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY, DISABLE_AUTOUPDATER, DISABLE_UPDATES, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false and CLAUDE_CODE_DISABLE_AGENT_VIEW; start it through seats.sh. |
| Terminals and the room disagree about the time | Every seat runs with TZ=UTC, and browser_rec defaults to `--tz UTC`. The incident's clock is UTC. |
| A re-take room shows the old room's news | With the seats stopped, clear each seat's room state: `/tmp/lf{j,p}/landfall/daemon/state.json` and `/tmp/lf{j,p}/landfall/<workspace key>/status-cache.json`. |
| A room URL lands on the Overview with a "Guided demo" card | Open rooms with `https://app.landfalls.ai/?warroom=1&slug=landfall&incident=<id>`. |
| The postmortem says "No root cause established yet" | No hypothesis was admitted. When Beacon raises one, shots 41 and 42 (both people vote for it) make it the root cause. In take 2 Beacon raised none. |
| A memory card's Edit field is 21 px tall | Open gap (FIXES.md). Accept or Reject instead. |
| `seats.sh start` says a port is busy | Something else listens there. Find it with `lsof -nP -iTCP:<port>` and stop it by PID, never by name (other sessions run dev servers on this Mac). |
