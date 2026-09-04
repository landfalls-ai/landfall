# Research: mobile/voice access and the connector directory, as they actually stand

Grounded against the working tree on `dev` on 2026-08-14 — file:line references, not
recollection. Where this updates or corrects `specs/086-global-connector-entry/
directory-submission.md` (written 2026-08-10), that is called out explicitly rather than
silently superseding it.

## 1. Two MCP servers exist; only one of them is relevant here

Landfall runs two structurally different MCP servers. Confusing them overstates this
feature's scope, so the distinction is recorded plainly:

| | Edge bridge | Manager connector |
|---|---|---|
| Feature | 012 | 042 (absorbed/superseded 030) + 086 |
| Transport | stdio, local machine | Streamable HTTP, hosted |
| Auth | none (local process) | OAuth 2.1, self-hosted authorization server |
| Capability | write-capable (`post_finding`, `propose_action`, `upload_artifact`, …) | read-only + one inert acknowledgement |
| Audience | the engineer actively investigating | a manager/exec who isn't |
| Tool naming | `get_brief`, `join_war_room`, … | `get_manager_brief`, `list_incidents`, … |

The tools available to a Claude Code session joined to a war room right now (the
`mcp__landfall__*` family) are the **edge bridge**. This spec is entirely about the
**manager connector** — a separate server, separate trust boundary, separate tool names.

## 2. The manager connector's tool catalog

`libs/mcp-gateway/src/tools.ts` — its own header calls this "the complete advertised
capability catalog." Ten reads (`requiredScope: 'mcp:read'`, `readOnly: true`) plus one
scoped write:

| Tool | Answers |
|---|---|
| `list_incidents` | What's ongoing right now |
| `get_incident_status` | One incident's lifecycle/severity/phase/elapsed time |
| `get_manager_brief` | The forwardable, plain-language brief — the "what's going on" tool |
| `list_open_decisions` | What's waiting on a human, and who's engaged |
| `list_closed_incidents` | Past incidents, newest-first, time-windowed (feature 081) |
| `query_org_memory` | "Have we seen this before?" — no incident needed (feature 081) |
| `get_org_memory_summary` | Overview of what org memory contains (feature 081) |
| `get_investigation_summary` | Engineer-facing phase/findings/hypothesis detail |
| `read_shared_context` | Raw timeline/findings, quarantine-excluded |
| `get_org_history` | Org memory related to one specific incident (feature 054) |
| `acknowledge_incident` (write) | "Leadership has seen this" — changes no incident state |

`ALIAS_TOOLS` (`search`/`fetch`) exist behind `MCP_CHATGPT_COMPAT` (currently `false` on
dev) purely as naming aliases for clients that expect those specific tool names — no new
capability. The write gate (`isReadOnlyTool`, `tools.ts:324-326`) is documented as the
one place any future action-exposing capability must pass through, and FR-038 requires it
always be a war-room proposal, never a direct execution.

## 3. The brief is a deterministic projection, not a model call

`buildManagerBrief()` in `libs/mcp-gateway/src/brief.ts` — file header: "NO MODEL RUNS
HERE." Assembled field-by-field from an allow-list of named projections with fixed
sentence templates; byte-identical output for identical incident state. Separates
**established** fact from **working theory** from **what isn't known yet**, and produces
one paragraph (`stakeholderUpdate`) written specifically to be forwarded or spoken as-is.
For a closed incident it leads with how it ended (feature 081's outcome-first block)
before any investigation detail.

## 4. Voice needs no Landfall-side code

Claude's and ChatGPT's voice modes sit on top of the same chat-and-tool-calling pipeline
the text app uses: client-side speech-to-text turns speech into a normal message, the
model calls an MCP tool exactly as it would from typed text, the tool returns plain text,
and the client's own text-to-speech reads it back. Landfall's connector already returns
plain, forwardable prose by design (§3). A repo-wide search for text-to-speech / speech-
synthesis code turns up nothing outside `libs/voice`, and `libs/voice` is a different,
unrelated, one-directional feature — capturing *war-room participants'* speech **into**
the incident timeline (features 020b/048/051), never serving audio **out**. Its own
`types.ts` header states transcript text is treated as untrusted data that can never
trigger an action — the opposite direction from what this feature needs, and correctly
so; nothing there should change.

**Consequence**: no audio ever reaches Landfall for the manager-connector use case. There
is no new consent, recording, or storage question raised by this feature — voice stays
entirely client-side.

**Caveat, stated rather than assumed**: whether a given client's *current* voice mode
actually invokes connector/MCP tools mid-conversation, on the account/plan tier being
tested, is a fact about that client at the moment of testing — assistant apps change this
fast. Confirm live during User Story 1 rather than trusting general knowledge of the
feature; Claude's voice mode calling MCP tools is the more established of the two as of
this writing.

## 5. What's live, what's verified, what's still open

Live on `dev` today: `MCP_GATEWAY_ENABLED=true` (`deploy/aws/envs/dev/main.tf:289`),
`MCP_CHATGPT_COMPAT=false` (`:293`, deliberately withheld "until live verification (US5)
shows that client actually needs them"). `api.landfalls.ai` and `api-dev.landfalls.ai`
both resolve and serve the connector (feature 092's DNS work landed after 042).

Verified, and by what:
- The full OAuth handshake (discovery → DCR → authorize → consent → PKCE token exchange
  → `initialize` → `tools/list` → `tools/call`, refusals, revocation, incident scoping)
  against a real, unmodified `@modelcontextprotocol/sdk` client —
  `apps/core-api/test/integration/mcp-connector.integration-spec.ts`, 25/25. This is what
  caught two real defects (a hung-request bug from an Express mount-path mismatch, and a
  wrong-advertised-`PUBLIC_BASE_URL` bug) that no in-memory test could have —
  `quickstart.md` §11.
- `curl`-level checks against live `api-dev.landfalls.ai`: discovery documents correct,
  refusal shapes correct (per `specs/OPEN-WORK.md`'s 2026-08-10 feature-086 entry).

Not verified, by design rather than oversight — `specs/042-manager-incident-companion/
tasks.md` T059–T067 and `specs/086-global-connector-entry/tasks.md` T020–T022 are all
still `[ ]`:
- Nobody has driven a real Claude or ChatGPT client through sign-in → consent → a tool
  call over the live address.
- The Claude iOS quirk found 2026-08-10 (no add-by-URL flow; must be added via claude.ai
  desktop browser, syncs to iOS as an account-level connector) is recorded but its actual
  phone-side result — does the synced connector work when tapped? — is still unrun.
- Whether ChatGPT needs the `search`/`fetch` aliases is unknown until tested.
- The production-hosting decision, branding assets, privacy policy, and the actual
  submissions themselves — all `[OPS]`-tagged, all untouched.

## 6. Two updates to `directory-submission.md`'s 2026-08-10 findings

`specs/086-global-connector-entry/directory-submission.md` is the existing companion
document this spec builds on. Re-verifying it against the current tree on 2026-08-14
surfaced two things worth recording rather than silently carrying forward unchanged:

1. **The "not a `api-dev.`-branded URL" concern is now partially, not fully, addressed.**
   That document's readiness checklist flags "A production-grade domain (not
   `api-dev.`)" as open. Feature 092 (`cli-instance-address`) has since provisioned
   `api.landfalls.ai` as a DNS alias — `deploy/aws/modules/dns` + `static_site` — onto
   the **same** EC2 instance and Caddy site block as `api-dev.landfalls.ai`
   (`api-dev.landfalls.ai, api.landfalls.ai {` is one Caddy block per feature 092's
   research). So the *URL* no longer visibly says "dev," and the environment behind it
   is not merely the interim evaluation deployment from feature 035 either: feature 092
   settled that question as its Q2, and `deploy/aws/envs/dev/main.tf` carries the answer
   in the comments above `module "static_site_web"` / `module "dns_record_api_stable"`
   ("this environment IS production") and on `module "budget_action"`, whose `MANUAL`
   approval model exists *because* of that promotion. It is not an `envs/prod` apply with
   a separate RDS/HA posture, and there is no plan to create one for this submission —
   this environment is what the project runs live and treats as production, and the
   branch named `main` is a release branch nothing deploys from. FR-003 records that as
   the decision (2026-09-04) rather than reopening it; a future `envs/prod` apply would be
   the only reason to revisit.
2. **The tool-annotations gap that document flagged is confirmed closed** (PR #1312,
   already noted in that document as done) — re-verified present in the current
   `tools.ts`, not just claimed.

Everything else in that document's readiness checklist and portal walkthrough was
re-read and found still accurate as of this writing; it is not duplicated here in full —
see it directly for the compliance-acknowledgment notes and the step-by-step portal
description.
