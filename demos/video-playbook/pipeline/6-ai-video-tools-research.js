export const meta = {
  name: 'ai-video-tools-research',
  description: 'Research current AI tools for startup marketing video scenes, fact-check each category, then recommend a stack for Landfall',
  phases: [
    { title: 'Research', detail: 'one web researcher per tool category' },
    { title: 'Verify', detail: 'an adversarial fact-checker per category re-checks versions, prices and commercial rights' },
    { title: 'Recommend', detail: 'one synthesis: the recommended stack for Landfall, fitted to its existing pipeline' },
  ],
}

const TODAY = args.today
const CONTEXT = `
WHO IS ASKING: Landfall, a pre-seed B2B developer-tools startup (incident response: "the shared context layer for live incidents").
Small team (a founder plus AI agents). Audience: VP Engineering, SREs, platform leads. Budget-conscious.
THEIR CURRENT VIDEO PIPELINE (already works): real product footage recorded with Playwright/Chrome screen capture and
terminal casts; an ffmpeg compositor with overlays (tags, callouts, masks) driven by an edit-decision-list JSON; HTML
slides rendered to PNG; local Kokoro TTS for narration; everything scripted and run by Claude Code agents (so tools with an
API, CLI, SDK or MCP server are worth more). Output: 40-60 s marketing videos, 1920x1080, plus transcripts.
THEIR RULES: every demo second must be the real product (no AI-generated fake UI); AI-generated imagery or video is allowed
only for clearly labelled illustration scenes (e.g. "an incident fragments across Slack, Teams, Zoom and DMs"); every
video carries a disclosure (simulated outage, synthesized narration). Brand: navy/blue "Storm to Shore", IBM Plex.
Pain points today: the synthetic voice sounds synthetic; opening "problem" scenes are static HTML slides; no music;
no vertical/social cuts; screen recordings are functional but not polished (no smooth auto-zoom/cursor).
TODAY IS ${TODAY}. Your training data may be stale. Use WebSearch and WebFetch to find CURRENT (2026) versions, prices,
and terms. Prefer sources dated 2026; say the date of every source you rely on. Never state a price, version or feature you
did not see in a source; if unsure, say "unverified".`

const TOOL = { type: 'object', properties: {
  name: { type: 'string' }, vendor: { type: 'string' }, currentVersion: { type: 'string' },
  whatItDoes: { type: 'string' }, bestFor: { type: 'string' },
  pricing: { type: 'string', description: 'plans and prices as seen, with the date seen' },
  commercialUse: { type: 'string', description: 'can outputs be used in ads/marketing; watermark; ownership; any restriction' },
  automation: { type: 'string', description: 'API / CLI / SDK / MCP / none' },
  strengths: { type: 'array', items: { type: 'string' } }, limits: { type: 'array', items: { type: 'string' } },
  fitForLandfall: { type: 'string', description: 'high / medium / low, and why, against the context' },
  sources: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, date: { type: 'string' }, what: { type: 'string' } }, required: ['url', 'what'] } } },
  required: ['name', 'vendor', 'whatItDoes', 'bestFor', 'pricing', 'commercialUse', 'automation', 'strengths', 'limits', 'fitForLandfall', 'sources'] }
const CAT_SCHEMA = { type: 'object', properties: {
  category: { type: 'string' }, landscape: { type: 'string', description: 'what changed in this category in 2025-2026, in a short paragraph' },
  tools: { type: 'array', items: TOOL },
  topPicks: { type: 'array', items: { type: 'string' }, description: 'the 1-3 you would pick for Landfall, with one reason each' },
  warnings: { type: 'array', items: { type: 'string' } } },
  required: ['category', 'landscape', 'tools', 'topPicks', 'warnings'] }
const VERIFY_SCHEMA = { type: 'object', properties: {
  category: { type: 'string' },
  corrections: { type: 'array', items: { type: 'object', properties: { tool: { type: 'string' }, claim: { type: 'string' }, verdict: { type: 'string', enum: ['confirmed', 'wrong', 'unverified', 'outdated'] }, correct: { type: 'string' }, source: { type: 'string' } }, required: ['tool', 'claim', 'verdict', 'correct'] } },
  missed: { type: 'array', items: { type: 'string' }, description: 'important current tools the researcher missed, with a source' },
  revisedTopPicks: { type: 'array', items: { type: 'string' } } },
  required: ['category', 'corrections', 'missed', 'revisedTopPicks'] }

const CATS = [
  { key: 'genvideo', title: 'Generative video models (text/image to video)', scope: 'Sora (OpenAI), Veo (Google, incl. Flow), Runway (Gen-4 and later, Aleph, Act), Kling, Luma (Ray), Pika, MiniMax Hailuo, ByteDance Seedance, Alibaba Wan, Lightricks LTX, Midjourney video, Adobe Firefly video, and anything newer in 2026. For b-roll and labelled illustration scenes (e.g. an incident fragmenting across chat apps). Cover native audio, max length, consistency, API access, per-second cost, commercial terms, watermarks/C2PA.' },
  { key: 'demo', title: 'Product demo and screen-recording tools for SaaS', scope: 'Screen Studio, Cursorful, FocuSee, Tella, Loom (Atlassian), Descript recording, Arcade, Supademo, Storylane, Navattic, Guidde, Clueso, Trupeer, and newer 2026 tools. Polished screen capture with auto-zoom and smooth cursor, AI voiceover over screen recordings, interactive demos. Note which can post-process an existing MP4 or work from scripts.' },
  { key: 'avatar', title: 'AI avatars, presenters, dubbing and localization', scope: 'Synthesia, HeyGen (incl. avatar and translation), Colossyan, D-ID, Captions/Mirage, Tavus, Hedra, ElevenLabs dubbing, Rask. When a founder-presenter or talking head helps a B2B devtool, when it hurts trust, and cost.' },
  { key: 'edit', title: 'AI editing, captions and repurposing into social clips', scope: 'Descript (Underlord), CapCut / CapCut Desktop and its commercial terms, Adobe Premiere Pro (Generative Extend, Firefly), DaVinci Resolve AI tools, OpusClip, Submagic, Veed, Kapwing, Riverside, Captions. Especially: turning a 16:9 50 s video into 9:16 and 1:1 cuts, burned-in captions, B-roll insertion.' },
  { key: 'audio', title: 'Voiceover and music', scope: 'ElevenLabs (v3, voices, Music), Cartesia, OpenAI TTS (gpt-4o-mini-tts or newer), Google (Gemini TTS/Chirp), Hume Octave, WellSaid, Microsoft; music: Suno, Udio (note licensing changes after label deals), ElevenLabs Music, Stable Audio, Beatoven, Epidemic Sound / Artlist with AI features. Commercial licensing of voice and music is critical. Compare against local Kokoro TTS.' },
  { key: 'programmatic', title: 'Programmatic and agent-driven video', scope: 'Remotion (React; licensing for companies; Remotion Lambda; any Claude/agent skills or MCP), Motion Canvas, Revideo, Shotstack, Creatomate, json2video, HeyGen Hyperframes or similar HTML-to-video frameworks, ffmpeg-based agents, and MCP servers that let Claude Code drive video tools (ElevenLabs MCP, Runway/Luma APIs, Canva, etc.). Fit with a team whose videos are already JSON edit lists rendered by scripts.' },
  { key: 'practice', title: 'How B2B/devtool startups make marketing video in 2026, and disclosure rules', scope: 'What successful devtool/B2B SaaS startups (e.g. Vercel, Linear, Supabase, Cursor, Warp, Resend, Raycast, incident.io, Rootly) actually publish: length, format, product-first vs cinematic, founder-led, launch videos. Plus AI disclosure: EU AI Act Article 50 transparency duties (dates of application), FTC guidance, YouTube/LinkedIn/Meta/TikTok AI-content labels, C2PA content credentials. Give concrete dos and donts for a startup using synthetic voice and AI b-roll.' },
]

const results = await pipeline(CATS,
  (c) => agent(`You are a market researcher. Research the CURRENT landscape for: ${c.title}.
Scope: ${c.scope}
${CONTEXT}
Search broadly (vendor pages, pricing pages, changelogs, 2026 reviews and comparisons, Reddit/HN threads from practitioners). Cover 6 to 12 tools. For each, fill every field from what you actually found, with sources and dates. Then pick the 1 to 3 you would recommend for Landfall and say why.`,
    { label: `research:${c.key}`, phase: 'Research', schema: CAT_SCHEMA }),
  (found, c) => found && agent(`You are an adversarial fact-checker. A researcher produced this report on "${c.title}":
${JSON.stringify(found)}
${CONTEXT}
Re-check, with your own WebSearch/WebFetch, the claims most likely to be wrong or stale: current model/version names, prices and plan limits, commercial-use and watermark terms, API availability, and anything that sounds like a 2024-2025 fact presented as current. Mark each checked claim confirmed / wrong / outdated / unverified with the correct value and a source. Name important current tools the researcher missed. Then give revised top picks for Landfall.`,
    { label: `verify:${c.key}`, phase: 'Verify', schema: VERIFY_SCHEMA }).then(v => ({ cat: c, found, verified: v })))

const done = results.filter(Boolean)
log(`${done.length} of ${CATS.length} categories researched and checked`)

const report = await agent(`You are the head of marketing production advising Landfall. Below are ${done.length} researched and fact-checked category reports on AI tools for making marketing video (the verifier's corrections override the researcher where they conflict; drop anything marked wrong; say "unverified" where it is).
${CONTEXT}
REPORTS:
${JSON.stringify(done)}

Write the final recommendation as GitHub-flavoured markdown, plain and direct, no em dashes, no hype words. Structure:
1. "The short answer": the recommended stack in 5 to 8 lines (tool, job it does in Landfall's pipeline, rough monthly cost).
2. "What to add to the pipeline we have": concrete upgrades mapped to the pain points (voice, opening scenes, music, social cuts, polish), each with the tool, how it plugs into the scripted EDL pipeline (API/CLI/MCP), and cost.
3. "By category": for each category a compact table (tool, best for, price as seen with date, commercial use, automation, fit) and one-line verdicts.
4. "Rules for using generative video honestly": what Landfall may and may not generate, the disclosure line, EU AI Act Article 50 timing, platform labels, C2PA.
5. "What we would not buy yet", and why.
6. "Sources": every URL used, with its date.
Keep it under about 2,500 words. Every price and version must come from the reports and carry its date.`,
  { label: 'recommend', phase: 'Recommend' })

return { report, categories: done.map(d => ({ key: d.cat.key, topPicks: d.found.topPicks, revisedTopPicks: d.verified ? d.verified.revisedTopPicks : [], missed: d.verified ? d.verified.missed : [] })) }
