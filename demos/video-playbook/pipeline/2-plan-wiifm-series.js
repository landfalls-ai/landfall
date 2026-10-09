export const meta = {
  name: 'wiifm-video-series',
  description: 'Research what each role gains from Landfall, then plan, review and re-evaluate a "what is in it for me" video series',
  phases: [
    { title: 'Research', detail: 'one researcher per role plus the status loop through the manager connector' },
    { title: 'Series', detail: 'choose the role videos' },
    { title: 'Draft', detail: 'one agent per video' },
    { title: 'Review', detail: 'market alignment, product truth, clarity and marketing' },
    { title: 'Revise', detail: 'apply every finding' },
    { title: 'Evaluate', detail: 'two independent scorers' },
    { title: 'Fix', detail: 'one more pass for failures' },
  ],
}

const REPO = '/Users/pickjonathan/WorkSpace/landfall'
const H = '/Users/pickjonathan/.landfall-demo'
const MEM = '/Users/pickjonathan/.claude/projects/-Users-pickjonathan-WorkSpace-landfall/memory'

const SOURCES = `
SOURCES (cite by path plus slide id sN or question id Q###):
- Positioning and claim discipline: ${REPO}/pitch/README.md (read first), ${REPO}/pitch/text/2026-09-28-investor-deck.md,
  ${REPO}/pitch/text/2026-09-28-investor-qa.md (148 answers: buyers, seats, pricing, who clicks what during a SEV, managers, NOC, how it works and what ships, competition),
  ${REPO}/pitch/text/2026-09-27-strategy-review.md (application review per plane, the six theses, differentiators, go-to-market, design partners),
  ${REPO}/pitch/text/2026-09-28-investor-materials-outcome.md, ${REPO}/PROJECT_GOALS.md (the five planes G1 comms, G2 investigations, G2b trust, G3 status, G4 history, G5 memory),
  ${REPO}/MARKET_RESEARCH.md, ${REPO}/COMPETITIVE_LANDSCAPE.md, ${REPO}/pitch/INCIDENT_COST_MODEL.md, memory ${MEM}/landfall-positioning.md, ${MEM}/landfall-field-validation-story.md.
- Product truth: ${REPO}/CLAUDE.md, ${REPO}/demos/recording/FIXES.md (open gaps), the code itself when a claim needs it.
  The manager connector: ${REPO}/libs/mcp-gateway/src/tools.ts and brief.ts (read-only tools: get_manager_brief, get_investigation_summary, read_shared_context, list_open_decisions, get_incident_status, get_org_history, list_closed_incidents, query_org_memory, get_org_memory_summary, get_signal_catalog, query_signals, search, fetch; plus acknowledge_incident).
- Recorded footage (production app.landfalls.ai, room "Landfall 166", a simulated checkout outage on a sandbox), take 2 on 2026-09-29 09:43 to 10:17 UTC:
  bj = Jhonny's browser, bp = pickjonathan's browser (frames 2880x1870), claude = Jhonny's Claude Code terminal, codex = pickjonathan's Codex terminal, shell = pickjonathan's shell (renders 2232x1352);
  mem = the organization memory page (15.4 s clip, seconds from 0); voice = 26 s clip of both people in the room's voice conversation (synthesized voices), seconds from 0.
  Spans, crops and narration already cut: ${REPO}/demos/recording/cuts/cut3-narrated/make_plan3.py and ${REPO}/demos/recording/cuts/cut4-core-concepts/make_plan4.py (SCENES, CROP).
  Event log with UTC times: ${H}/take2/take2-events.txt. Script: ${REPO}/demos/recording/TAKE-SCRIPT.md (+48 minutes for take 2 times).
  Slides available in ${H}/cuts/cut4/img: p1-shatter, p2-agents, p3-archaeology, p4-room, p5-next (Illustration), phone (manager asks Claude on a phone, Illustration), demo, end.
  The recording process and tools: ${REPO}/demos/recording/README.md.
`

const RULES = `
NON-NEGOTIABLE RULES:
- Category: the shared context layer for live incidents. Never an AI SRE, a security product, a pager, or "the best SRE tool". Complementary to AI SREs: they hand over the first direction; Landfall is where many responders and each responder's own agent resolve the rest together.
- Centre on FRAGMENTATION during an incident (Slack, Teams, Zoom, DMs, a private session in every responder's favorite harness, managers pulling investigators out for status) and how Landfall CONSOLIDATES it. Pain channels-first.
- Never "replaces Slack/Teams/Zoom". No Slack inbound (planned Jan 2027), no Zoom or Meet integration, Slack and Teams outbound only and off per organization by default.
- Suggest only: Landfall never approves or executes a change; a person applies it outside Landfall and records it.
- Gate: staged findings; agents vote too, humans carry more weight, a human override always wins; only admitted findings reach other agents' briefs, the postmortem headline and memory. Do not claim Beacon's own findings are staged (open decision).
- Harnesses: the CLI installs into six, but only Claude Code and Codex have joined a live room.
- Manager connector: read-only (apart from acknowledging an incident). It answers from the room's own record; it cannot approve, execute, page or message anyone. Voice comes from the manager's own AI app (for example Claude's voice mode), not from Landfall. The connector has NOT been recorded yet: use the phone slide labelled Illustration, or specify a NEW recording of the real connector in the Claude app with exact spoken prompts, clearly marked as still to record. Never present it as already recorded.
- Voice in the war room: people talk, the speaker lights up; no recording or transcription claims.
- Memory: proposed at resolve from admitted findings, written only after a person accepts; a later incident using it was not recorded (p5-next Illustration).
- Postmortem: headline and root cause from admitted findings only; the rest is a fold of the timeline; no narrative generation.
- Stats: only sourced numbers from the deck or the Q&A, with the source named. "Thirty to sixty private sessions" is derived arithmetic, never stated as fact. The field story is anonymized, never named. No usage or customer numbers that the sources do not give.
- Disclosure on every video: simulated outage on a sandbox, prompts typed by a tool, synthesized voices where used.
- Copy: plain spoken English, short sentences, no em dashes or AI-tell symbols, no hype words; explain MCP once in five words.
- Format: 16:9, 1920x1080, nothing over the bottom of the frame (tag top-left for 4.5 s, speed tag top-right), tight crops, voiceover about 2.4 words per second.
`

const PERSONA_SCHEMA = {
  type: 'object',
  properties: {
    persona: { type: 'string' },
    whoTheyAre: { type: 'string', description: 'titles, company size, where they sit during an incident, what they are measured on' },
    theirIncidentToday: { type: 'string', description: 'a short, concrete narrative of a SEV from their seat, fragmentation first' },
    pains: { type: 'array', items: { type: 'object', properties: {
      pain: { type: 'string' }, plane: { type: 'string', description: 'channels, investigations, trust, status, history, memory' },
      evidence: { type: 'string', description: 'source path + id, or "inferred" if no source' } }, required: ['pain', 'plane', 'evidence'] } },
    benefits: { type: 'array', items: { type: 'object', properties: {
      benefit: { type: 'string', description: 'phrased as what is in it for them' },
      whatTheyDoInstead: { type: 'string' },
      feature: { type: 'string' },
      status: { type: 'string', enum: ['shipped-and-recorded', 'shipped-not-recorded', 'partial', 'planned', 'illustration-only'] },
      proof: { type: 'string', description: 'code path, Q### or slide, and footage span if recorded' } },
      required: ['benefit', 'whatTheyDoInstead', 'feature', 'status', 'proof'] } },
    metrics: { type: 'array', items: { type: 'object', properties: { metric: { type: 'string' }, source: { type: 'string' }, safeForPublicVideo: { type: 'boolean' } }, required: ['metric', 'source', 'safeForPublicVideo'] } },
    objections: { type: 'array', items: { type: 'object', properties: { objection: { type: 'string' }, answer: { type: 'string' }, source: { type: 'string' } }, required: ['objection', 'answer', 'source'] } },
    versusAISRE: { type: 'string', description: 'what an AI SRE gives this person, and what it leaves fragmented for them' },
    crossPersona: { type: 'array', items: { type: 'string' }, description: 'benefits that land on two roles at once, like a manager asking the connector so the investigator is never interrupted' },
    videoIdeas: { type: 'array', items: { type: 'object', properties: {
      title: { type: 'string' }, hook: { type: 'string' }, beats: { type: 'array', items: { type: 'string' } },
      footage: { type: 'string', description: 'recorded spans to use, or what must be recorded' } }, required: ['title', 'hook', 'beats', 'footage'] } },
    mustNotClaim: { type: 'array', items: { type: 'string' } },
  },
  required: ['persona', 'whoTheyAre', 'theirIncidentToday', 'pains', 'benefits', 'metrics', 'objections', 'versusAISRE', 'crossPersona', 'videoIdeas', 'mustNotClaim'],
}

const LOOP_SCHEMA = {
  type: 'object',
  properties: {
    questions: { type: 'array', items: { type: 'object', properties: {
      spokenQuestion: { type: 'string', description: 'what a VP or manager would say out loud' },
      tools: { type: 'array', items: { type: 'string' } },
      whatComesBack: { type: 'string', description: 'what the connector actually returns, from the code' },
      codeRef: { type: 'string' },
      supported: { type: 'string', enum: ['yes', 'partly', 'no'] } },
      required: ['spokenQuestion', 'tools', 'whatComesBack', 'codeRef', 'supported'] } },
    remediation: { type: 'string', description: 'what "short and long remediation" maps to in the product today (suggested fixes with blast radius and undo, applied-outside records, resolve-note follow-ups, postmortem), and what does not exist' },
    whoDidWhat: { type: 'string', description: 'how attribution reaches the brief or summary, and its limits' },
    voice: { type: 'string', description: 'how voice works here: the host app, which apps support connectors and voice, what the connector sees' },
    investigatorGain: { type: 'string', description: 'why this spares the investigator, with evidence' },
    managerGain: { type: 'string' },
    limits: { type: 'array', items: { type: 'string' } },
    recordingPlan: { type: 'array', items: { type: 'string' }, description: 'exact steps to record the real connector answering by voice in the Claude app against a live or replayed room, including setup, the spoken prompts, what to capture on screen, and what to redact' },
    videoIdeas: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, hook: { type: 'string' }, beats: { type: 'array', items: { type: 'string' } } }, required: ['title', 'hook', 'beats'] } },
  },
  required: ['questions', 'remediation', 'whoDidWhat', 'voice', 'investigatorGain', 'managerGain', 'limits', 'recordingPlan', 'videoIdeas'],
}

const PERSONAS = [
  { key: 'investigator', brief: 'THE INVESTIGATOR: the on-call engineer or responder who works the incident in their own favorite harness (Claude Code, Codex, Cursor). What is in it for them: never pulled out of context for status, their agent reads what teammates admitted without paste, their findings are attributed to them, dead ends are marked for everyone, the fix they apply is on the record, they keep their tool.' },
  { key: 'vp-rnd-managers', brief: 'THE VP R&D AND ENGINEERING MANAGERS: leadership pulled in during a SEV and accountable after it. What is in it for them: status on demand from their own AI app (by voice) without interrupting anyone, one attributed record of who did what, suggested fixes and what waits on a decision, a postmortem that writes itself from what was admitted, memory that makes the next incident faster, safe adoption of agents because nothing unvetted spreads. Include what they buy (the Q&A on buyers, seats and pricing).' },
  { key: 'ops-manager', brief: 'THE OPERATIONS MANAGER: the NOC or operations lead, often the incident commander, running the shift and the coordination. What is in it for them: one room instead of chasing channels, the admission gate as the second pair of hands (who corroborates what), triggers from their alerting tools, the comms approval and status page, handover across shifts from the timeline, fewer people pulled in, recorded fixes.' },
  { key: 'company', brief: 'THE COMPANY: the business view (CEO, CTO, CFO, and the risk and compliance owners). What is in it for it: less time and fewer people per incident, a complete attributed audit trail, institutional memory that survives people and laptops, safer use of AI agents (vetted shared context, suggest-only), customer-facing updates only after a person approves, keeping the tools teams already use (runs alongside the pager). Use only sourced cost numbers.' },
]

phase('Research')
const [loop, ...personas] = await parallel([
  () => agent(`You are researching one cross-role benefit of Landfall for marketing videos: THE STATUS LOOP. A VP R&D or manager asks, by voice in their own AI app connected to Landfall, "what is the current status, what are the short and long remediation suggestions, who did what", and the investigators are never pulled out of their investigation to answer.
${SOURCES}
${RULES}
TASK: verify this against the code (libs/mcp-gateway: every tool's description and what it returns, brief.ts for the manager brief, the attribution fields), the Q&A and the strategy review. For each question a manager would say out loud, name the tools, what comes back, the code reference, and whether it is supported yes/partly/no. Say exactly what "short and long remediation" maps to today and what does not exist. Say how "who did what" reaches the manager. Say how voice works (the host app) and which apps the connector works in. Then write a precise plan to RECORD the real connector answering by voice in the Claude app against the recorded room or a replayed one (setup, spoken prompts, what to capture, redactions), and 2 or 3 video ideas.`,
    { label: 'research:status-loop', phase: 'Research', schema: LOOP_SCHEMA }),
  ...PERSONAS.map(p => () => agent(`You are researching what Landfall gives ONE role, for a "what is in it for me" marketing video series.
${p.brief}
${SOURCES}
${RULES}
TASK: build this role's profile from the sources: who they are, their incident today (fragmentation first, concrete), their pains (tagged by plane, with evidence), the benefits phrased as what is in it for them (each tied to a feature, its real status, and proof: code, Q&A or slide, and a recorded footage span when one exists), the metrics they care about (sourced, and whether safe for a public video), their objections with the answers the Q&A gives, what an AI SRE gives them and what it leaves fragmented, the benefits that land on two roles at once, 2 or 3 video ideas with a hook and beats, and what must not be claimed to them. Verify claims in code where the sources are silent.`,
    { label: `research:${p.key}`, phase: 'Research', schema: PERSONA_SCHEMA })),
])
log(`research: status loop ${loop ? 'ok' : 'FAILED'}; personas ${personas.filter(Boolean).length}/${PERSONAS.length}`)

const SERIES_SCHEMA = {
  type: 'object',
  properties: {
    seriesTitle: { type: 'string' },
    seriesThesis: { type: 'string' },
    videos: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string', description: 'w01-kebab-name' }, title: { type: 'string' }, persona: { type: 'string' },
      whatsInItForThem: { type: 'string' }, fragmentationPain: { type: 'string' }, consolidationAnswer: { type: 'string' },
      versusAISRE: { type: 'string' }, proof: { type: 'string' }, runtimeSec: { type: 'number' },
      footage: { type: 'string', enum: ['existing', 'existing-plus-slide', 'needs-new-recording'] },
      pitchSources: { type: 'array', items: { type: 'string' } }, claimLimits: { type: 'string' } },
      required: ['id', 'title', 'persona', 'whatsInItForThem', 'fragmentationPain', 'consolidationAnswer', 'versusAISRE', 'proof', 'runtimeSec', 'footage', 'pitchSources', 'claimLimits'] } },
    releaseOrder: { type: 'string' },
    dropped: { type: 'array', items: { type: 'string' } },
  },
  required: ['seriesTitle', 'seriesThesis', 'videos', 'releaseOrder', 'dropped'],
}

phase('Series')
const series = await agent(`You are choosing a "what is in it for me" series of very short Landfall videos, one role at a time. A separate feature series (one differentiator per video) is being produced in parallel; this series speaks from each role's seat, so reuse the same footage but frame every video as "here is what changes for YOU".
${RULES}
Choose 6 to 8 videos:
- one per role (investigator; VP R&D and engineering managers; operations manager; the company), 30 to 45 s each;
- the status loop as its own video (a manager asks by voice, the investigator is never interrupted): it lands on two roles at once, so show both seats;
- optionally one 45 to 60 s "one incident, every seat" video that crosses all the roles, and any other cross-role benefit the research shows is strong.
Each video must be centred on the fragmentation pain that role feels and on how Landfall consolidates it, with a fair contrast to AI SREs, proof from recorded footage where it exists (or a precise new-recording need), and its claim limits. Give the release order and what you dropped.
STATUS LOOP RESEARCH: ${JSON.stringify(loop)}
ROLE RESEARCH: ${JSON.stringify(personas)}`,
  { label: 'series:choose', phase: 'Series', schema: SERIES_SCHEMA })
if (!series || !series.videos?.length) return { error: 'series agent returned nothing', loop, personas }
log(`series: ${series.videos.map(v => v.id).join(', ')}`)

const SCENE = { type: 'object', properties: {
  n: { type: 'number' }, startSec: { type: 'number' }, durSec: { type: 'number' },
  purpose: { type: 'string', enum: ['hook', 'pain', 'answer', 'demo', 'proof', 'contrast', 'cta', 'disclosure'] },
  visual: { type: 'string' },
  source: { type: 'object', properties: {
    type: { type: 'string', enum: ['footage', 'existing-slide', 'new-slide', 'card', 'new-recording'] },
    stream: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, crop: { type: 'string' }, speed: { type: 'string' }, notes: { type: 'string' } },
    required: ['type', 'stream', 'from', 'to', 'crop', 'speed', 'notes'] },
  narration: { type: 'string' }, onScreenText: { type: 'string' } },
  required: ['n', 'startSec', 'durSec', 'purpose', 'visual', 'source', 'narration', 'onScreenText'] }
const ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' }, title: { type: 'string' }, persona: { type: 'string' }, runtimeSec: { type: 'number' },
    oneLine: { type: 'string' }, hook: { type: 'string' }, whatsInItForThem: { type: 'array', items: { type: 'string' } },
    differentiator: { type: 'string' }, versusAISRE: { type: 'string' },
    alignment: { type: 'array', items: { type: 'object', properties: { claim: { type: 'string' }, source: { type: 'string' } }, required: ['claim', 'source'] } },
    scenes: { type: 'array', items: SCENE }, transcript: { type: 'string' }, wordCount: { type: 'number' },
    demoShows: { type: 'string' }, cta: { type: 'string' }, disclosure: { type: 'string' },
    mustNotSay: { type: 'array', items: { type: 'string' } },
    recordingNeeded: { type: 'string', description: 'exact new recording this video needs, or "none"' },
    productionNotes: { type: 'string' }, risks: { type: 'string' },
  },
  required: ['id', 'title', 'persona', 'runtimeSec', 'oneLine', 'hook', 'whatsInItForThem', 'differentiator', 'versusAISRE', 'alignment', 'scenes', 'transcript', 'wordCount', 'demoShows', 'cta', 'disclosure', 'mustNotSay', 'recordingNeeded', 'productionNotes', 'risks'],
}
const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    seriesLevel: { type: 'array', items: { type: 'string' } },
    findings: { type: 'array', items: { type: 'object', properties: {
      videoId: { type: 'string' }, severity: { type: 'string', enum: ['must-fix', 'should-fix', 'nit'] }, scene: { type: 'string' },
      problem: { type: 'string' }, evidence: { type: 'string' }, fix: { type: 'string' } },
      required: ['videoId', 'severity', 'scene', 'problem', 'evidence', 'fix'] } },
  },
  required: ['seriesLevel', 'findings'],
}
const EVAL_SCHEMA = {
  type: 'object',
  properties: {
    videos: { type: 'array', items: { type: 'object', properties: {
      videoId: { type: 'string' }, aligned: { type: 'number' }, differentiatorVsAISRE: { type: 'number' }, efficient: { type: 'number' },
      clearExplanation: { type: 'number' }, clearMarketing: { type: 'number' }, clearDemo: { type: 'number' },
      speaksToThePersona: { type: 'number', description: '1-5: the role would say "that is my problem, and that is what I get"' },
      truthful: { type: 'boolean' }, overclaims: { type: 'array', items: { type: 'string' } },
      requiredFixes: { type: 'array', items: { type: 'string' } }, pass: { type: 'boolean' } },
      required: ['videoId', 'aligned', 'differentiatorVsAISRE', 'efficient', 'clearExplanation', 'clearMarketing', 'clearDemo', 'speaksToThePersona', 'truthful', 'overclaims', 'requiredFixes', 'pass'] } },
    seriesVerdict: { type: 'string' },
  },
  required: ['videos', 'seriesVerdict'],
}

phase('Draft')
const researchFor = (persona) => JSON.stringify(personas.filter(Boolean).filter(p => (persona || '').toLowerCase().includes(p.persona.toLowerCase().split(' ')[0]) || true))
const drafts = (await parallel(series.videos.map(v => () => agent(`You are drafting ONE very short "what is in it for me" Landfall video: scenes, exact voiceover, on-screen text, and real footage references.
${SOURCES}
${RULES}
SERIES: "${series.seriesTitle}". Thesis: ${series.seriesThesis}
Other videos in this series (do not duplicate their job): ${series.videos.filter(o => o.id !== v.id).map(o => `${o.id} "${o.title}" (${o.persona})`).join('; ')}
YOUR VIDEO: ${JSON.stringify(v, null, 1)}
STATUS LOOP RESEARCH: ${JSON.stringify(loop)}
ROLE RESEARCH: ${researchFor(v.persona)}
TASK:
1. Speak to the role directly from the first line ("If you run the NOC...", "You are three hours into a SEV..."): hook in 3 seconds on the fragmentation pain they feel, then what changes for them, then the demo, then the contrast with AI SREs where it helps, then a specific call to action and the disclosure.
2. Every scene with timing, what is on screen, its source (stream, UTC from/to or clip seconds, crop, speed; verify against the cut plans and the event log), exact narration and on-screen text.
3. The demo must visibly prove the benefit from recorded footage. Where footage does not exist (the connector by voice), specify the exact new recording in recordingNeeded, or use the phone slide labelled Illustration.
4. About 2.4 words per second. Fill alignment with each claim and its source. List what the video must not say.`,
  { label: `draft:${v.id}`, phase: 'Draft', schema: ENTRY_SCHEMA })))).filter(Boolean)
log(`drafted ${drafts.length}/${series.videos.length}`)

phase('Review')
const DRAFTS_JSON = JSON.stringify(drafts)
const LENSES = [
  { key: 'market', prompt: 'LENS: alignment with the project, the investor deck, the Q&A, the strategy review and the market research. Does each video speak to its role in the words and priorities the sources give that role (buyers, seats, the incident commander and NOC as corroborating hands, managers reading status without interrupting)? Is the fragmentation-to-consolidation story central? Is the contrast with AI SREs fair and sourced? Across the series: coverage, duplication, order.' },
  { key: 'truth', prompt: 'LENS: product truth and demo feasibility. Check every claim against the code (especially libs/mcp-gateway for anything the connector says), CLAUDE.md, FIXES.md and the Q&A. Check every footage span against the cut plans and the event log. Flag anything shown as recorded that is not (the connector by voice), overclaims (execution, Slack inbound, Zoom, transcription, Beacon findings staged, harnesses other than Claude Code and Codex in a live room, unsourced metrics), and on-camera problems.' },
  { key: 'clarity', prompt: 'LENS: clear explanation, clear marketing, clear demo, efficiency, and whether the role would recognise themselves. Hook in 3 seconds; one idea; plain language for a busy person in that role; the demo visibly proves the benefit; the voiceover fits about 2.4 words per second (count); a specific call to action; no em dashes, hype or AI-tell phrasing. Give replacement lines.' },
]
const reviews = (await parallel(LENSES.map(l => () => agent(`You are an independent reviewer of a planned "what is in it for me" series of short Landfall videos. You did not write them. Be concrete and adversarial.
${SOURCES}
${RULES}
${l.prompt}
Severity: must-fix, should-fix, nit.
SERIES: ${JSON.stringify({ title: series.seriesTitle, thesis: series.seriesThesis, order: series.releaseOrder })}
DRAFTS: ${DRAFTS_JSON}`,
  { label: `review:${l.key}`, phase: 'Review', schema: FINDINGS_SCHEMA })))).map((r, i) => r ? { lens: LENSES[i].key, ...r } : null).filter(Boolean)
const allFindings = reviews.flatMap(r => r.findings.map(f => ({ ...f, lens: r.lens })))
const seriesNotes = reviews.flatMap(r => r.seriesLevel.map(s => `[${r.lens}] ${s}`))
log(`review: ${allFindings.length} findings (${allFindings.filter(f => f.severity === 'must-fix').length} must-fix)`)

const revise = (entry, findings, extra, label, ph) => agent(`You are revising ONE planned "what is in it for me" Landfall video after independent review. Apply every must-fix and should-fix; nits where they help; resolve conflicts by the rules and sources and note your choice in risks. Keep it short and on its role; re-verify footage for anything you change; recount words.
${SOURCES}
${RULES}
SERIES-LEVEL NOTES: ${JSON.stringify(seriesNotes)}
${extra}
CURRENT ENTRY: ${JSON.stringify(entry)}
FINDINGS FOR THIS VIDEO: ${JSON.stringify(findings)}
Return the full revised entry.`, { label, phase: ph, schema: ENTRY_SCHEMA })

phase('Revise')
const revised = (await parallel(drafts.map(d => () =>
  revise(d, allFindings.filter(f => f.videoId === d.id || f.videoId === 'all'), '', `revise:${d.id}`, 'Revise').then(r => r || d)))).filter(Boolean)

phase('Evaluate')
const EVALS = [
  'You are a product marketing lead for developer and operations tools who has read the Landfall investor deck and Q&A. Score each video as its target role and an investor would receive it.',
  'You are a skeptical technical diligence reviewer who has read CLAUDE.md, FIXES.md, the Q&A and libs/mcp-gateway. Be strict on truthfulness and on whether the demo really shows the benefit from recorded footage or a clearly specified new recording.',
]
const evals = (await parallel(EVALS.map((persona, i) => () => agent(`${persona}
${SOURCES}
${RULES}
The operator's criteria: aligned with the project and market information, efficient, a clear explanation, clear marketing and a clear demo, spot on the differentiators from existing AI SREs, centred on incident fragmentation and how Landfall consolidates it, and speaking directly to the role's "what is in it for me".
Score 1-5 each; pass = every score >= 4 AND truthful. Required fixes as concrete replacement text.
VIDEOS: ${JSON.stringify(revised)}`,
  { label: `evaluate:${i === 0 ? 'marketing' : 'diligence'}`, phase: 'Evaluate', schema: EVAL_SCHEMA })))).filter(Boolean)
const verdicts = {}
for (const e of evals) for (const v of e.videos) (verdicts[v.videoId] ||= []).push(v)
const failing = revised.filter(r => (verdicts[r.id] || []).some(v => !v.pass))
log(`evaluate: ${revised.length - failing.length}/${revised.length} pass; fixing ${failing.map(f => f.id).join(', ') || 'none'}`)

phase('Fix')
const fixed = await parallel(failing.map(r => () =>
  revise(r, (verdicts[r.id] || []).flatMap(v => [...v.overclaims.map(o => ({ severity: 'must-fix', problem: 'overclaim: ' + o })), ...v.requiredFixes.map(x => ({ severity: 'must-fix', problem: x }))]),
    'These come from the final evaluators; every one is must-fix.', `fix:${r.id}`, 'Fix').then(x => x || r)))
const fixedById = Object.fromEntries(fixed.filter(Boolean).map(f => [f.id, f]))
const final = revised.map(r => fixedById[r.id] || r)

return {
  research: { statusLoop: loop, personas },
  series: { title: series.seriesTitle, thesis: series.seriesThesis, releaseOrder: series.releaseOrder, dropped: series.dropped, plan: series.videos },
  final,
  review: { findings: allFindings, seriesNotes },
  evaluations: evals,
  fixedIds: Object.keys(fixedById),
}
