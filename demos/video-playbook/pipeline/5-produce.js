export const meta = {
  name: 'playbook-produce',
  description: 'Produce every playbook video from its entry: slides, EDL, drafts checked by frame, final render, then an independent QA pass',
  phases: [
    { title: 'Produce', detail: 'one producer per video: slides + EDL, draft renders checked frame by frame, final render' },
    { title: 'QA', detail: 'an independent reviewer per video: frames, text, timing, disclosure, privacy; fixes and re-renders' },
  ],
}

// args: { videos: [{ id, file, series }] }
const REPO = '/Users/pickjonathan/WorkSpace/landfall'
const H = '/Users/pickjonathan/.landfall-demo'
const TOOLS = `${REPO}/demos/recording`
const KIT = `${REPO}/demos/video-playbook/build`

const HOW = `
HOW TO BUILD (read ${KIT}/EDL.md first; it is the contract):
- Work in ${H}/cuts/series/<video id>/. Write slides/*.html (each links ${KIT}/slidekit.css by absolute path, body class "dark" or "light", 1920x1080) and edl.json.
- Shared slides already restyled for this series (Storm to Shore, with the release-gate copy fixes) are in ${H}/cuts/common/slides/: p1-shatter, p2-agents, p3-archaeology, p4-room, p5-next. Reference one by absolute path, or copy it into your slides/ and edit it there (for example to add an Illustration label). Their CSS is self-contained.
- Streams and their footage maps: the take 2 cut plans in ${TOOLS}/cuts/ (make_plan3.py, make_plan4.py SCENES and CROP), the take 2 event log ${H}/take2/take2-events.txt, and ${H}/take3/FOOTAGE.md for bj3, bp3, claude3, bj4, bp4, claude4, the room 166 Ledger walk, and the manager connector answers (${H}/manager/runs/*.jsonl; extract the final "result" text with python). Stream ids in the EDL: bj, bp, claude, codex, shell, mem, voice, bj3, bp3, claude3, bj4, bp4, claude4.
- To see a frame: seconds into the file = UTC minus the stream's start (bj 09:43:24.946, bp 09:43:24.998, bj3 22:02:22.634, bp3 22:02:22.686, bj4 22:27:36.629, bp4 22:27:36.674 on 2026-09-29; casts start at their .meta.json start_epoch_ms and are rendered at <cast>.wallclock.mp4). Then: ffmpeg -v error -ss <s> -i <video> -frames:v 1 -vf "crop=w:h:x:y,scale=960:-1" /tmp/<id>-f.png, and open the PNG.
- Draft: python3 ${TOOLS}/build_video.py <dir>/edl.json --draft --out <dir>/draft. Final: python3 ${TOOLS}/build_video.py <dir>/edl.json --out ${H}/final/<series>. Builds queue behind a lock; be patient.
- Check a render: ffmpeg -v error -ss <t> -i <mp4> -frames:v 1 -vf scale=960:-1 /tmp/<id>-r<t>.png for the middle of every segment, and open each PNG. Check the transcript file the builder writes next to the mp4.
SILENCE (operator directive): never play audio or video, never open a media player, never use the computer's speakers or microphone. Check everything from frames, text and ffprobe durations only.
`
const RULES = `
RULES:
- Follow the entry: its scenes, exact narration (the "vo" lines), on-screen text, sources, crops and disclosure. Where the entry names a source that does not exist (a recording still to make), use the entry's fallback, or an existing slide labelled Illustration. Never invent footage.
- Nothing covers the bottom of the frame: overlays stay above y = 900, except masks.
- Chapter tag top-left for the first 4.5 s of a scene; speed tags top-right (automatic at 1.5x and above).
- Blur every /j/ join code, email address, private path (~/demo...), personal chat title and account name that is not Jhonny or pickjonathan (mask it).
- Keep out of frame: the "Guided demo" banner, cards stuck on "building", Codex usage-limit and rate-limit lines, "Voice recording started" rows, the collapsed memory Edit fields, and any "simulated" label.
- On-screen text: plain English, no em dashes, no hype. The disclosure must appear (end card foot).
- Every claim must stay true: suggest only; do not say Beacon's findings are staged; the manager connector's brief and memory search are not shown working (they fail today); only Claude Code and Codex were in a live room.
`
const PROD_SCHEMA = { type: 'object', properties: {
  id: { type: 'string' }, held: { type: 'boolean' }, finalPath: { type: 'string' }, durationSec: { type: 'number' },
  drafts: { type: 'number' }, framesChecked: { type: 'number' }, fixes: { type: 'array', items: { type: 'string' } }, concerns: { type: 'array', items: { type: 'string' } } },
  required: ['id', 'held', 'finalPath', 'durationSec', 'drafts', 'framesChecked', 'fixes', 'concerns'] }
const QA_SCHEMA = { type: 'object', properties: {
  id: { type: 'string' }, pass: { type: 'boolean' }, rebuilt: { type: 'boolean' }, finalPath: { type: 'string' },
  problemsFound: { type: 'array', items: { type: 'string' } }, fixed: { type: 'array', items: { type: 'string' } }, remaining: { type: 'array', items: { type: 'string' } } },
  required: ['id', 'pass', 'rebuilt', 'finalPath', 'problemsFound', 'fixed', 'remaining'] }

const results = await pipeline(args.videos,
  (v) => agent(`You are the editor for ONE short Landfall marketing video. Produce it end to end from its playbook entry, the JSON file ${v.file}.
${HOW}
${RULES}
If the entry marks the video as held (a "held" flag, or its recordingNeeded says no published cut may exist yet), build it anyway as a pre-release cut: put "Pre-release cut. Not for publishing." in the end-card foot, and report held=true.
STEPS: 1) Read the entry and every source it names. 2) Write the slides and edl.json, with narration lines split by scene at the entry's words. 3) Draft build, then check the middle frame of every segment. Fix crops, overlay positions, text, timing and masks. Up to 3 drafts. 4) Final build to ${H}/final/${v.series}. 5) Report.`,
    { label: `produce:${v.id}`, phase: 'Produce', schema: PROD_SCHEMA }),
  (prod, v) => agent(`You are an independent QA reviewer for ONE finished Landfall marketing video. You did not make it. Its entry is ${v.file}, its build is ${H}/cuts/series/${v.id}/ (edl.json, slides, work/), and the producer reported: ${JSON.stringify(prod)}.
${HOW}
${RULES}
CHECK the final MP4 (${prod ? prod.finalPath : H + '/final/' + v.series + '/' + v.id + '.mp4'}): a frame every 2 s plus the middle of each segment. Check that it matches the entry's scenes, and that every text is readable and spelled right. Check for privacy leaks and for anything at the bottom of the frame. Check that the disclosure is present and the brand is consistent (Storm to Shore). The transcript file must match the entry's narration. ffprobe the duration. Look for silence gaps with ffmpeg silencedetect (-af silencedetect=n=-45dB:d=2.5 -f null -, output only, never play).
If anything is wrong, fix edl.json or the slides and rebuild the final with the builder (same --out), then check again. Report pass only if the final is right.`,
    { label: `qa:${v.id}`, phase: 'QA', schema: QA_SCHEMA }))
return { results }
