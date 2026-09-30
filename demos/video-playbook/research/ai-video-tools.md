# Landfall marketing video: which AI tools to use (checked 2026-09-30)

> How this was made: seven researchers, one per category, each followed by an adversarial fact-checker that re-checked
> versions, prices and commercial terms, then one recommendation (`pipeline/6-ai-video-tools-research.js`; the raw
> category reports and the corrections are in `pipeline/runs/ai-video-tools-research.json`). The web search quota ran
> out during the run, so the evidence is mostly vendor pages, docs, terms and release notes fetched directly. The
> claims about our own tooling (ffmpeg 9.0.1 with no `drawtext` but with `sidechaincompress` and `loudnorm`, Playwright
> ^1.62.0, `browser_rec.mjs --cursor`, `compose.py` crop zooms, Node 22) were re-checked on this machine. Prices and
> terms move quickly: re-check any line before paying for it.

These findings come from vendor pages, docs, terms, GitHub and npm, all fetched on 2026-09-30. Every research pass ran out of web searches, so the only independent quality data here is the Artificial Analysis leaderboards. "Unverified" means none of the pages we read confirmed the point. All prices below were seen on 2026-09-30 unless another date is given.

## 1. The short answer

1. **Extend the EDL pipeline we already have.** Turn Playwright's click coordinates into eased zooms, and use ffmpeg `crop`, `sidechaincompress` and `loudnorm` for 9:16 and 1:1 cuts and for ducking music under the voice. Job: polish, social cuts, mixing. Cost: $0.
2. **HyperFrames 0.8.96** (HeyGen, Apache-2.0, released 2026-09-30). Job: animated opening scenes, captions and on-screen text, and 9:16 versions of those scenes, rendered locally and cut into the EDL. Cost: $0.
3. **ElevenLabs Creator.** Job: narration on Eleven v4 (released 2026-09-28), music beds on Music v2.5, and sound effects. Cost: $22/month ($11 the first month).
4. **Chatterbox** (Resemble AI, MIT). Job: a local voice to test against ElevenLabs before paying for more. It watermarks its output. Cost: $0.
5. **Veo 3.1 Fast on Vertex AI, with audio off.** Job: labelled illustration b-roll only. Cost: $0.10/s at 1080p, about $10 per 100 generated seconds.
6. **Cap Desktop License plus VHS.** Job: recording the Edge macOS app, and scripted terminal takes. Cost: Cap is $29/year or $58 lifetime; VHS is free.
7. **c2patool, the EU "AI" icon and YouTube's `containsSyntheticMedia` field.** Job: disclosure that people can see and machines can read. Cost: $0 (the cost of a trust-list signing certificate is unverified).

Rough total: about $25 a month, plus single-digit dollars of usage per video.

## 2. What to add to the pipeline we have

### Voice (today it sounds synthetic)
- **The gap is measurable.** On the Artificial Analysis Speech Arena (Sept 2026), Kokoro 82M ranks #49 (Elo 1064) and Eleven v4 ranks #1 (Elo 1316). Kokoro's last commit was 2025-08-06.
- **Run a listening test on one real script** with four voices:
  - Chatterbox-Turbo, run locally (clones from about 10 s of audio, supports `[laugh]` tags, adds a PerTh watermark).
  - Eleven v4 with an Instant clone.
  - An ElevenLabs Professional Voice Clone on Multilingual v2.
  - The founder's real voice.
- **Two things to check before choosing ElevenLabs:**
  - A Professional Voice Clone trains automatically only on Multilingual v2, Flash v2.5 and Turbo v2.5. Whether it runs on v4 is unverified.
  - ElevenLabs documents v4 through its Text to Dialogue API, so confirm which endpoint the build script should call.
- **Cloning the founder's own voice for voiceovers is exempt from YouTube's label.** Landfall's own disclosure line still applies.
- **How it plugs in:** swap the Kokoro call in the build script for a REST call, or use ElevenLabs CLI v1.4.0 (released 2026-09-25; `brew install elevenlabs/tap/elevenlabs`; JSON output and `--dry-run`).
  - `/v1/text-to-speech/{voice_id}/with-timestamps` returns per-character timings, which can drive the captions.
  - For interactive use there is a hosted MCP server at `api.elevenlabs.io/v1/mcp`. The local MCP server was archived on 2026-08-20.
- **Cost:**
  - Creator is $22/month and includes one Professional Voice Clone slot.
  - API v4 is $0.08 per 1K characters at list price, or $0.022 until 2026-10-12, so render locked scripts before that date.
  - A 60 s script (about 900 characters) costs about $0.07 at list price.
- **Turn on the training opt-out.** Without it, the ElevenLabs terms (2026-03-31) grant ElevenLabs a perpetual licence to your content.
- **Keep Kokoro for timing drafts.** Do not swap in Fish S2 Pro, Voxtral TTS or Breeze TTS 2: their licences are non-commercial.

### Opening "problem" scenes (today they are static slides)
- **What HyperFrames does:** it renders HTML, CSS and GSAP to MP4 through headless Chrome and FFmpeg.
  - Our slides are already HTML in navy and IBM Plex, so they animate with little rework.
  - Chrome also renders the text our ffmpeg cannot: the local build has no `drawtext` (`demos/recording/README.md` says so).
- **Setup:**
  - `claude plugin marketplace add heygen-com/hyperframes`, then `claude plugin install hyperframes@hyperframes`. Needs Node 22+.
  - Render with `npx hyperframes render`, then cut the MP4 into the EDL.
- **Pin version 0.8.96.** Three versions were released on 2026-09-30 alone.
- **Run it with `--local-only` and name every provider yourself:**
  - Its media-use skill defaults to signing in to HeyGen.
  - Its preflight stops and waits for a human to choose.
  - Its no-credential music fallback is Meta MusicGen, whose weights are CC-BY-NC 4.0 (non-commercial).
- **Draw the "incident fragments across Slack, Teams, Zoom and DMs" scene in code:** generic chat bubbles, with labels in exact type. That way nothing in the scene is generated.
- **Fallback:** Remotion 4.0.530 (2026-09-29), free for companies of up to 3 people, with 12 official Agent Skills.

### Music (none today)
- **Use ElevenLabs Music `music_v2_5` on the same Creator account** ($0.15/min; available in the API since 2026-09-14).
  - The Music terms (2026-05-26) allow ads and online use, except film, TV, radio and studio games. Streaming rights start at Creator.
  - Outputs are not unique to us, so never register one for Content ID.
  - Check that our key can actually call v2.5. The Music v2 blog post (updated 2026-09-22) still says API access is "coming soon".
- **Mix in ffmpeg:** `sidechaincompress` ducks the music under the narration and `loudnorm` sets the loudness. Both filters exist in the local ffmpeg 9.0.1.
- **Fallbacks:**
  - Lyria 3.5 through the Gemini API, $0.08/song (released 2026-09-03). It scores higher in blind votes (1076 against 1010), but it carries a SynthID watermark, has no stated commercial terms and is not on Google's indemnity list. Read the terms before using it.
  - Stable Audio 3.0 Medium: local, trained on licensed data, and we own the outputs while revenue is under $1M.
- **Any AI-generated music needs the YouTube disclosure.** The human-made alternative is Epidemic Sound Pro, which allows ads only on Pro or Enterprise (price unverified).

### Social cuts (no vertical versions today)
- **Add a focus box per segment to the EDL JSON.** Playwright already knows every click and selector rectangle. Crop and scale with ffmpeg to 9:16 and 1:1.
- **Watch legibility.** A 9:16 crop of 1920x1080 leaves only 608x1080 source pixels. Either record at a higher device scale factor, or build a native 1080x1920 layout in HyperFrames (a UI band plus a title band).
- **Take caption text from the script,** timed by ElevenLabs `with-timestamps` or Kokoro-FastAPI `/dev/captioned_speech`, and render the captions in HyperFrames.
  - Paid option: the VEED Subtitles API on fal. It costs $0.10 (basic) or $0.20 (dynamic) per minute up to 1080p, with a 1-minute minimum. It accepts our SRT and IBM Plex Sans or Mono.
- **Format:**
  - Launch cuts of 30-90 s, with the product on screen in the first seconds.
  - Vertical Shorts as founder or engineer opinion clips, not squeezed-down launch videos.
  - This is the researcher's reading of the Linear, Cursor, Resend, Raycast, Warp and Vercel channels. It was not re-checked.

### Polish (no smooth zoom or cursor today)
- **Most of this is already in the repo:**
  - `demos/recording/browser_rec.mjs` records with Playwright `page.screencast`.
  - `--cursor` draws a pointer in the page that glides to each target.
  - Every action is logged to JSONL with `epoch_ms`.
  - `compose.py` already has crop "zoom" segments, but they are hard cuts.
- **Two changes finish the job:**
  - Log each click's x/y (today only the selector is logged).
  - Ease between crop rectangles in `compose.py`: zoom in, hold, zoom out.
- **Playwright features we already have:** the repo pins `@playwright/test` ^1.62.0, so the `showActions` cursor option (1.61, 2026-06-15) and `showChapter`/`showOverlay` (1.59, 2026-04-01) are available.
- **Reference code for the easing:** Cap's cap-demo `SKILL.md` (2026-08-11) and OpenScreen's MIT code. OpenScreen itself is archived.
- **Cap Desktop 0.6.0** (2026-09-15) covers what Playwright cannot record: the Edge macOS app and native windows.
  - It has a JSON CLI, `cap mcp serve`, and `cap agents install --target claude`.
  - Automatic zoom needs Cap's own click data. An imported MP4 gets manual zooms only.
- **VHS v0.12.1** (2026-09-24, MIT) records repeatable real terminal takes from `.tape` files.
- **Hosted fallback: Tella Pro,** $13/user/month billed annually.
  - Upload with `POST /v1/sources`, then apply up to 200 zooms, overlays or sound effects in one `apply_video_edits` MCP call.
  - It accepts custom `.ttf`/`.otf` fonts. It has no text-to-speech.

## 3. By category

### Generative video (labelled illustration only)
| Tool | Best for | Price | Commercial use | Automation | Fit |
|---|---|---|---|---|---|
| Veo 3.1 Fast, Vertex AI, audio off | Atmospheric b-roll, 16:9 and 9:16 | $0.10/s at 1080p | GA, on Google's indemnity list | SDK, genmedia MCP | High |
| Veo 3.1 Lite, audio off | Drafts | $0.05/s at 1080p | Preview; no indemnity, no reference images | SDK | Drafts |
| Veo 3.1, Gemini Developer API | Quick tests | Fast $0.12/s, Lite $0.08/s at 1080p (audio always on) | Paid tier not used for training; no indemnity | SDK | Medium |
| Kling 3.0 via fal | One motif held across several shots | $0.112/s at 1080p with audio off | Kling terms unverified | fal hosted MCP | Medium-high |
| Moonvalley Marey via fal | Shots for paid ads | $1.50 per 5 s | Vendor says trained on licensed data | fal | Medium |
| Runway API | One key for many models | Gen-4.5 $0.12/s | Perpetual licence to train on inputs and outputs (terms 2026-09-15) | SDK, MCP | Text prompts only |
| Luma Ray 3.2 | HDR b-roll | $1.20 per 5 s at 1080p | Paid subscription only; may train on inputs | API | Low |
| Sora 2 | Nothing | API shut down 2026-09-24 | n/a | none | None |

Verdict: use Veo Fast on Vertex, and keep fal as the aggregator for everything else.

### Demo and screen recording
| Tool | Best for | Price | Commercial use | Automation | Fit |
|---|---|---|---|---|---|
| Playwright `page.screencast` (in repo) | Real product capture | $0 | Our own footage | Already scripted | High |
| Cap 0.6.0 | Edge app, native windows | $29/yr or $58 lifetime | Needs the paid licence | CLI, MCP, Claude skill | High |
| Tella | Hosted polish of MP4s | $13/user/mo, billed annually | Terms not reviewed | API, MCP | Fallback |
| Screen Studio 3.7.5 (2026-08-05) | Recording by hand | $29/mo monthly, $9/mo billed yearly | Not stated | none | Low |
| Recordly v1.4.0 (2026-09-08) | Free manual polish | Free, AGPL-3.0 | Yes | none | Low |
| Clueso | Narrated tutorials | Business $120/mo billed yearly | No watermark from Solo up | MCP | Low |

Verdict: build the zooms in-house, and use Cap only for surfaces Playwright cannot reach.

### Avatars, dubbing, localization
| Tool | Best for | Price | Commercial use | Automation | Fit |
|---|---|---|---|---|---|
| HeyGen video translation | Lip-synced translation of real founder footage | $0.81/min (Speed), $1.50/min (Precision) | Paid plans own output; HeyGen may train on content | API v3, CLI; the MCP needs a web plan (Creator $29/mo) | Medium |
| ElevenLabs Dubbing | Re-voicing into other languages | v2 $2.20/min (Alpha); v1 unwatermarked $0.50/min | Paid plans | API | Medium |
| Sync Labs | Lip sync on dubbed footage | $5-249/mo plus about $0.04-0.05/s | Watermark removed from the $19 plan | SDKs | Medium |
| HeyGen Avatar V twin | Not recommended | $7.20/min | Must be labelled | API | No |
| Synthesia | Training content | Creator $64/mo annual, $89 monthly | Stock avatars barred from paid ads | API, MCP (beta) | No |

Verdict: no synthetic presenter. Localize only real footage of the founder.

### Editing, captions, repurposing
| Tool | Best for | Price | Commercial use | Automation | Fit |
|---|---|---|---|---|---|
| In-house ffmpeg + HyperFrames | 9:16 and 1:1 from the EDL focus boxes | $0 | Own | Scripted | High |
| VEED Subtitles (fal) | Styled captions | $0.10-0.20 per minute | Terms unverified | REST | Medium-high |
| Submagic | Hook titles, music bed | Business $41/mo annual (100 API min) | No licence grant over user content found | REST, MCP | Medium |
| Descript Creator | Finishing seat | $24/mo annual, $35 monthly | Trains on content unless you opt out | API, CLI, MCP | Optional |
| OpusClip | Clipping long recordings | Pro $14.50/mo annual | Paid plans | API, MCP | Low |
| CapCut | Nothing | Price not published | Materials-licence trap | none | Avoid |

Verdict: keep reframing in-house, and add VEED only if we want a creator-style caption look.

### Voice and music
| Tool | Best for | Price | Commercial use | Automation | Fit |
|---|---|---|---|---|---|
| ElevenLabs Eleven v4 | Final narration | Creator $22/mo; API $0.08/1K chars | Paid plans only | REST, CLI, hosted MCP | High |
| Chatterbox | Local A/B test | Free | MIT, watermarked | Python | High |
| Cartesia Sonic-3.6 (2026-08-27) | Second paid voice | Pro $5/mo | From Pro; ownership terms unverified | API, hosted MCP | Medium-high |
| Gemini 3.8 Flash TTS (2026-09-22) | Cheap cloud voice | $0.50 in / $9 out per 1M tokens until 2026-12-31 | Google claims no ownership | SDK | Medium |
| ElevenLabs Music v2.5 | Music beds | $0.15/min | Ads allowed; streaming from Creator | API, CLI | High |
| Stable Audio 3.0 Medium | Local, licence-clean bed | Free under $1M revenue | Outputs owned | Python | Medium |
| Suno v6 | Nothing | Pro $10/mo or $96/yr | UMG and Sony still suing | No API | Avoid |

Verdict: ElevenLabs for voice and music, with Chatterbox as the local baseline.

### Programmatic and agent-driven video
| Tool | Best for | Price | Commercial use | Automation | Fit |
|---|---|---|---|---|---|
| HyperFrames 0.8.96 | Animated scenes, captions, 9:16 | Free | Apache-2.0 | CLI, Claude Code plugin | High |
| Remotion 4.0.530 | Fallback | Free up to 3 people; $25/seat/mo from 4 | Source-available | 12 Agent Skills, Lambda | Medium |
| VHS v0.12.1 | Terminal takes | Free | MIT | CLI | Medium |
| Shotstack, Creatomate, JSON2Video | Hosted JSON rendering | Shotstack $0.20/min from $39/mo | Paid plans | CLI or MCP | Low |

Verdict: HyperFrames sits beside the ffmpeg compositor; it does not replace it.

### Disclosure tooling
| Tool | Best for | Price | Commercial use | Automation | Fit |
|---|---|---|---|---|---|
| c2patool v0.28.1 (2026-09-28) | Machine-readable provenance | Free | Yes | CLI | High |
| EU "AI" icon | Visible label | Free, no attribution required | Yes | SVG/PNG overlay | High |
| YouTube `status.containsSyntheticMedia` | Disclosure at upload | Free | YouTube says it has no effect on reach or monetization | Data API v3 | High |

Verdict: all three are free and scriptable, so adopt all three.

## 4. Rules for using generative video honestly

- **Landfall may generate:**
  - Atmospheric b-roll: storm, sea, shore, a pager at 3 a.m.
  - Abstract illustration.
  - Narration and music, disclosed.
- **Landfall may not generate:**
  - Product UI, dashboards or terminals.
  - Realistic Slack, Teams or Zoom screens or logos.
  - Realistic people or presenters.
  - Video-to-video edits of real recordings (Runway Aleph, Gemini Omni editing, Luma Modify).
  - Descript's Regenerate, smooth jump cuts or Extend on demo seconds, because they synthesize frames.
- **Put every app name and label in the overlay layer, never in a prompt.**
- **Never remove a vendor's watermark or C2PA data.** Under the EU Code of Practice (Measure 1.2), generator providers ban removal in their terms.
- **The disclosure line:** "Simulated outage. Narration synthesized. Illustration scenes AI-generated."
  - Show it on screen long enough to read. The FTC's small-business FAQ says a brief video superscript is not likely to be effective.
  - Repeat it on the end card, in the description and in the transcript.
- **Label every AI scene visibly:** the EU icon plus the text "AI illustration", in the top-right corner, for the whole scene.
- **EU AI Act Article 50 has applied since 2026-08-02.**
  - Generative systems placed on the market before that date have until 2026-12-02 to mark their outputs (Art. 50(2)).
  - The Article 50 guidelines went final on 2026-07-20, and the Code of Practice on 2026-06-10.
  - The AI Omnibus (in force 2026-07-27) did not move the 2026-08-02 date.
  - The full labelling duty applies to deepfakes: content that resembles real persons, objects, places or events and would falsely appear authentic. Keeping the illustration scenes stylized keeps them outside that definition.
  - Whether running a local TTS makes Landfall a "provider" is a question for a lawyer.
- **Platforms:**
  - YouTube: set `containsSyntheticMedia` for realistic synthetic content and for AI-generated music. YouTube may also apply its label automatically when it reads C2PA data.
  - LinkedIn shows a C2PA icon, including on single-image and single-video sponsored posts.
  - TikTok (since 2024-05-09) and Meta (since 2024) label AI content. Their 2026 rules for ads are unverified.
- **C2PA:**
  - Sign after the final ffmpeg pass, because re-encoding drops any earlier manifest.
  - Mark the whole cut `compositeSynthetic`, the product footage ingredients `screenCapture`, and the AI clips `trainedAlgorithmicMedia`.
  - Expect platforms to label the whole video as AI as a result, and accept that deliberately.
  - A self-signed certificate is fine for testing. A signature on the C2PA Trust List is a conformance question, not a simple purchase.
- **New York S8420-A** (in force about 2026-06-09) requires disclosure of generated on-screen performers in ads, with penalties of $1,000 and then $5,000. A voice-only narrator most likely falls outside it.
- **Claims need evidence.** The FTC finalized $930,000 in orders against Cox Media Group and two other firms on 2026-08-27 for false AI capability claims. Any MTTR or speed claim needs a reasonable basis, and demo data must be labelled simulated.

## 5. What we would not buy yet

- **Avatar presenters** (Synthesia, Colossyan, D-ID, Tavus, Hedra, a HeyGen twin). Engineers on Hacker News flagged an AI-avatar "chief engineer" post as deceptive (story 48004380, 2026-05-04). A presenter also breaks our real-product rule.
- **Suno and Udio.** Suno has no API and is still being sued. Udio has had downloads switched off since 2025-10-29.
- **CapCut.** Mixing one non-commercial asset into a video makes the whole video non-commercial, and its terms take a perpetual licence to what we upload.
- **Captions/Mirage, OpusClip and Riverside.** They are built for talking heads. OpusClip bills a 10-minute minimum per API project.
- **Hosted render APIs** (Shotstack, Creatomate, JSON2Video). They duplicate a compositor that already works, and they need our footage uploaded.
- **A Runway subscription.** Its training licence rules out product frames, and Veo on Vertex costs the same or less.
- **Screen Studio, Clueso, Trupeer and the interactive-demo platforms** (Arcade, Supademo, Storylane, Navattic). They are either GUI-only or solve a need we do not have yet.
- **Adobe Firefly or Premiere, and Descript as the backbone of the pipeline.** Both are subscriptions around GUI or generative tools. Descript is fine as an optional seat, with training turned off.

## 6. Sources

Our own repo, read 2026-09-30: `demos/recording/browser_rec.mjs`, `demos/recording/compose.py`, `demos/recording/README.md`, `package.json`.

**Generative video** (2026-09-30 unless noted):
- https://ai.google.dev/gemini-api/docs/pricing (updated 2026-09-24)
- https://ai.google.dev/gemini-api/docs/veo
- https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing
- https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/veo/3-1-generate (updated 2026-09-28)
- https://cloud.google.com/terms/generative-ai-indemnified-services (modified 2026-07-20)
- https://ai.google.dev/gemini-api/terms (updated 2026-04-28)
- https://github.com/GoogleCloudPlatform/genmedia-creative-studio
- https://fal.ai/mcp
- https://fal.ai/models/fal-ai/kling-video/v3/pro/text-to-video
- https://app.klingai.com/global/dev/pricing
- https://fal.ai/models/moonvalley/marey/t2v
- https://docs.dev.runwayml.com/guides/pricing/
- https://runway.com/terms-of-use (updated 2026-09-15)
- https://lumalabs.ai/api/pricing
- https://lumalabs.ai/legal/tos (updated 2026-05-14)
- https://developers.openai.com/api/docs/deprecations

**Demo and recording** (2026-09-30):
- https://cap.so/pricing
- https://github.com/CapSoftware/Cap/releases/tag/cap-v0.6.0 (2026-09-15)
- https://github.com/CapSoftware/Cap/blob/main/apps/cli/README.md
- https://github.com/CapSoftware/Cap/blob/main/apps/web/content/docs/recording/studio-mode.mdx
- https://github.com/microsoft/playwright/releases (v1.59.0 2026-04-01, v1.61.0 2026-06-15)
- https://screen.studio/
- https://screen.studio/changelog
- https://www.tella.com/pricing
- https://www.tella.com/changelog
- https://github.com/webadderallorg/Recordly
- https://github.com/siddharthvaddem/openscreen
- https://www.clueso.io/pricing
- https://github.com/charmbracelet/vhs

**Avatars and dubbing** (2026-09-30):
- https://help.heygen.com/en/articles/10060327-heygen-premium-credits-explained (updated 2026-09-16)
- https://developers.heygen.com/mcp/overview.md
- https://www.heygen.com/terms (2026-07-23)
- https://www.synthesia.io/pricing
- https://www.synthesia.io/legal/acceptable-use-policy (2024-02-23)
- https://elevenlabs.io/docs/capabilities/dubbing
- https://sync.so/pricing
- https://hn.algolia.com/api/v1/items/48004380 (story 2026-05-04)

**Editing** (2026-09-30):
- https://www.descript.com/pricing
- https://www.descript.com/api
- https://help.descript.com/account-and-app-settings/data-privacy.md
- https://fal.ai/models/veed/subtitles
- https://www.submagic.co/pricing
- https://www.opus.pro/pricing
- https://www.capcut.com/clause/material-license-agreement (2026-01-22)
- https://www.capcut.com/clause/terms-of-service (2026-04-15)
- https://raw.githubusercontent.com/remsky/Kokoro-FastAPI/master/README.md

**Voice and music** (2026-09-30 unless noted):
- https://elevenlabs.io/pricing
- https://elevenlabs.io/pricing/api
- https://elevenlabs.io/blog/eleven-v4 (2026-09-28)
- https://elevenlabs.io/docs/models
- https://elevenlabs.io/docs/product-guides/voices/voice-cloning/professional-voice-cloning
- https://elevenlabs.io/terms-of-use (2026-03-31)
- https://elevenlabs.io/eleven-music-model-specific-terms (2026-05-26)
- https://elevenlabs.io/docs/changelog
- https://elevenlabs.io/blog/introducing-music-v2 (updated 2026-09-22)
- https://elevenlabs.io/blog/elevenlabs-cli-v1 (2026-08-24)
- https://github.com/elevenlabs/elevenlabs-mcp (archived 2026-08-20)
- https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps
- https://artificialanalysis.ai/text-to-speech/leaderboard (Sept 2026)
- https://artificialanalysis.ai/music/leaderboard/instrumental
- https://github.com/resemble-ai/chatterbox
- https://cartesia.ai/pricing
- https://ai.google.dev/gemini-api/docs/music-generation
- https://github.com/hexgrad/kokoro
- https://stability.ai/license
- https://stability.ai/news-updates
- https://www.epidemicsound.com/pricing/
- https://suno.com/pricing
- https://en.wikipedia.org/wiki/Suno_AI
- https://www.udio.com/blog/a-new-era (2025-10-29)
- https://github.com/facebookresearch/audiocraft

**Programmatic** (2026-09-30):
- https://github.com/heygen-com/hyperframes
- https://registry.npmjs.org/hyperframes
- https://www.remotion.pro/license
- https://www.remotion.dev/docs/ai/skills
- https://shotstack.io/pricing/

**Disclosure** (2026-09-30 unless noted):
- https://digital-strategy.ec.europa.eu/en/faqs/transparency-obligations-under-article-50-ai-act (updated 2026-07-24)
- https://digital-strategy.ec.europa.eu/en/library/guidelines-transparency-obligations-providers-and-deployers-ai-systems (2026-07-20)
- https://digital-strategy.ec.europa.eu/en/policies/code-practice-ai-generated-content (updated 2026-07-31)
- https://digital-strategy.ec.europa.eu/en/policies/eu-icons-labelling-ai-generated-content (updated 2026-09-24)
- https://ec.europa.eu/newsroom/dae/redirection/document/129555 (2026-06-10)
- https://support.google.com/youtube/answer/14328491
- https://developers.google.com/youtube/v3/docs/videos (updated 2026-09-16)
- https://www.linkedin.com/help/linkedin/answer/a6282984
- https://newsroom.tiktok.com/en-us/partnering-with-our-industry-to-advance-ai-transparency-and-literacy (2024-05-09)
- https://github.com/contentauth/c2patool
- https://c2pa.org/conformance/
- https://cv.iptc.org/newscodes/digitalsourcetype/
- https://www.nysenate.gov/legislation/bills/2025/S8420/amendment/A
- https://www.ftc.gov/business-guidance/resources/advertising-faqs-guide-small-business
- https://www.ftc.gov/news-events/news/press-releases/2026/08/ftc-finalizes-orders-cox-media-group-two-other-firms-settling-charges-they-deceived-customers-about (2026-08-27)