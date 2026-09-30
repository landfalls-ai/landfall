export const meta = {
  name: 'video-final-verification',
  description: 'Re-score every final video with two fresh evaluators; fix failures in place and re-score, up to three rounds',
  phases: [
    { title: 'Verify', detail: 'two independent evaluators score every video' },
    { title: 'Fix', detail: 'targeted fixes, written back to each video file' },
  ],
}

// args: { dir: '<folder of <id>.json entries>', ids: ['v01-...', ...], series: 'feature' | 'wiifm', extraCriteria?: string }
const REPO = '/Users/pickjonathan/WorkSpace/landfall'
const H = '/Users/pickjonathan/.landfall-demo'
const DIR = args.dir
const IDS = args.ids
const files = (ids) => ids.map((id) => `${DIR}/${id}.json`).join('\n')

const SOURCES = `
SOURCES: ${REPO}/pitch/README.md; ${REPO}/pitch/text/2026-09-28-investor-deck.md; ${REPO}/pitch/text/2026-09-28-investor-qa.md; ${REPO}/pitch/text/2026-09-27-strategy-review.md;
${REPO}/CLAUDE.md; ${REPO}/demos/recording/FIXES.md; ${REPO}/demos/recording/README.md; the manager connector in ${REPO}/libs/mcp-gateway/src (tools.ts, brief.ts);
footage map: ${REPO}/demos/recording/cuts/cut3-narrated/make_plan3.py and ${REPO}/demos/recording/cuts/cut4-core-concepts/make_plan4.py (SCENES, CROP), event log ${H}/take2/take2-events.txt (take 2, room Landfall 166, 2026-09-29 09:43 to 10:17 UTC; streams bj, bp, claude, codex, shell; clips mem and voice in seconds), slides in ${H}/cuts/cut4/img (open the PNG when a video depends on what a slide shows).
`
const RULES = `
RULES: shared context layer for live incidents, never an AI SRE, security product or pager; complementary to AI SREs. Centred on incident fragmentation (channels first, then private harness sessions) and consolidation into one room with one admitted context. Never "replaces"; no Slack inbound, no Zoom/Meet; Slack and Teams outbound only, off by default. Suggest only: a person applies fixes outside Landfall. Gate: agents vote too, humans carry more weight, a human override always wins; do not claim Beacon's own findings are staged. Only Claude Code and Codex have joined a live room; room news on the next prompt is true for Claude Code and Codex hooks only. The manager connector is read-only and not yet recorded (show it as an Illustration or a clearly specified new recording; voice comes from the manager's own AI app). No recording or transcription claims for voice in the war room. Memory only after a person accepts; later-incident use is an Illustration. Postmortem headline and root cause from admitted findings only. Only sourced stats; "thirty to sixty sessions" is forbidden; the field story is never named. Disclosure on every video. Plain spoken English, no em dashes or hype. 16:9, nothing over the bottom of the frame, about 2.4 words per second.
`
const EVAL_SCHEMA = {
  type: 'object',
  properties: {
    videos: { type: 'array', items: { type: 'object', properties: {
      videoId: { type: 'string' }, aligned: { type: 'number' }, differentiatorVsAISRE: { type: 'number' }, efficient: { type: 'number' },
      clearExplanation: { type: 'number' }, clearMarketing: { type: 'number' }, clearDemo: { type: 'number' },
      truthful: { type: 'boolean' }, overclaims: { type: 'array', items: { type: 'string' } },
      requiredFixes: { type: 'array', items: { type: 'string' } }, pass: { type: 'boolean' } },
      required: ['videoId', 'aligned', 'differentiatorVsAISRE', 'efficient', 'clearExplanation', 'clearMarketing', 'clearDemo', 'truthful', 'overclaims', 'requiredFixes', 'pass'] } },
    seriesVerdict: { type: 'string' },
  },
  required: ['videos', 'seriesVerdict'],
}
const FIX_SCHEMA = {
  type: 'object',
  properties: { id: { type: 'string' }, written: { type: 'boolean' }, changes: { type: 'array', items: { type: 'string' } } },
  required: ['id', 'written', 'changes'],
}
const EVALUATORS = [
  'You are a product marketing lead for developer and operations tools who has read the Landfall investor deck and Q&A, seeing these videos for the first time.',
  'You are a skeptical technical diligence reviewer who has read CLAUDE.md, FIXES.md, the Q&A and the code, seeing these videos for the first time. Be strict: verify claims and footage spans yourself; do not trust the entries\' own alignment notes.',
]

const evaluate = (ids, round) => parallel(EVALUATORS.map((p, i) => () => agent(`${p}
${SOURCES}
${RULES}
The operator's criteria: aligned with the project and market information; efficient; a clear explanation, clear marketing and a clear demo; spot on the differentiators from existing AI SREs; centred on incident fragmentation and how Landfall consolidates it.${args.extraCriteria ? ' ' + args.extraCriteria : ''}
Read each video entry (JSON: scenes with timing, source footage, narration and on-screen text; the transcript; must-not-say; production notes) from these files:
${files(ids)}
Score each video 1-5 per dimension. pass = every score >= 4 AND truthful. Required fixes must be concrete replacement text or a concrete change. Do not invent problems: if a video is ready, pass it. Use the entry's id as videoId.`,
  { label: `verify:r${round}:${i ? 'diligence' : 'marketing'}`, phase: 'Verify', schema: EVAL_SCHEMA }))).then((r) => r.filter(Boolean))

const fix = (id, notes, round) => agent(`You are making the final fixes to ONE planned Landfall marketing video. Its entry is the JSON file ${DIR}/${id}.json. Two fresh evaluators found the problems below.
Read the file, fix every problem, keep everything that works, keep the video's single job and runtime, re-verify any footage span you change against the cut plans and the event log, update the transcript and wordCount to match the scenes, and WRITE the full revised entry back to the same file (same JSON fields, valid JSON). Then report what you changed.
${SOURCES}
${RULES}
EVALUATOR FINDINGS (all must-fix): ${JSON.stringify(notes)}`, { label: `fix:r${round}:${id}`, phase: 'Fix', schema: FIX_SCHEMA })

const history = []
// args.pendingFixes: {id: [finding, ...]} left by a previous run's last round; applied before scoring.
if (args.pendingFixes) {
  phase('Fix')
  const pre = await parallel(Object.entries(args.pendingFixes).map(([id, notes]) => () => fix(id, notes, 0)))
  history.push({ round: 0, fixes: pre.filter(Boolean), failing: Object.keys(args.pendingFixes), evaluations: [] })
}
for (let round = 1; round <= 3; round++) {
  phase('Verify')
  const ev = await evaluate(IDS, round)
  const byId = {}
  for (const e of ev) for (const v of e.videos) (byId[v.videoId] ||= []).push(v)
  const failing = IDS.filter((id) => (byId[id] || []).length < EVALUATORS.length || (byId[id] || []).some((v) => !v.pass))
  history.push({ round, evaluations: ev, failing })
  log(`round ${round}: ${IDS.length - failing.length}/${IDS.length} pass both evaluators${failing.length ? '; failing ' + failing.join(', ') : ''}`)
  if (!failing.length || round === 3) break
  phase('Fix')
  const fixes = await parallel(failing.map((id) => () => fix(id,
    (byId[id] || []).flatMap((v) => [...v.overclaims.map((o) => 'overclaim: ' + o), ...v.requiredFixes]), round)))
  history[history.length - 1].fixes = fixes.filter(Boolean)
}
return { series: args.series, dir: DIR, history, finalPass: history[history.length - 1].failing.length === 0, stillFailing: history[history.length - 1].failing }
