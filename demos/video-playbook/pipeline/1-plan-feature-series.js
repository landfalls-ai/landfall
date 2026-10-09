export const meta = {
  name: 'video-playbook',
  description: 'Plan short feature videos (scenes + transcripts) aligned to the investor set, review them on three lenses, revise, and re-evaluate',
  phases: [
    { title: 'Series', detail: 'choose the videos from the investor set and the footage map' },
    { title: 'Draft', detail: 'one agent per video: scenes, voiceover, on-screen text, footage references' },
    { title: 'Review', detail: 'market alignment, product truth and demo feasibility, clarity and marketing' },
    { title: 'Revise', detail: 'apply every finding per video' },
    { title: 'Evaluate', detail: 'two independent scorers on the operator\'s criteria' },
    { title: 'Fix', detail: 'one more pass for any video that still fails' },
  ],
}

const REPO = '/Users/pickjonathan/WorkSpace/landfall'
const H = '/Users/pickjonathan/.landfall-demo'
const MEM = '/Users/pickjonathan/.claude/projects/-Users-pickjonathan-WorkSpace-landfall/memory'

const SOURCES = `
SOURCES (read what your task needs; cite them by path plus slide id sN or question id Q###):
- Positioning and claim discipline: ${REPO}/pitch/README.md (read first), then
  ${REPO}/pitch/text/2026-09-28-investor-deck.md (15 core slides + appendices),
  ${REPO}/pitch/text/2026-09-28-investor-qa.md (148 answers; sections "The problem and the category", "How it works and what ships", "Competition and why Landfall wins"),
  ${REPO}/pitch/text/2026-09-27-strategy-review.md (sections "Application review" per-plane table, "Strategy: the six theses", "Key differentiators", "How to market it"),
  ${REPO}/pitch/text/2026-09-28-investor-materials-outcome.md, and memory ${MEM}/landfall-positioning.md.
- Brand: the Storm to Shore tokens in ${REPO}/apps/marketing/src/ds/tokens.css (navy/blue palette, IBM Plex Sans/Mono, Silkscreen for small labels).
- Product truth: ${REPO}/CLAUDE.md (top: shipped features), ${REPO}/demos/recording/FIXES.md (open gaps), ${REPO}/demos/recording/README.md.
- Recorded footage (all real, from production app.landfalls.ai, room "Landfall 166", a simulated checkout outage on a sandbox):
  take 2 on 2026-09-29 from 09:43 to 10:17 UTC, separate streams:
    bj = Jhonny's browser, bp = pickjonathan's browser (both 2880x1870 frames of an 1800x1169 viewport),
    claude = Jhonny's Claude Code terminal, codex = pickjonathan's Codex terminal, shell = pickjonathan's shell (terminal renders 2232x1352);
  mem = the organization memory page (Grandbo), a 15.4 s clip, times in seconds from 0;
  voice = a 26 s clip of both people talking in the room's voice conversation (synthesized voices played as microphones), times in seconds from 0 (the loop starts at 1.405 s; lines at loop 2.0-11.3 s Jhonny, 12.1-20.15 s pickjonathan).
  The exact scene spans, streams, crops and narration already cut are in ${REPO}/demos/recording/cuts/cut3-narrated/make_plan3.py (SCENES, CROP) and ${REPO}/demos/recording/cuts/cut4-core-concepts/make_plan4.py (SCENES, CROP, PANE_CROP).
  The room's full event log for take 2 (UTC times of every declared, joined, finding, vote, widget, fix, resolve event): ${H}/take2/take2-events.txt.
  The 49-shot script behind take 2: ${REPO}/demos/recording/TAKE-SCRIPT.md (times there are written against 08:35; take 2's canary was 09:23, so add 48 minutes), and README "What take 2 changed from the script".
  Existing slide images (1920x1080 PNG) in ${H}/cuts/cut4/img: p1-shatter (channels scattered), p2-agents (four private agent sessions), p3-archaeology (postmortem with gaps), p4-room (the loop: war room, timeline, postmortem, org memory), p5-next (next incident, labelled Illustration), phone (manager asks Claude on a phone, labelled Illustration), demo (disclosure card), end (end card).
  Delivered narration for reference: /Users/pickjonathan/Movies/landfall-core-concepts-script.md.
`

const RULES = `
NON-NEGOTIABLE RULES (from the investor set and the operator):
- Category: Landfall is the shared context layer for live incidents. Never call it an AI SRE, a security product, a pager, or "the best SRE tool". AI SREs hand over the first direction; Landfall is where many responders and every responder's own agent resolve the rest, together. It is complementary to AI SREs.
- The series centres on FRAGMENTATION during an incident (Slack, Teams, Zoom, DMs, and a private session in every responder's favorite harness) and how Landfall CONSOLIDATES it into one war room with one admitted context. State the pain channels-first, then harnesses.
- Never say or imply "replaces Slack/Teams/Zoom". Slack inbound does not exist (planned Jan 2027). There is no Zoom or Meet integration. Slack and Teams are outbound only and off per organization by default.
- Suggest only: Landfall never approves or executes a change. A person applies the fix outside Landfall and records it.
- The admission gate: findings are staged; agents vote too, humans carry more weight, a human override always wins; only admitted findings reach other agents' briefs, the postmortem headline and organization memory. Do NOT claim that Beacon's own findings are staged: at the current code they skip the gate (an open decision). Say "your agents' findings" or "every responder's findings".
- Harnesses: the CLI installs into six (Claude Code, Codex, Cursor, VS Code, Claude Desktop, Windsurf), but only Claude Code and Codex have joined a live room. Name those two when showing; "and other MCP agents" is allowed without claiming they were recorded.
- The manager connector (Claude or ChatGPT on a phone) is read-only apart from acknowledging an incident, and has NOT been recorded: show it only on the existing phone slide, labelled Illustration.
- Voice: people can talk in the room's voice conversation and the speaker lights up. No recording or transcription claims (off on production). The demo voices are synthesized and must be disclosed.
- Memory: proposed at resolve from admitted findings only, written only after a person accepts. Beacon checks memory before raising a hypothesis and cites what matched, but a later incident using it was not recorded: that part is the p5-next Illustration.
- Postmortem: the headline and root cause come from admitted findings only; the rest is a fold of the timeline. No narrative generation.
- Stats: use only sourced numbers from the deck (for example JetBrains 39% Claude Code at work; Gartner AI SRE 85% by 2029; incident.io about 8 people-hours per major incident at 250+ person companies). The "thirty to sixty private agent sessions" figure is derived arithmetic and must not be stated as fact. The field story is anonymized and never named.
- Disclosure: the outage is simulated on a sandbox, prompts were typed by a tool, voices are synthesized. Each video carries a small disclosure line (end card or note), never a claim that it is live or unscripted.
- Copy style: plain spoken English, short sentences, no em dashes or other AI-tell symbols, no hype words ("revolutionary", "seamless", "game-changing"), explain MCP in five words the first time ("the standard agents use to call tools").
- Format: 16:9, 1920x1080. Nothing covers the bottom of the frame: chapter tag top-left for the first 4.5 s, speed tag top-right. Bigger screens: use tight crops. Voiceover pace about 2.4 words per second (a 30 s video is about 70 words, 45 s about 105).
`

const SERIES_SCHEMA = {
  type: 'object',
  properties: {
    seriesTitle: { type: 'string' },
    seriesThesis: { type: 'string' },
    videos: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string', description: 'v01-kebab-name' },
      title: { type: 'string' },
      differentiator: { type: 'string' },
      fragmentationPain: { type: 'string' },
      consolidationAnswer: { type: 'string' },
      versusAISRE: { type: 'string' },
      valueClaim: { type: 'string' },
      proof: { type: 'string', description: 'what the demo shows working, and from which recorded spans' },
      primaryAudience: { type: 'string' },
      runtimeSec: { type: 'number' },
      footage: { type: 'string', enum: ['existing', 'existing-plus-slide', 'needs-new-recording'] },
      pitchSources: { type: 'array', items: { type: 'string' } },
      claimLimits: { type: 'string' } },
      required: ['id', 'title', 'differentiator', 'fragmentationPain', 'consolidationAnswer', 'versusAISRE', 'valueClaim', 'proof', 'primaryAudience', 'runtimeSec', 'footage', 'pitchSources', 'claimLimits'] } },
    releaseOrder: { type: 'string' },
    dropped: { type: 'array', items: { type: 'string' } },
  },
  required: ['seriesTitle', 'seriesThesis', 'videos', 'releaseOrder', 'dropped'],
}

const SCENE = { type: 'object', properties: {
  n: { type: 'number' },
  startSec: { type: 'number' },
  durSec: { type: 'number' },
  purpose: { type: 'string', enum: ['hook', 'pain', 'answer', 'demo', 'proof', 'contrast', 'cta', 'disclosure'] },
  visual: { type: 'string', description: 'exactly what is on screen' },
  source: { type: 'object', properties: {
    type: { type: 'string', enum: ['footage', 'existing-slide', 'new-slide', 'card', 'new-recording'] },
    stream: { type: 'string', description: 'bj, bp, claude, codex, shell, mem, voice, a slide id, or none' },
    from: { type: 'string', description: 'UTC hh:mm:ss for take 2 streams, seconds for mem/voice, empty otherwise' },
    to: { type: 'string' },
    crop: { type: 'string', description: 'a crop name from the cut plans, or [x,y,w,h] in stream pixels, or none' },
    speed: { type: 'string', description: 'playback speed, e.g. 1x, 2x, freeze' },
    notes: { type: 'string', description: 'redactions, what to avoid on camera, or what a new slide or recording must contain' } },
    required: ['type', 'stream', 'from', 'to', 'crop', 'speed', 'notes'] },
  narration: { type: 'string', description: 'exact voiceover for this scene, or empty' },
  onScreenText: { type: 'string', description: 'tag, callout or card text, or empty' } },
  required: ['n', 'startSec', 'durSec', 'purpose', 'visual', 'source', 'narration', 'onScreenText'] }

const ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    runtimeSec: { type: 'number' },
    oneLine: { type: 'string', description: 'the one sentence a viewer should remember' },
    hook: { type: 'string', description: 'the first line, spoken in the first 3 seconds' },
    audience: { type: 'string' },
    differentiator: { type: 'string' },
    versusAISRE: { type: 'string' },
    alignment: { type: 'array', items: { type: 'object', properties: { claim: { type: 'string' }, source: { type: 'string' } }, required: ['claim', 'source'] } },
    scenes: { type: 'array', items: SCENE },
    transcript: { type: 'string', description: 'the full voiceover, exactly the scenes narration joined' },
    wordCount: { type: 'number' },
    demoShows: { type: 'string', description: 'what the viewer sees actually working' },
    cta: { type: 'string' },
    disclosure: { type: 'string' },
    mustNotSay: { type: 'array', items: { type: 'string' } },
    productionNotes: { type: 'string' },
    risks: { type: 'string' },
  },
  required: ['id', 'title', 'runtimeSec', 'oneLine', 'hook', 'audience', 'differentiator', 'versusAISRE', 'alignment', 'scenes', 'transcript', 'wordCount', 'demoShows', 'cta', 'disclosure', 'mustNotSay', 'productionNotes', 'risks'],
}

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    seriesLevel: { type: 'array', items: { type: 'string' }, description: 'findings about the series as a whole: coverage, duplication, order, missing differentiators' },
    findings: { type: 'array', items: { type: 'object', properties: {
      videoId: { type: 'string' },
      severity: { type: 'string', enum: ['must-fix', 'should-fix', 'nit'] },
      scene: { type: 'string', description: 'scene number, or "all"' },
      problem: { type: 'string' },
      evidence: { type: 'string', description: 'file path with slide/Q id or code/doc reference proving the problem' },
      fix: { type: 'string', description: 'the concrete replacement text or change' } },
      required: ['videoId', 'severity', 'scene', 'problem', 'evidence', 'fix'] } },
  },
  required: ['seriesLevel', 'findings'],
}

const EVAL_SCHEMA = {
  type: 'object',
  properties: {
    videos: { type: 'array', items: { type: 'object', properties: {
      videoId: { type: 'string' },
      aligned: { type: 'number', description: '1-5: aligned with the project, pitch, investor and market material' },
      differentiatorVsAISRE: { type: 'number', description: '1-5: the difference from existing AI SREs is clear and fair' },
      efficient: { type: 'number', description: '1-5: one idea, fits the runtime, no filler' },
      clearExplanation: { type: 'number', description: '1-5' },
      clearMarketing: { type: 'number', description: '1-5: hook, value, call to action' },
      clearDemo: { type: 'number', description: '1-5: the viewer sees the thing working, and the footage exists' },
      truthful: { type: 'boolean' },
      overclaims: { type: 'array', items: { type: 'string' } },
      requiredFixes: { type: 'array', items: { type: 'string' } },
      pass: { type: 'boolean', description: 'true only if every score >= 4 and truthful' } },
      required: ['videoId', 'aligned', 'differentiatorVsAISRE', 'efficient', 'clearExplanation', 'clearMarketing', 'clearDemo', 'truthful', 'overclaims', 'requiredFixes', 'pass'] } },
    seriesVerdict: { type: 'string' },
  },
  required: ['videos', 'seriesVerdict'],
}

// ---------------------------------------------------------------- Series
phase('Series')
const series = await agent(`You are planning a series of very short marketing videos for Landfall, each showing ONE key differentiator or core feature: the value, then a very short real demo of how it actually works.
${SOURCES}
${RULES}
TASK: choose the series. 8 to 10 videos.
- v01 is the anchor: the fragmentation problem (channels first, then private harness sessions) and the one-room, one-admitted-context answer, 50 to 60 s.
- Every other video is 30 to 45 s and carries ONE differentiator. Prefer the differentiators that survived the strategy review's adversarial pass (admission gate; many responders' own harnesses in one attributed room; postmortem from admitted findings; memory only after a human accepts; complementary to AI SREs; the neutral bridge only bundled with the first two), then core features a buyer asks about (live canvas from real data built on request, status without interrupting investigators, suggest-only fix recorded by a person, the edge connector keeping every agent in sync without interrupting, voice in the room).
- For each video say how it differs from existing AI SREs, fairly, citing the Q&A or strategy review.
- The proof must come from recorded footage wherever possible (name the streams and UTC spans); mark footage honestly.
- Give the release order and what you dropped and why.`,
  { label: 'series:choose', phase: 'Series', schema: SERIES_SCHEMA })

if (!series || !series.videos?.length) return { error: 'series agent returned nothing' }
log(`series: ${series.videos.length} videos: ${series.videos.map(v => v.id).join(', ')}`)

// ---------------------------------------------------------------- Draft
phase('Draft')
const drafts = (await parallel(series.videos.map(v => () => agent(`You are drafting ONE very short marketing video for Landfall: its scenes, exact voiceover and on-screen text, pointing at real recorded footage.
${SOURCES}
${RULES}
THE SERIES: "${series.seriesTitle}". Thesis: ${series.seriesThesis}
The other videos in the series (do not duplicate their job): ${series.videos.filter(o => o.id !== v.id).map(o => `${o.id} "${o.title}" (${o.differentiator})`).join('; ')}

YOUR VIDEO (from the series plan):
${JSON.stringify(v, null, 1)}

TASK:
1. Open on the fragmentation pain this video owns (first 3 seconds, a hook a busy engineer or VP would stop for), then the answer, then the demo, then the proof or contrast with AI SREs where it helps, then a call to action and the disclosure.
2. Write every scene with exact timing, what is on screen, its source (for footage: stream, UTC from/to or clip seconds, crop name or [x,y,w,h], playback speed; verify spans against the cut plans and the event log so the moment you describe is really on screen then), the exact narration, and on-screen text.
3. The demo must show the claim actually working in the recorded room, not just describe it. If the footage does not exist, say so and specify exactly what to record (seat, action, prompt text) or use an existing slide labelled Illustration.
4. Keep the voiceover within about 2.4 words per second of runtime. Fill "alignment" with each claim you make and the pitch source that backs it (path + sN or Q###). List what this video must not say.
Return the full entry.`,
  { label: `draft:${v.id}`, phase: 'Draft', schema: ENTRY_SCHEMA })))).filter(Boolean)

log(`drafted ${drafts.length}/${series.videos.length}`)

// ---------------------------------------------------------------- Review (barrier: each lens reads the whole series)
phase('Review')
const DRAFTS_JSON = JSON.stringify(drafts)
const LENSES = [
  { key: 'market', prompt: `LENS: project, market and investor alignment. Check every video against the investor deck, the Q&A, the strategy review and the positioning rules. Is it on the fragmentation-to-consolidation story? Does each claim match how the deck and the Q&A say it (wording, category, the differentiators that survived review, complementary to AI SREs, channels-first pain)? Is the contrast with existing AI SREs fair and sourced? Does the series as a whole cover the differentiators that matter, without duplication, in a sensible order? Flag hype, category drift (AI SRE, security, "replaces"), unsourced or derived stats, and anything an investor who read the deck would find inconsistent.` },
  { key: 'truth', prompt: `LENS: product truth and demo feasibility. Check every claim against what ships (CLAUDE.md, FIXES.md open gaps, the Q&A "How it works and what ships" answers and the strategy review's per-plane table) and every footage reference against the cut plans and the take 2 event log: does that stream show that moment at that UTC span, is the crop plausible, is anything on camera that must be avoided (share-link codes, the Guided demo banner, a card stuck on building, the info panel, Codex usage warnings, the collapsed memory Edit fields, "simulated" labels)? Flag overclaims (Beacon findings staged, Slack inbound, Zoom, execution, transcription, harnesses other than Claude Code and Codex shown as recorded, the manager connector as recorded), and demos that cannot be cut from real footage as written.` },
  { key: 'clarity', prompt: `LENS: clear explanation, clear marketing, clear demo, efficiency. For every video: does the first line hook in 3 seconds? Is there exactly one idea? Would a busy on-call engineer, an engineering manager and an investor each understand it with no prior context (jargon explained, MCP explained once)? Does the demo visibly prove the claim, with enough time on screen to read it? Does the voiceover fit the runtime at about 2.4 words per second (count the words)? Is the call to action specific? Is the copy plain spoken English with no em dashes, no hype words, no AI-tell phrasing? Give replacement lines, not just complaints.` },
]
const reviews = (await parallel(LENSES.map(l => () => agent(`You are an independent reviewer of a planned series of short Landfall marketing videos. You did not write them. Be concrete and adversarial: your job is to find what is wrong and give the fix.
${SOURCES}
${RULES}
${l.prompt}
Severity: must-fix = wrong, misleading, off-positioning, or not producible; should-fix = weakens the video; nit = polish.
SERIES PLAN: ${JSON.stringify({ title: series.seriesTitle, thesis: series.seriesThesis, order: series.releaseOrder, dropped: series.dropped })}
DRAFTS (JSON array of entries): ${DRAFTS_JSON}`,
  { label: `review:${l.key}`, phase: 'Review', schema: FINDINGS_SCHEMA })))).map((r, i) => r ? { lens: LENSES[i].key, ...r } : null).filter(Boolean)

const allFindings = reviews.flatMap(r => r.findings.map(f => ({ ...f, lens: r.lens })))
const seriesNotes = reviews.flatMap(r => r.seriesLevel.map(s => `[${r.lens}] ${s}`))
log(`review: ${allFindings.length} findings (${allFindings.filter(f => f.severity === 'must-fix').length} must-fix), ${seriesNotes.length} series-level notes`)

// ---------------------------------------------------------------- Revise
phase('Revise')
const revise = (entry, findings, extra, label, ph) => agent(`You are revising ONE planned Landfall marketing video after independent review. Apply every must-fix and should-fix finding; apply nits where they help. Where two findings conflict, follow the rules below and the pitch sources, and say which you chose in "risks". Keep the video's single job; keep it short; re-verify footage spans against the cut plans and the event log for anything you change; recount the words.
${SOURCES}
${RULES}
SERIES-LEVEL NOTES FROM REVIEW (apply what concerns this video): ${JSON.stringify(seriesNotes)}
${extra}
CURRENT ENTRY: ${JSON.stringify(entry)}
FINDINGS FOR THIS VIDEO: ${JSON.stringify(findings)}
Return the full revised entry.`, { label, phase: ph, schema: ENTRY_SCHEMA })

const revised = (await parallel(drafts.map(d => () =>
  revise(d, allFindings.filter(f => f.videoId === d.id || f.videoId === 'all'), '', `revise:${d.id}`, 'Revise')
    .then(r => r || d)))).filter(Boolean)

// ---------------------------------------------------------------- Evaluate
phase('Evaluate')
const EVALS = [
  'You are a marketing lead for developer infrastructure who has read the Landfall investor deck and Q&A. Score each video as a customer and an investor would receive it.',
  'You are a skeptical technical reviewer doing diligence on Landfall. You have read CLAUDE.md, FIXES.md and the Q&A. Score each video, and be strict on truthfulness and on whether the demo really shows the claim from the recorded footage.',
]
const evals = (await parallel(EVALS.map((persona, i) => () => agent(`${persona}
${SOURCES}
${RULES}
The operator's criteria: each suggested video must be aligned with the project and market information, efficient, with a clear explanation, clear marketing and a clear demo, spot on the key differentiators from existing AI SREs, and centred on incident fragmentation and how Landfall consolidates it.
Score 1-5 on each dimension. pass = every score >= 4 AND truthful. List required fixes as concrete replacement text.
VIDEOS: ${JSON.stringify(revised)}`,
  { label: `evaluate:${i === 0 ? 'marketing' : 'diligence'}`, phase: 'Evaluate', schema: EVAL_SCHEMA })))).filter(Boolean)

const verdicts = {}
for (const e of evals) for (const v of e.videos) (verdicts[v.videoId] ||= []).push(v)
const failing = revised.filter(r => (verdicts[r.id] || []).some(v => !v.pass))
log(`evaluate: ${revised.length - failing.length}/${revised.length} pass both evaluators; fixing ${failing.map(f => f.id).join(', ') || 'none'}`)

// ---------------------------------------------------------------- Fix (one more pass for failures)
phase('Fix')
const fixed = await parallel(failing.map(r => () =>
  revise(r, (verdicts[r.id] || []).flatMap(v => [...v.overclaims.map(o => ({ severity: 'must-fix', problem: 'overclaim: ' + o })), ...v.requiredFixes.map(x => ({ severity: 'must-fix', problem: x }))]),
    'These findings come from the final evaluators; every one is must-fix.', `fix:${r.id}`, 'Fix').then(x => x || r)))
const fixedById = Object.fromEntries(fixed.filter(Boolean).map(f => [f.id, f]))
const final = revised.map(r => fixedById[r.id] || r)

return {
  series: { title: series.seriesTitle, thesis: series.seriesThesis, releaseOrder: series.releaseOrder, dropped: series.dropped, plan: series.videos },
  final,
  review: { findings: allFindings, seriesNotes },
  evaluations: evals,
  fixedIds: Object.keys(fixedById),
}
