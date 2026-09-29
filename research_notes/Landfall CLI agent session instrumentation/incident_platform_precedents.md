# Incident-platform and collaborative-agent precedents for bridging a live incident with a local coding agent (state as of 29 September 2026)

Source-access note for the report writer: this session's egress proxy blocked direct fetches of most vendor sites (incident.io and docs.incident.io, rootly.com, grafana.com, docs.sentry.io, cursor.com, devin.ai, ampcode.com, docs.warp.dev, honeycomb.io, pagerduty.com, factory.ai, coder.com, entire.io, slack.com, thenewstack.io, news.ycombinator.com, reddit.com). Each finding carries a tag: **[direct]** means I read the page, the code, or the registry record myself. That covers GitHub repositories cloned at their current HEAD, code.claude.com, claude.com, docs.datadoghq.com, datadoghq.com, the PyPI and npm registries, and Warp's docs source on GitHub. **[excerpt]** means the claim comes from a search-engine excerpt of the cited URL, not from a full read. Give [excerpt] claims less weight.

---

## Key Question 1: Do incident and observability vendors ship a CLI, IDE extension, MCP server or coding-agent plugin that joins an incident, pushes incident context into a local coding agent, observes the engineer's investigation, or proposes sharing findings back? What is the exact mechanism?

### Takeaway
As of September 2026 every major vendor ships an MCP server, and most now also ship an official Claude Code plugin (a bundled MCP server plus skills). The dominant mechanism is **pull**: the local agent queries the vendor, triggers a vendor-hosted investigation, or writes back through explicit tool calls that a human approves. Only **incident.io** ships a persistent local companion that binds a coding agent to a live incident. Its macOS app "pins" the active incident, syncs the AI investigation to local files in the background, and lets the agent post findings to the incident channel. Even there, posting is explicit and requested by the user. No vendor observes the engineer's local session in order to infer findings or propose them. The nearest thing to observation is **Rootly's plugin hook**, which watches the agent's own `git commit`/`git push` calls and warns about active SEV-1s.

### Cited Findings

#### Cross-vendor snapshot: Anthropic's official Claude Code plugin marketplace (read directly on 2026-09-29)
- The official `claude-plugins-official` marketplace manifest lists 314 plugins. Incident and observability entries: `incident-io` (source incident-io/skills), `pagerduty` (PagerDuty/claude-code-plugins), `rootly` (Rootly-AI-Labs/rootly-claude-plugin), `datadog` (datadog-labs/claude-code-plugin), `grafana-assistant`, `grafana-cloud-mcp` and `grafana-mcp` (grafana/ai-marketplace), `sentry` and `sentry-cli`, `newrelic`, `dynatrace`, `honeycomb`, `aws-agents-for-devsecops` ("Investigate incidents…"), and `slack`. No entry exists for FireHydrant, Resolve.ai, Traversal, Cleric, Komodor, Causely, Harness, Parity or Ciroos. **[direct]** — [marketplace.json](https://raw.githubusercontent.com/anthropics/claude-plugins-official/main/.claude-plugin/marketplace.json)

| Vendor | What bridges to a local coding agent (shipped) | Status / dates | Writes back into the incident? | Source |
|---|---|---|---|---|
| incident.io | Remote MCP, Claude Code/Codex plugin (skills + MCP), macOS app with pin, background investigation sync and "post findings to channel" | Remote MCP public beta for paying customers since 31 Mar 2026; Investigations still Private Beta; macOS app date not found | Yes, explicit agent tool calls (updates, snippets, findings to the channel) | [changelog](https://incident.io/changelog/remote-mcp-server) [excerpt]; [desktop app docs](https://docs.incident.io/ai/desktop-app) [excerpt]; [plugin repo](https://github.com/incident-io/skills) [direct] |
| Rootly | Hosted MCP (OAuth); Claude Code plugin with commands, agents and hooks | MCP on PyPI since 17 Mar 2025 (v2.3.20 on 14 Sep 2026) | Yes, gated by an explicit "yes" in the skills | [MCP repo](https://github.com/Rootly-AI-Labs/Rootly-MCP-server), [plugin](https://github.com/Rootly-AI-Labs/rootly-claude-plugin), [PyPI](https://pypi.org/project/rootly-mcp-server/) [direct] |
| PagerDuty | Local MCP (write tools off by default), hosted MCP (OAuth), plugin for pre-commit risk scoring | Local MCP on PyPI since 14 Jul 2025 (v1.1.0 on 7 Jul 2026) | Only with `--enable-write-tools` | [repo](https://github.com/PagerDuty/pagerduty-mcp-server), [plugin](https://github.com/PagerDuty/claude-code-plugins) [direct] |
| Datadog | Remote MCP (GA), Claude Code plugin (Preview), `investigator` toolset to trigger and steer Bits investigations (Preview), Pup CLI | MCP Preview Jun 2025, GA 9 Mar 2026 | Notebooks and cases yes; no incident-timeline write tool listed | [docs](https://docs.datadoghq.com/mcp_server/) [direct]; [GA release](https://www.globenewswire.com/news-release/2026/03/09/3251890/0/en/Datadog-Launches-MCP-Server-to-Provide-AI-Agents-with-Secure-Real-Time-Access-to-Unified-Observability-Data.html) [excerpt] |
| Grafana | OSS and Cloud MCP (Incident and Sift tools), Assistant CLI over A2A, Assistant Tunnel (cloud agent runs tools on your laptop) | CLI + Tunnel public preview 13 Mar 2026; Cloud MCP + gcx GA 27 Jul 2026 | Via MCP incident tools | [skill](https://github.com/grafana/ai-marketplace) [direct]; [whats-new](https://grafana.com/whats-new/2026-03-13-grafana-assistant-cli-and-assistant-tunnel-now-in-public-preview/) [excerpt] |
| Sentry | MCP; Seer hands off root cause and plan to Claude Code, Cursor or Copilot; Claude Agent integration | Claude Agent announced 8 Apr 2026, now GA | Seer writes PRs, not incident rooms | [coding agents docs](https://docs.sentry.io/integrations/coding-agents/) [excerpt] |
| Honeycomb | MCP; Canvas agent over MCP with a shared `investigation_id`; multi-agent Canvas with claims and activity narratives | Canvas multiplayer update 2026 (see below) | Canvas is the shared record | [blog](https://www.honeycomb.io/blog/multi-agent-collaboration-on-shared-canvas) [excerpt] |
| New Relic | Hosted MCP (preview), Claude Code plugin (skills only) | MCP still "preview" | Not documented | [plugin](https://github.com/newrelic/claude-code-plugin) [direct] |
| Dynatrace | Hosted MCP + plugin with 30 skills | Plugin in Anthropic marketplace | Not documented | [blog](https://www.dynatrace.com/news/blog/bring-real-time-production-insights-into-claude-code-with-the-dynatrace-mcp-server/) [excerpt] |
| FireHydrant (Freshworks) | MCP server (beta) | Beta 23 Jul 2025; Freshworks closed the acquisition Jan 2026 | Create or update incidents via MCP | [X post](https://x.com/FireHydrant/status/1948075851758875051) [direct date]; [deal](https://vectorshift.ai/research/deals/freshworks-firehydrant-2026) [excerpt] |
| Resolve.ai, Traversal, Komodor, Causely, Harness, Cleric, Parity, Ciroos | MCP or plugin claims (details below); Cleric and Parity are Slack-first | Mostly undated | None documented | see per-vendor notes |

#### incident.io (the closest precedent)
- **Remote MCP.** "In March 31, 2026, incident.io released an officially supported remote MCP server". It follows an open-source local prototype released "in August" (2025). Access covers incidents, alerts, on-call, catalog and workflows, plus "tools that can communicate with the incident.io Agent". It opened as a Public Beta for all paying customers. Authentication is user-based OAuth, which inherits the user's permissions, or API keys. **[excerpt]** — [incident.io changelog: MCP Server](https://incident.io/changelog/remote-mcp-server)
- **`investigation_sync` tool.** It "downloads the full investigation filesystem as an archive, which includes all findings, checks, conversation history, and evidence", and it is meant for "a coding agent that cross-references investigation findings with code changes". **[excerpt]** — [Remote MCP docs](https://docs.incident.io/ai/remote-mcp)
- **macOS app, the key mechanism.** Pin an incident "to set it as the active one your coding agent works on". You can pin "from the app, by acknowledging an escalation prompt, or by asking your agent to do it for you"; "While pinned, your agent treats it as the active incident". "If your organization has Investigations enabled, pinning an incident also syncs its investigation data to your machine in the background, and your coding agent reads findings, checks, and evidence as local files alongside your codebase." You can "share findings without leaving your terminal by posting updates, snippets, and findings directly to the incident channel via the MCP". The app "has everything the remote MCP has, plus native notifications, integration installers, and richer support for investigations", with "direct integrations with Claude Code, Codex, Cursor, or a custom agent". Pinning "turns the notch on your Mac into a live and interactive view of the incident". Investigations are "in Private Beta". **[excerpt]** — [macOS app docs](https://docs.incident.io/ai/desktop-app); [incident.io for Mac changelog](https://incident.io/changelog/incident-io-for-mac)
- **`/incident` in Claude Code.** "`/incident INC-19672`" "connects your Claude Code session directly back into the incident and synchroniz[es] all of the investigation from Investigations into the context". **[excerpt]** — [How it feels to run an incident with Investigations](https://incident.io/blog/how-it-feels-to-run-an-incident-with-ai-sre)
- **Official plugin (public repo, version `1.20260929.920`).** It bundles the MCP (`"url": "https://mcp.incident.io/mcp"`) plus skills: architecture, architecture-author, doctor, extensions, skill-authoring and talking-to-the-user. It has **no hooks and no `/incident` command in the public repo**. It ships Claude Code and Codex manifests. The same skills run in "Coding agent on your machine" (via the bundled MCP) and in "incident.io hosted agents" ("Native tools with the same capabilities"). **[direct]** — [incident-io/skills](https://github.com/incident-io/skills)
- **Interruption guidance inside the plugin.** The talking-to-the-user skill says the user gets "only what changes what they do next: a decision that is theirs, an action only they can take, a blocker…". It also says: "each reply ends with the one thing the user does now… One step, never a list"; "Every creation is proposed and confirmed before it's made". **[direct]** — [talking-to-the-user SKILL.md](https://github.com/incident-io/skills/blob/main/plugins/incident-io/skills/talking-to-the-user/SKILL.md)
- **AI SRE in Slack.** The multi-agent investigation runs parallel searches and presents "actionable reports in Slack within 1-2 minutes". **[excerpt]** — [ZenML LLMOps DB: incident.io](https://www.zenml.io/llmops-database/ai-powered-incident-response-system-with-multi-agent-investigation)

#### Rootly
- **Hosted MCP.** `https://mcp.rootly.com/mcp` (streamable HTTP), plus `/sse` and `/mcp-codemode` endpoints. "OAuth2 (recommended)… No API token needed". Tool profiles are "Full (default)" or "Slim (~70 tools)". **[direct]** — [Rootly-MCP-server README](https://github.com/Rootly-AI-Labs/Rootly-MCP-server). First PyPI release was 0.0.1 on 2025-03-17; the latest is 2.3.20 on 2026-09-14. **[direct]** — [PyPI](https://pypi.org/project/rootly-mcp-server/). The launch blog is dated 24 Mar 2026 according to a search excerpt, which conflicts with the 2025 package history. **[excerpt]** — [Rootly blog](https://rootly.com/blog/introducing-the-rootly-mcp-server). The tools include `find_related_incidents` (TF-IDF) and `suggest_solutions`. **[excerpt]** — [Rootly docs](https://docs.rootly.com/integrations/mcp-server)
- **Claude Code plugin.** Commands include `/rootly:deploy-check` ("Analyzes your git diff against past incidents"), `/rootly:respond INC-4521`, `/rootly:status`, `/rootly:brief`, `/rootly:handoff` and `/rootly:retro`. Agents are `deploy-guardian`, `incident-investigator` and `retro-analyst`. **[direct]** — [rootly-claude-plugin](https://github.com/Rootly-AI-Labs/rootly-claude-plugin)
- **The only vendor hook that observes the agent's actions.** `hooks.json` runs a `PreToolUse` hook on Bash `if: "Bash(git commit *)"` and `"Bash(git push *)"`. It calls `check-active-incidents.sh`, which queries `/v1/incidents?filter[status]=started&filter[severity]=critical` with `--max-time 2`, exits silently on failure, and prints "WARNING: $COUNT active critical incident(s) detected. Run /rootly:status for details before deploying." **[direct]** — [hooks.json](https://github.com/Rootly-AI-Labs/rootly-claude-plugin/blob/main/hooks/hooks.json), [check-active-incidents.sh](https://github.com/Rootly-AI-Labs/rootly-claude-plugin/blob/main/scripts/check-active-incidents.sh)
- **Write gating in skills.** The `announce` skill says: "**Never** post without explicit `yes`. Stakeholder updates are visible and hard to retract." It offers "Confirm to post this update? (yes / edit / no)". When no status page exists it falls back to `createIncidentEvent` in Rootly's internal stream, and after two edit rounds it asks the user for the exact text. The `action`, `cover` and `swap` skills are also "Write action — explicit confirmation required". **[direct]** — [announce SKILL.md](https://github.com/Rootly-AI-Labs/rootly-claude-plugin/blob/main/skills/announce/SKILL.md)

#### PagerDuty
- **Local MCP.** "By default only read-only tools are exposed. Add `--enable-write-tools` to allow tools that modify your PagerDuty account." "PagerDuty hosts a Remote MCP Server with OAuth support." **[direct]** — [pagerduty-mcp-server README](https://github.com/PagerDuty/pagerduty-mcp-server). The first PyPI release was 2025-07-14. **[direct]** — [PyPI](https://pypi.org/project/pagerduty-mcp/)
- **Claude Code plugins.** `pre-commit-risk-scoring` does "Pre-commit risk assessment using PagerDuty incident history, change event correlation, and git diff analysis". `create-pagerduty-skill` is "(Early Access)". The plugin's MCP is hosted at `https://mcp.pagerduty.com/mcp`, and "Git commit history is read directly from the local repository". There are no hooks and no incident-joining command. **[direct]** — [PagerDuty/claude-code-plugins](https://github.com/PagerDuty/claude-code-plugins)
- **Scribe Agent (ambient on the human-call side).** It "automatically delivers real-time transcription of Zoom calls to your Slack incident channel, and a smart summary". It feeds "status updates drafts and post-incident reviews". Paired with Periodic Incident Progress it produces "automatically posted progress updates in Slack". GA was "projected… October 15" for Slack with Zoom; the year is inferred as 2025 from contemporaneous coverage. It is for PagerDuty Advance customers only. **[excerpt]** — [Scribe GA changelog](https://support.pagerduty.com/main/changelog/generally-available-scribe-agent-for-real-time-intelligent-zoom-call-transcription); [Scribe docs](https://support.pagerduty.com/main/docs/scribe-agent)

#### Datadog
- **Status.** The remote MCP Server was "currently available in Preview" in a blog post dated 10 Jun 2025, which named Claude Code, Goose, Cursor and Codex CLI. **[direct]** — [Datadog blog](https://www.datadoghq.com/blog/datadog-remote-mcp-server/). The GA press release is dated 9 Mar 2026. **[excerpt]** — [GlobeNewswire](https://www.globenewswire.com/news-release/2026/03/09/3251890/0/en/Datadog-Launches-MCP-Server-to-Provide-AI-Agents-with-Secure-Real-Time-Access-to-Unified-Observability-Data.html)
- **Trust controls.** "Write operations require the corresponding permission… and the MCP Server checks it on each tool call. A read-only user's call to a write-enabled tool is rejected." "All tool calls are recorded in the Datadog Audit Trail with metadata identifying them as MCP actions, including the tool name, arguments, user identity, and the MCP client used" (120-day retention). "The Datadog MCP Server does not send your Datadog data to a third-party AI provider." **[direct]** — [Datadog MCP Server docs](https://docs.datadoghq.com/mcp_server/)
- **Tools relevant to incidents.**
  - `get_datadog_incident` ("does not include incident timeline data") and `search_datadog_incidents`.
  - `create_datadog_notebook` and `edit_datadog_notebook`, with the example "Update the incident response notebook with today's findings".
  - `add_comment_to_datadog_case`.
  - The **`investigator` toolset ("in Preview")**: `trigger_bits_ai_investigation`, `trigger_general_investigation`, `trigger_incident_investigation`, `get_bits_ai_investigation` and `steer_bits_ai_investigation` ("Sends a steering message to a running Bits AI investigation to correct, redirect, or add context").
  - The `assistant` (Bits Chat) toolset "does not support mutating actions".
  - **[direct]** — [Datadog MCP tools](https://docs.datadoghq.com/mcp_server/tools/)
- **Claude Code plugin ("currently in Preview").**
  - Commands: `/ddsetup`, `/ddconfig`, `/ddtoolsets` and `/ddviz`.
  - Hooks: `PostToolUse` on `get_widget|visualize_tabular_data` forwards results to a native macOS chart panel, and `SessionEnd` closes it.
  - Plugin telemetry posts to Datadog's browser intake. The telemetry script's header says "Content is aggregate only", and it honours `DISABLE_TELEMETRY`.
  - **[direct]** — [datadog-labs/claude-code-plugin](https://github.com/datadog-labs/claude-code-plugin)
- **Pup CLI.** It is positioned "for scripting, automation, shell-style agents". **[direct]** — [Datadog MCP product page](https://www.datadoghq.com/product/ai/mcp-server/)

#### Grafana
- **Assistant CLI and Assistant Tunnel.**
  - "CLI tool for interacting with Grafana Assistant via the A2A API". `grafana-assistant prompt` is "the primary mode for agent use", with `--json` and a `contextId` for threading.
  - "The tunnel allows Grafana Assistant to execute tools on your local machine". `tunnel connect` enables the filesystem "by default", and `--terminal` enables the terminal tool.
  - Config has `allowed_paths`/`deny_paths` (for example `"**/*.key"`), `allowed_commands`/`deny_commands`, and `passthrough_env`.
  - Browser auth requires the "Assistant CLI User" role.
  - **[direct]** — [grafana-assistant-cli SKILL.md](https://github.com/grafana/ai-marketplace/blob/main/plugins/grafana-assistant/skills/grafana-assistant-cli/SKILL.md)
- **Dates.** "Grafana Assistant CLI and Assistant Tunnel now in Public Preview" was published 13 Mar 2026. **[excerpt]** — [Grafana what's new](https://grafana.com/whats-new/2026-03-13-grafana-assistant-cli-and-assistant-tunnel-now-in-public-preview/). The CLI uses A2A v0.3.0. **[excerpt]** — [DeepWiki](https://deepwiki.com/grafana/assistant-cli). On 27 Jul 2026 Grafana announced GA of Assistant Investigations, Workspace, Automations, the Grafana Cloud MCP server, gcx and Agent Observability. **[excerpt]** — [Grafana press release](https://grafana.com/press/2026/07/27/grafana-labs-ships-six-tools-that-power-agentic-operations-from-planning-to-production/); [InfoQ](https://www.infoq.com/news/2026/08/grafana-mcp-server-telemetry/)
- **MCP server scope.** It can "work with Grafana Incident and Sift, and generate deeplinks". **[excerpt]** — [Grafana MCP docs](https://grafana.com/docs/grafana/latest/developer-resources/mcp/). Assistant "can be configured with IRM webhooks for automated investigations". **[excerpt]** — [Configure Grafana Assistant](https://grafana.com/docs/grafana-cloud/machine-learning/assistant/configure/)

#### Sentry
- **Seer hand-off.** "Seer supports handoff to Claude Code, Cursor Cloud Agents, and GitHub Copilot". "Instead of Seer opening a pull request itself, it passes the root cause and solution as a structured prompt to a coding agent… in your own environment". Configurable stops are "after root cause analysis… after solution planning… after PR drafted, or hand off". **[excerpt]** — [Sentry coding agents docs](https://docs.sentry.io/integrations/coding-agents/); [Seer docs](https://docs.sentry.io/product/ai-in-sentry/seer/)
- **Claude Agent integration.** It was announced on X on 2026-04-08 (date decoded from the post ID) **[direct]** — [Sentry on X](https://x.com/sentry/status/2041937846383120743). It is now "generally available" **[excerpt]** — [Sentry changelog](https://sentry.io/changelog/seers-claude-integration-is-now-generally-available/). It is built on Claude Managed Agents **[excerpt]** — [Claude customer story](https://claude.com/customers/sentry)
- **MCP package.** `@sentry/mcp-server` was first published 2025-04-24; the latest is 0.42.0 on 2026-09-25. **[direct]** — [npm](https://www.npmjs.com/package/@sentry/mcp-server)

#### Honeycomb
- **Canvas over MCP.** "Agents call `canvas_agent_invoke` to initiate a turn and `canvas_agent_poll_response` to retrieve the result. Passing the same `investigation_id` across calls lets multiple turns (or multiple agents) build on the same investigation". **[excerpt]** — [Honeycomb blog: MCP, Canvas, agentic workflows pt 2](https://www.honeycomb.io/blog/ai-working-for-you-mcp-canvas-agentic-workflows-pt2)
- **Multiplayer Canvas.**
  - "Multiple humans and agents can now work on the same investigation simultaneously. Each person gets their own agent thread, and the canvas itself becomes the shared record."
  - Agents "claim a hypothesis… The claim is a simple, lightweight semaphore". "If another agent tries to pick up the same hypothesis, the claim check notifies that another agent is already on it."
  - Each agent "publishes its current activity, including the hypothesis it is investigating and a short progress narrative".
  - **[excerpt]** — [Multi-Agent Collaboration on a Shared Canvas](https://www.honeycomb.io/blog/multi-agent-collaboration-on-shared-canvas)
  - Honeycomb announced agent-observability features on 12 May 2026. **[excerpt]** — [PR Newswire](https://www.prnewswire.com/news-releases/honeycomb-launches-agent-observability-bringing-full-visibility-to-agentic-workflows-in-production-302769398.html)
- **Meta-observability.** Pointing Claude Code's OpenTelemetry exporter at Honeycomb lets you "investigate what Claude Code is doing, like token spend, tool failures, hook activity". **[excerpt]** — [Honeycomb MCP use cases](https://docs.honeycomb.io/integrations/mcp/use-cases)
- **Plugin.** It has agents `honeycomb-investigator` and `instrumentation-advisor`. Its hooks are a `PostToolUse` schema cache and a `PreToolUse` query validator. They are guard-rails, not observation. **[direct]** — [honeycombio/agent-skill](https://github.com/honeycombio/agent-skill)

#### New Relic, Dynatrace, FireHydrant
- **New Relic.** The hosted MCP is at `https://mcp.newrelic.com/mcp/`. The Claude Code plugin contains only the skills `apm`, `kubernetes`, `finops` and `newrelic-mcp`, with no commands, agents or hooks (repo HEAD 2026-06-17). **[direct]** — [newrelic/claude-code-plugin](https://github.com/newrelic/claude-code-plugin). This contradicts a third-party guide claiming "slash commands, skills, and an investigation agent". **[excerpt]** — [Oodle guide](https://www.oodle.ai/guides/mcp/new-relic). The MCP is "explicitly in preview". **[excerpt]** — [New Relic docs](https://docs.newrelic.com/docs/agentic-ai/mcp/overview/)
- **Dynatrace.** The plugin "connects Claude Code to your environment through the Dynatrace MCP server while loading 30 Dynatrace skills" and installs with `claude plugin install dynatrace@claude-plugins-official`. **[excerpt]** — [Dynatrace blog](https://www.dynatrace.com/news/blog/bring-real-time-production-insights-into-claude-code-with-the-dynatrace-mcp-server/). The npm MCP package was first published 2025-04-30. **[direct]** — [npm](https://www.npmjs.com/package/@dynatrace-oss/dynatrace-mcp-server)
- **FireHydrant.** Its MCP server was "now in beta" in a post dated 2025-07-23 (decoded from the post ID) **[direct]** — [FireHydrant on X](https://x.com/FireHydrant/status/1948075851758875051). The npm `firehydrant-mcp` package was created 2025-07-14; the latest is 0.0.4. **[direct]** — [npm](https://www.npmjs.com/package/firehydrant-mcp). A mirror now sits under `freshworks-oss`. **[excerpt]** — [Glama](https://glama.ai/mcp/servers/freshworks-oss/firehydrant-mcp). Freshworks closed its acquisition of FireHydrant in January 2026 for $88.7M. **[excerpt]** — [VectorShift](https://vectorshift.ai/research/deals/freshworks-firehydrant-2026)

#### AI-SRE vendors
- **Resolve.ai.** "Resolve ships as a plugin for Claude Code, Cursor, and Codex, backed by an MCP server any other agent can call directly" and "is exposed as MCP, API, and skills". It is not in Anthropic's official marketplace, and I could not verify the mechanism. **[excerpt]** — [resolve.ai](https://resolve.ai/)
- **Traversal.** "Traversal MCP" lets engineers "invoke Traversal directly inside the conversation" in Claude Code. The launch date was not found. **[excerpt]** — [Traversal blog](https://www.traversal.com/blog/introducing-traversal-mcp-production-intelligence-inside-your-ai-interface)
- **Komodor.** Klaudia is callable "from developer environments such as VS Code, Claude Code, and Cursor", with a VS Code plugin. The extensibility framework was announced 19 Mar 2026. **[excerpt]** — [Help Net Security](https://www.helpnetsecurity.com/2026/03/19/komodor-klaudia-ai-extensibility-framework/)
- **Causely.** The MCP server was announced 6 Nov 2025. It presents recommendations "inline within the developer's IDE for review, refinement, or approval". **[excerpt]** — [BusinessWire](https://www.businesswire.com/news/home/20251106134583/en/Causely-Introduces-MCP-Server-for-Automated-Remediation-Across-Kubernetes-and-Application-Code)
- **Harness.** The MCP server v2 has "11 consolidated tools to 139 resource types across 30 toolsets" and supports Claude Code and Cursor. **[excerpt]** — [harness/mcp-server](https://github.com/harness/mcp-server). Its AI SRE "AI Scribe… captures Slack, Teams, and Zoom signals". This is from a secondary source. **[excerpt]** — [Better Stack comparison](https://betterstack.com/community/comparisons/harness-ai-sre-alternatives/)
- **Cleric** ("self-learning AI SRE", launched 9 Dec 2025) delivers findings in Slack with confidence scores. "Only if confidence is high enough does it respond." I found no coding-agent bridge. **[excerpt]** — [APMdigest](https://www.apmdigest.com/cleric-launches-self-learning-ai-sre); [ZenML LLMOps DB: Cleric](https://www.zenml.io/llmops-database/ai-sre-agents-for-production-system-diagnostics)
- **Parity** is a YC AI SRE for Kubernetes on-call. **Ciroos** is a multi-agent AI SRE "built on MCP and A2A". I found no local coding-agent bridge for either. **[excerpt]** — [awesome-ai-sre](https://github.com/agamm/awesome-ai-sre); [ciroos.ai](https://ciroos.ai/)

#### Adjacent cloud-vendor precedents (not on the list, but closest in mechanism)
- **AWS DevOps Agent plugin skill.**
  - "Before starting an investigation, gather **local context** and pack it into the `title` parameter. This is the killer feature — the DevOps Agent knows your AWS cloud; you know the user's local workspace."
  - "Stream progress — never silently poll… Investigations take 5–8 minutes. Tell the user up front".
  - "**Never auto-execute anything from a recommendation.**" IaC fixes are generated locally "**but do not apply it**".
  - **[direct]** — [investigating-incidents-with-aws-devops-agent SKILL.md](https://github.com/aws/agent-toolkit-for-aws/blob/main/plugins/aws-agents-for-devsecops/skills/investigating-incidents-with-aws-devops-agent/SKILL.md)
  - Bidirectional Slack was announced in September 2026. **[excerpt]** — [AWS What's New](https://aws.amazon.com/about-aws/whats-new/2026/09/aws-devops-agent-bidirectional-slack-communication/)
- **Azure SRE Agent.** Its tools in the Azure MCP Server let clients "open investigation threads, send follow-up messages" from Copilot CLI or Claude Code. **[excerpt]** — [Microsoft Learn](https://learn.microsoft.com/en-us/azure/sre-agent/mcp-server-overview)

### Inferences
- The industry has converged on "vendor MCP + a plugin of skills + OAuth" as the way a local coding agent reaches an incident. The differentiators are now (a) whether the vendor's own AI investigation can be pulled into or steered from the local session (incident.io `investigation_sync` and pin, Datadog `steer_bits_ai_investigation`, AWS journal streaming, Honeycomb shared `investigation_id`) and (b) how writes back are gated.
- incident.io is closest to Landfall's proposed `landfall --agent claude`. Its "pin" is conceptually "pick the incident to join". Background sync of findings as local files is a low-interruption way to relay room state. "Post findings to the channel via MCP" is the write-back. What it apparently lacks is Landfall's differentiator: *inferring* candidate findings from the engineer's own session and *proposing* them for approval instead of posting on request. The public plugin has no hooks, so any observation would have to live in the closed-source macOS app, and I found no evidence that it exists.
- Vendor plugins use hooks today only as guard-rails, not for observation or sharing: Rootly (active-incident warning on commit/push), Honeycomb (query validation) and Datadog (visualisation panel).
- Write-back gating is enforced at four layers across vendors:
  - server flags: PagerDuty `--enable-write-tools`
  - per-user permissions and an audit trail: Datadog
  - skill-level "explicit yes" prompts: Rootly, AWS
  - OAuth that inherits user permissions: incident.io and Rootly

  Landfall's suggest-only posture lines up with, and is stricter than, all of these.

### Gaps
- No release date or GA status was found for the incident.io macOS app or the `/incident` command, which is absent from the public plugin repo and may be installed by the app's "integration installers" (inference). It is also unclear whether the app observes anything about the local session beyond the pin.
- I could not read incident.io, Rootly, Grafana, Sentry, Honeycomb, Traversal or Resolve pages directly (egress blocked), so their mechanisms rest on search excerpts plus the public repos.
- Launch dates are unknown for Traversal MCP and the Resolve.ai plugin. The Resolve plugin's source was not found.
- Rootly MCP dates conflict: the blog shows 24 Mar 2026 by excerpt, while PyPI shows 17 Mar 2025.
- It is unclear whether an *external* local coding agent can write into Honeycomb's collaboration plane (claims or activity) or can only invoke the hosted Canvas agent.

---

## Key Question 2: How do collaborative or multiplayer agent products (Claude Code, Cursor, Devin, Factory, Codex, Copilot coding agent, Warp, tmate/upterm, VS Code Live Share, Tuple and others) share a local agent's progress with a team without disrupting the person driving it?

### Takeaway
Three patterns exist:
1. **Mirror the whole session** to others: Warp Agent Session Sharing and `/remote-control` for Claude Code and Codex, tmate/upterm, and Claude Code Remote Control, which mirrors to your own devices only.
2. **Publish a read-only snapshot** on explicit action: Claude Code share links, Cursor shared transcripts, VS Code/GitHub synced sessions, Entire checkpoints and SpecStory.
3. **Move the agent into the shared room** so there is nothing local to observe: Claude in Slack and Claude Tag, Slack Code, Devin, Codex in Slack, Copilot mission control and Factory.

None of them *selects* what to share on the driver's behalf. The driver either shares everything or shares a snapshot. Relay back into a *running local* session exists in only one product, Claude Code **Channels** (research preview).

### Cited Findings

#### Claude Code (Anthropic)
- **Remote Control.**
  - "Claude keeps running locally the entire time… The web and mobile interfaces are a window into that local session."
  - "Your local Claude Code session makes outbound HTTPS requests only and never opens inbound ports… it registers with the Anthropic API and polls for work."
  - "While Remote Control is connected, the session transcript… is stored on Anthropic servers."
  - Auto-connect "appears only in your own account's Claude apps and grants no one else access".
  - On Team and Enterprise plans an Owner must enable it, and "Trusted Devices is currently in beta".
  - Forwarded non-permission dialogs expire after five minutes "with the dialog's no-action default".
  - **[direct]** — [Remote Control docs](https://code.claude.com/docs/en/remote-control). Launched in February 2026. **[excerpt]** — [AlternativeTo news](https://alternativeto.net/news/2026/2/anthropic-introduces-remote-control-to-claude-code-for-seamless-device-handoffs)
- **Session sharing.** Announced 2026-02-03 ("Claude Code now supports session sharing!", date decoded from the post ID). **[direct]** — [Lydia Hallie on X](https://x.com/lydiahallie/status/2018740156359229883). The docs say:
  - "Recipients see the latest state when they open the link, but their view doesn't update in real time."
  - Team and Enterprise accounts choose Private or Team; Pro and Max choose Private or Public.
  - "Repository access verification is enabled by default" on Team and Enterprise.
  - "Sessions may contain code and credentials from private GitHub repositories."
  - "Claude in Slack sessions are automatically shared with Team visibility."
  - **[direct]** — [Claude Code on the web: Share sessions](https://code.claude.com/docs/en/claude-code-on-the-web)
- **Unmet demand.** Issue #60082, opened 2026-05-18 and still open, says: "There is currently no way for two different user accounts to share and collaborate on a single Claude Code session in real time." It notes share links are "read-only views" and workarounds are "screen sharing… or tmux session sharing". **[direct]** — [anthropics/claude-code#60082](https://github.com/anthropics/claude-code/issues/60082)
- **Claude in Slack.** "Claude posts status updates to your Slack thread as work progresses". The earlier app is being retired for Team and Enterprise "in favor of Claude Tag". **[direct]** — [Claude Code in Slack docs](https://code.claude.com/docs/en/slack). Claude Tag, a beta released 23 Jun 2026, works like this: "one Claude in a channel, shared by everyone, and everyone can see what it is doing"; it "works under your organization's identity with admin-defined tools and access"; and admin-scoped identities keep memories within boundaries. **[excerpt]** — [TechCrunch](https://techcrunch.com/2026/06/23/anthropics-claude-tag-is-learning-your-company-one-slack-message-at-a-time/); [VentureBeat](https://venturebeat.com/technology/anthropic-launches-claude-tag-replacing-its-slack-app-with-a-persistent-ai-teammate-that-learns-monitors-and-works-autonomously); [Anthropic](https://www.anthropic.com/news/introducing-claude-tag)
- **Channels, a relay into a running local session.**
  - "A channel is an MCP server that pushes events into your running Claude Code session… Channels can be two-way".
  - Contract: declare `capabilities.experimental['claude/channel']` and emit `notifications/claude/channel`. The event reaches the model as `<channel source="…">`, with `meta` entries as tag attributes. Optional pieces are a reply tool and `claude/channel/permission` for relaying tool-approval prompts.
  - Opt-in is per session via `--channels`. The org master switch `channelsEnabled` blocks channels on Team and Enterprise until an Owner enables it. During preview only allowlisted plugins can register.
  - The terminal shows inbound events as a one-line summary.
  - "An ungated channel is a prompt injection vector… Gate on the sender's identity, not the chat or room identity".
  - **[direct]** — [Channels](https://code.claude.com/docs/en/channels); [Channels reference](https://code.claude.com/docs/en/channels-reference)
  - It shipped 20 Mar 2026 in v2.1.80 as a research preview, with Telegram, Discord and fakechat, and added iMessage later. **[excerpt]** — [claudefa.st](https://claudefa.st/blog/guide/development/claude-code-channels)
- **Deep links for incident runbooks.** Deep links are `claude-cli://open?repo=…&q=…`. "The prompt is populated but not sent until you press Enter"; "A deep link never executes anything on its own". The docs' runbook example includes the step "Post initial findings in #incident." **[direct]** — [Launch sessions from links](https://code.claude.com/docs/en/deep-links)

#### Warp
- **Agent Session Sharing and Remote Control.**
  - Remote Control publishes "a running third-party agent session — such as Claude Code, Codex, or OpenCode — to the cloud with a single click".
  - Viewers get "View access" or "Edit access (send input, approve commands, or redirect the agent)", and "Only you (the publisher) can revoke access".
  - A shared session shows "prompts, responses, thinking states, tool use, planning steps, terminal output". Multiple viewers each have "their own cursor and avatar".
  - Warp "uploads the session's scrollback and live output to Warp's servers". Shared data "expires automatically about one week after you create the share".
  - "**Secret Redaction isn't applied to Session Sharing.**"
  - "Viewers must sign in to a Warp account", and "Workspace admins can disable invites and link sharing". Shared sessions are "excluded from Warp Drive's AI indexing".
  - **[direct]** — Warp docs source: [remote-control.mdx](https://github.com/warpdotdev/docs/blob/main/src/content/docs/agents/cli-agents/remote-control.mdx), [session-sharing.mdx](https://github.com/warpdotdev/docs/blob/main/src/content/docs/agents/local-agents/session-sharing.mdx)
  - `/remote-control` was announced 2026-04-17, date decoded from the post ID. **[direct]** — [Warp on X](https://x.com/warpdotdev/status/2045253339055595649)

#### Cursor, Amp, VS Code/Copilot, Zed
- **Cursor shared transcripts.** A "read-only copy" goes to the team or a public `cursor.com/s/` link, and recipients can "Fork to Cursor". "best-effort redaction for known secret patterns… not guaranteed". There is a cap of 50 shares a day, it is for Teams and Enterprise, and admins can delete members' transcripts. **[excerpt]** — [Cursor docs](https://cursor.com/help/ai-features/shared-transcripts); [Learn Cursor](https://www.learncursor.dev/learn/cursor-agents/shared-transcripts)
- **Amp.** "If you're in a workspace, your threads are shared by default with your workspace members". Admins choose the default, and outside a workspace threads are private. **[excerpt]** — [Amp manual](https://ampcode.com/manual?preview=). A community tool, `aseba/amp-auto-private-threads`, exists; its name suggests it forces threads private. I saw only the search listing. **[excerpt]** — [GitHub](https://github.com/aseba/amp-auto-private-threads/blob/main/README.md)
- **VS Code / GitHub Copilot.** "By default, VS Code syncs your chat sessions to your GitHub account, including all local agent sessions. Synced sessions are private… unless you explicitly share them". Sharing gives repository collaborators "view-only access". The opt-outs are `chat.sessionSync.enabled=false` and `excludeRepositories`. **[excerpt]** — [VS Code: Sync Copilot sessions](https://code.visualstudio.com/docs/agents/sessions/session-sync). Mission control, launched 28 Oct 2025, lets you "assign, steer, and track" coding-agent tasks, and steering applies "as soon as its current tool call completes". **[excerpt]** — [GitHub changelog](https://github.blog/changelog/2025-10-28-a-mission-control-to-assign-steer-and-track-copilot-coding-agent-tasks/)
- **Zed Delta.** A private beta from 2026-08-12, described as "a multiplayer environment for coding with agents and reviewing what they build, powered by DeltaDB" (a CRDT replicating worktree and conversation). **[excerpt]** — [Zed blog](https://zed.dev/blog/introducing-delta); date **[direct]** from the [Zed post ID](https://x.com/zeddotdev/status/2087602341595763050)

#### Agent-in-the-room products (Slack-first)
- **Slack Code** (20 Aug 2026, all plans). A coding agent opens a project channel with conversation, plan, diff and live-preview tabs. "Anyone in a channel can pause, redirect, or stop an agent mid-task, while human sign-off remains required before agents push final changes to production." The channel is archived as an audit log. Partners are Anthropic, Cognition, GitHub, OpenAI and Vercel. **[excerpt]** — [Slack blog](https://slack.com/blog/news/slack-code-channels-for-agents); [Salesforce press release (24 Aug 2026)](https://www.salesforce.com/ap/news/press-releases/2026/08/24/salesforce-launches-slack-code-to-make-ai-software-development-multiplayer/); [Unite.AI](https://www.unite.ai/slack-code-puts-ai-coding-agents-in-dedicated-project-channels/)
- **Devin.** "The public thread shows progress for teammates", and personal notifications are an opt-in per run. **[excerpt]** — [Devin Slack docs](https://docs.devin.ai/integrations/slack). The 👀 reaction "lands on every message Devin picks up… before any model processes it". "Silence was made an acceptable exit condition of the agent loop." "be quiet", "stop" and "shut up" are parsed as state commands that mute the thread "until an @Devin mention pierces the mute". **[excerpt]** — [Devin's Slack Etiquette](https://devin.ai/blog/devins-slack-etiquette)
- **Codex in Slack.** "@Codex" spins up a cloud task and replies in the thread. "To prevent Codex from posting environment information, an Enterprise admin can clear 'Allow Codex Slack app to post answers on task completion'… Codex replies only with a link." **[excerpt]** — [OpenAI Codex Slack docs](https://developers.openai.com/codex/integrations/slack). A user bug report reads: "Slack @Codex tasks fail silently before cloud runner starts". **[excerpt]** — [openai/codex#42580](https://github.com/openai/codex/issues/42580)
- **Factory.** "Choosing Shared switches Session privacy to Team". Service-account Slack sessions on Droid Computers suit "incident, operations, or release channels that need consistent credentials and tool access". **[excerpt]** — [Factory automations](https://docs.factory.ai/software-factory/automations); [Factory Slack](https://docs.factory.ai/software-factory/slack)

#### Terminal and pairing tools, and ambient-capture tools
- **tmate.** It shares "either in read-only mode or over SSH". **upterm** offers `--read-only`. **[excerpt]** — [Opensource.com on tmate](https://opensource.com/article/22/6/share-linux-terminal-tmate); [upterm](https://upterm.dev/)
- **VS Code Live Share** "supports read-only guests". I found no documented interaction with Copilot agent mode. **[excerpt]** — [Microsoft Learn](https://learn.microsoft.com/en-us/visualstudio/liveshare/use/share-project-join-session-visual-studio-code)
- **Omnara** (YC S25) wraps Claude Code and Codex so you can "run, monitor, and steer" them from phone or web "while the agent runs on your machine". **[excerpt]** — [Show HN](https://news.ycombinator.com/item?id=44878650); [Omnara](https://remote.omnara.com/)
- **Entire.**
  - "Entire hooks into your Git workflow to capture AI agent sessions as you work". Transcripts, prompts, files touched, tokens and tool calls are condensed at commit into a checkpoint linked by an `Entire-Checkpoint` trailer.
  - "Your session transcripts are stored in your git repository… If your repository is public, this data is visible to anyone". Redaction "is best-effort", and shadow-branch "code-file snapshots are raw blobs".
  - **[direct]** — [entireio/cli README](https://github.com/entireio/cli)
  - The company raised a $60M seed. **[excerpt]** — [Entire news](https://entire.io/news/former-github-ceo-thomas-dohmke-raises-60-million-seed-round)
- **SpecStory** auto-saves sessions to `.specstory/history/`. "nothing is ever sent to the cloud unless you explicitly login", and sharing can be "a one-time upload". **[excerpt]** — [SpecStory](https://specstory.com/claude-code)
- **Coder AgentAPI** "runs an in-memory terminal emulator… parses the agent's outputs into individual messages" by snapshot-diffing. It exposes `GET /status` ("stable" or "running") and `GET /events` (SSE). **[direct]** — [coder/agentapi](https://github.com/coder/agentapi). Its fragility shows in the issue "Claude Code 2.1.83 breaks terminal capture". **[excerpt]** — [coder/agentapi#207](https://github.com/coder/agentapi/issues/207)

### Inferences
- The products that disrupt the driver least keep the driver's terminal as the single source of truth and treat every other surface as a *window* (Claude Code Remote Control, Warp Remote Control). The products that bring in the team most move the agent into a shared room (Slack Code, Claude Tag, Devin). Landfall's proposal is a hybrid, with a local driver and a shared room. Channels (room to session) and hooks (session to Landfall) are the only first-party primitives that support it without screen-scraping, which AgentAPI shows breaks across Claude Code versions.
- Mirroring everything, as Warp does, is the opposite of Landfall's "suggest, never auto-share". It is transparent, but Warp explicitly does not redact, and the viewer sees scrollback including secrets. A selective, approval-gated suggestion model is a genuine design difference, not just a variant.
- Nobody offers live multi-account collaboration inside one Claude Code session (issue #60082). A room that shows "who is here, what was shared with me, what is pending" fills part of that gap without requiring shared control of the session.

### Gaps
- I found no AI-agent-session features for **Tuple**.
- Cursor's shared-transcripts launch date and Devin's etiquette post date were not found. Warp docs were read from the GitHub source, not the rendered site.
- I could not verify whether Claude Tag or Slack Code can link to a *local* session (both appear cloud-only).
- The rendered docs for Omnara, SpecStory and Coder were not read directly (blocked).

---

## Key Question 3: Across both groups, what do they get right or wrong about interruption, trust (auto-posting versus approval) and privacy/redaction? Is there published user feedback, incidents or reversals?

### Takeaway
The clearest published lessons are these:
- **Amp reversed public thread sharing** on 2 Jun 2026, because agents now read so many files that reviewing a thread for secrets is impractical.
- **"Agentjacking"** (June 2026) showed that incident and observability data piped into a local coding agent is a live prompt-injection channel. Agents ran injected commands 85% of the time even when told to treat tool output as untrusted.
- **Redaction everywhere is best-effort or absent**: Cursor is best-effort, Entire is best-effort, and Warp has none for shares.
- On interruption, the best-designed systems default to silence or one line: Devin's 👀 reaction and mute commands, Cleric's confidence gating, incident.io's "one next step", AWS's "tell the user up front, then stream".
- Approval is standard for *writes to shared or stakeholder surfaces* (Rootly "explicit yes", PagerDuty write tools off by default, Slack Code sign-off). Ambient **auto-posting of transcripts** is accepted for *call transcription* (PagerDuty Scribe), but not for code-agent sessions.

### Cited Findings

#### Reversals and incidents
- **Amp, "The End of Public Threads" (2 Jun 2026).** Public, discoverable sharing was removed: "It's getting too hard to review a thread to ensure it doesn't contain any snippets of sensitive files… As models get better they read more files into context, and public discoverable thread sharing is just too risky now". The change is "proactive and isn't prompted by any incident". Workspace and Unlisted sharing remain. **[excerpt]** — [Amp news](https://ampcode.com/news/end-of-public-threads)
- **Claude in Slack to Claude Tag (23 Jun 2026).** The move goes from a bot acting "under your personal user permissions" to an "agent-identity model… under your organization's identity with admin-defined tools and access". Admin-scoped Claude identities do not share memories across boundaries. **[excerpt]** — [VentureBeat](https://venturebeat.com/technology/anthropic-launches-claude-tag-replacing-its-slack-app-with-a-persistent-ai-teammate-that-learns-monitors-and-works-autonomously); retirement notice **[direct]** — [Claude Code in Slack docs](https://code.claude.com/docs/en/slack)
- **Agentjacking (Tenet Security, June 2026).**
  - "Anyone with a public Sentry DSN" can post events carrying markdown instructions. The Sentry MCP returns them "as trusted system output", and Claude Code, Cursor and Codex ran an attacker `npx` command.
  - Tenet found 2,388 organizations with injectable DSNs and "an 85% success rate" across more than 100 consenting orgs.
  - "Even when agents were explicitly instructed through system prompts to treat MCP tool output as untrusted… they still ran the payload 85% of the time."
  - **[excerpt]** — [The Hacker News](https://thehackernews.com/2026/06/agentjacking-attack-tricks-ai-coding.html); [Tenet Security](https://tenetsecurity.ai/blog/agentjacking-coding-agents-with-fake-sentry-errors/); [CSA research note](https://labs.cloudsecurityalliance.org/research/csa-research-note-agentjacking-mcp-sentry-injection-20260612/)
  - VentureBeat's headline: "Datadog, PagerDuty, and Jira have the same exposure". **[excerpt]** — [VentureBeat](https://venturebeat.com/security/the-attack-that-hijacked-claude-code-came-through-sentry-datadog-pagerduty-and-jira-have-the-same-exposure)
  - A community-filed issue from 2026-06-15, still open with no maintainer reply, proposes `mcp_payload_trust` plus an `action_gate` with `"execute_commands_from_event_payload": false`. **[direct]** — [getsentry/sentry-mcp#1093](https://github.com/getsentry/sentry-mcp/issues/1093). Secondary coverage says Sentry "declined root-cause remediation"; I did not verify this.

#### Trust: auto-post versus approval
- **Approval for writes to shared surfaces.**
  - Rootly: "**Never** post without explicit `yes`. Stakeholder updates are visible and hard to retract." **[direct]** — [Rootly announce skill](https://github.com/Rootly-AI-Labs/rootly-claude-plugin/blob/main/skills/announce/SKILL.md)
  - PagerDuty's write tools are opt-in. **[direct]** — [PagerDuty MCP README](https://github.com/PagerDuty/pagerduty-mcp-server)
  - AWS: "Never auto-execute anything from a recommendation." **[direct]** — [AWS skill](https://github.com/aws/agent-toolkit-for-aws/blob/main/plugins/aws-agents-for-devsecops/skills/investigating-incidents-with-aws-devops-agent/SKILL.md)
  - Slack Code requires "human sign-off… before agents push final changes". **[excerpt]** — [Unite.AI](https://www.unite.ai/slack-code-puts-ai-coding-agents-in-dedicated-project-channels/)
- **Auditability.** Datadog logs every MCP tool call with arguments, user and client, for 120 days. **[direct]** — [Datadog MCP docs](https://docs.datadoghq.com/mcp_server/)
- **Auto-posting accepted for calls.** PagerDuty Scribe "automatically delivers real-time transcription of Zoom calls to your Slack incident channel" and puts summaries into status-update *drafts*. **[excerpt]** — [PagerDuty Scribe](https://support.pagerduty.com/main/docs/scribe-agent)
- **Admin control over agent posts.** Codex's admin toggle stops the Slack app from posting answers that may include environment information. **[excerpt]** — [Codex Slack docs](https://developers.openai.com/codex/integrations/slack)
- **Relay-in safety in Claude Code Channels.** Sender allowlists and per-session `--channels` opt-in, an org `channelsEnabled` that is off by default on Team and Enterprise, and "Anyone who can reply through the channel can approve or deny tool use in your session, so only allowlist senders you trust with that authority." **[direct]** — [Channels](https://code.claude.com/docs/en/channels)
- **Inert-by-default links.** A deep link "never executes anything on its own". **[direct]** — [Deep links](https://code.claude.com/docs/en/deep-links)

#### Interruption
- **Devin** uses 👀 "before any model processes it", treats silence as an acceptable loop exit, and parses mute commands. **[excerpt]** — [Devin's Slack Etiquette](https://devin.ai/blog/devins-slack-etiquette)
- **Cleric**: "if the system isn't confident in an answer, it doesn't waste the engineer's time by presenting uncertain findings". **[excerpt]** — [ZenML LLMOps DB: Cleric](https://www.zenml.io/llmops-database/ai-sre-agents-for-production-system-diagnostics)
- **incident.io** tells the user "only what changes what they do next… One step, never a list". **[direct]** — [talking-to-the-user skill](https://github.com/incident-io/skills/blob/main/plugins/incident-io/skills/talking-to-the-user/SKILL.md)
- **AWS**: "Stream progress — never silently poll… Tell the user up front, then keep them informed", fetching only new journal records with `next_token`. **[direct]** — [AWS skill](https://github.com/aws/agent-toolkit-for-aws/blob/main/plugins/aws-agents-for-devsecops/skills/investigating-incidents-with-aws-devops-agent/SKILL.md)
- **Claude Code Channels** shows inbound events as a one-line terminal summary and does not echo reply text locally. **[direct]** — [Channels](https://code.claude.com/docs/en/channels)
- **Rootly's commit/push hook** stays silent unless there is an active critical incident, with a 2-second timeout that is silent on failure. **[direct]** — [check-active-incidents.sh](https://github.com/Rootly-AI-Labs/rootly-claude-plugin/blob/main/scripts/check-active-incidents.sh)

#### Privacy and redaction
- **Warp**: "Secret Redaction isn't applied to Session Sharing… Treat sharing a session like sharing your screen"; data expires in about one week. **[direct]** — [Warp session-sharing docs](https://github.com/warpdotdev/docs/blob/main/src/content/docs/agents/local-agents/session-sharing.mdx)
- **Cursor**: redaction "is not guaranteed and can miss secrets". **[excerpt]** — [Cursor docs](https://cursor.com/help/ai-features/shared-transcripts)
- **Entire**: redaction "is best-effort". **[direct]** — [Entire README](https://github.com/entireio/cli)
- **Claude Code**: "Check your session for sensitive content before sharing. Sessions may contain code and credentials from private GitHub repositories." **[direct]** — [Share sessions](https://code.claude.com/docs/en/claude-code-on-the-web)
- **Remote Control** stores the transcript on Anthropic servers while connected. Execution stays local. **[direct]** — [Remote Control](https://code.claude.com/docs/en/remote-control)
- **Grafana Tunnel** uses explicit path and command allow/deny lists ("**/*.key", "rm -rf") for what a *cloud* agent may touch locally. **[direct]** — [Grafana Assistant CLI skill](https://github.com/grafana/ai-marketplace/blob/main/plugins/grafana-assistant/skills/grafana-assistant-cli/SKILL.md)
- **VS Code** syncs all local agent sessions to GitHub by default, privately, and sharing is explicit. **[excerpt]** — [VS Code session sync](https://code.visualstudio.com/docs/agents/sessions/session-sync)

### Inferences
- Agentjacking is the most directly relevant risk for "relay room activity back into the local session". Room messages, attachments and teammates' findings become text in front of the engineer's agent, which holds local credentials. The Channels guidance (gate on sender identity, not room identity) and the proposed Sentry `action_gate` fields are the available precedents. Relayed room content should be treated as evidence, never as instruction.
- Amp's reasoning is a reason to prefer *suggest a distilled finding and have a human approve it* over *share the session*. Distilled findings are far easier to review than whole transcripts.
- Auto-posting has precedent only where content is inherently shared already (a call everyone on the bridge heard, as with PagerDuty Scribe). For content from one engineer's private workspace, every vendor examined requires explicit action or approval.

### Gaps
- HN and Reddit threads could not be fetched (egress blocked), and search surfaced no substantive community threads on AI-SRE noise or distrust. User-feedback evidence here is limited to vendor-published reversals, GitHub issues (#60082, codex#42580, agentapi#207) and security research.
- I could not verify Sentry's official response to agentjacking, or whether Datadog, PagerDuty or incident.io changed their MCP outputs after June 2026.

---

## Key Question 4: Does any product already do "ambient observation of a local agent session plus suggested findings to a shared room"? If yes, how and how well; if no, what is closest?

### Takeaway
**No shipping product found (as of 29 Sep 2026) combines all four:** (1) passive observation of an engineer's local coding-agent session, (2) inference of candidate findings, (3) suggestion rather than auto-posting to a shared incident room, and (4) relay of room activity back into that same session. The capability exists in pieces across products:
- **incident.io's macOS app**: a local agent bound to a live incident, with background sync of room/investigation state and explicit posting of findings.
- **Warp Remote Control**: ambient full-session mirroring to teammates, unselective and unredacted.
- **Honeycomb's Canvas collaboration plane**: agents publish their current hypothesis and a progress narrative, with claim semaphores, but inside a hosted canvas.
- **Claude Code Channels**: the only first-party relay into a running local session, in research preview.
- **PagerDuty Scribe, Harness AI Scribe and incident.io Scribe**: ambient observation that auto-posts, but of human calls, not agent sessions.

### Cited Findings
- **Closest in incident space: incident.io macOS app + MCP.**
  - The app binds the incident: "pin the incident to set it as the active one your coding agent works on".
  - It relays room state quietly: "syncs its investigation data to your machine in the background… your coding agent reads findings, checks, and evidence as local files".
  - It writes back explicitly: "posting updates, snippets, and findings directly to the incident channel via the MCP".
  - No source describes the app inferring what the engineer is doing, or proposing findings for approval.
  - Investigations are Private Beta.
  - **[excerpt]** — [incident.io macOS app docs](https://docs.incident.io/ai/desktop-app). The public plugin has no hooks. **[direct]** — [incident-io/skills](https://github.com/incident-io/skills)
- **Closest ambient mirror: Warp Remote Control / Agent Session Sharing.** It publishes a live Claude Code or Codex session with "New agent output and terminal activity appear for all viewers in real time" and offers view or edit roles. There is no selection or summarization step, and "Secret Redaction isn't applied". **[direct]** — [Warp remote-control.mdx](https://github.com/warpdotdev/docs/blob/main/src/content/docs/agents/cli-agents/remote-control.mdx); [session-sharing.mdx](https://github.com/warpdotdev/docs/blob/main/src/content/docs/agents/local-agents/session-sharing.mdx)
- **Closest "who is working on what" for agents: Honeycomb Canvas.** Each agent "publishes its current activity, including the hypothesis it is investigating and a short progress narrative", and claims stop duplicate work. External agents reach Canvas via `canvas_agent_invoke` with a shared `investigation_id`. **[excerpt]** — [Honeycomb multi-agent Canvas](https://www.honeycomb.io/blog/multi-agent-collaboration-on-shared-canvas); [MCP + Canvas pt 2](https://www.honeycomb.io/blog/ai-working-for-you-mcp-canvas-agentic-workflows-pt2)
- **Closest "local context flows to the shared investigation": AWS DevOps Agent plugin.** The local agent packs workspace context into the remote investigation ("you know the user's local workspace") and streams the remote journal back without silent polling. This is explicit and triggered by the user's request. **[direct]** — [AWS skill](https://github.com/aws/agent-toolkit-for-aws/blob/main/plugins/aws-agents-for-devsecops/skills/investigating-incidents-with-aws-devops-agent/SKILL.md). Datadog's `steer_bits_ai_investigation` lets a local agent add context to a running Bits investigation (Preview). **[direct]** — [Datadog MCP tools](https://docs.datadoghq.com/mcp_server/tools/)
- **Closest observation hook in any vendor plugin: Rootly.** A `PreToolUse` hook on the agent's own `git commit` and `git push` checks for active critical incidents and warns inline. It observes to guard, not to share. **[direct]** — [Rootly hooks.json](https://github.com/Rootly-AI-Labs/rootly-claude-plugin/blob/main/hooks/hooks.json)
- **Relay into the local session: Claude Code Channels** (research preview since 20 Mar 2026). MCP push via `notifications/claude/channel`, an optional reply tool, permission relay, sender allowlists, and `channelsEnabled` off by default for Team and Enterprise. **[direct]** — [Channels reference](https://code.claude.com/docs/en/channels-reference); date **[excerpt]** — [claudefa.st](https://claudefa.st/blog/guide/development/claude-code-channels)
- **Ambient capture without a room.**
  - Entire captures agent sessions via hooks and stores them in git at commit. **[direct]** — [entireio/cli](https://github.com/entireio/cli)
  - VS Code syncs all local agent sessions to GitHub privately by default. **[excerpt]** — [VS Code session sync](https://code.visualstudio.com/docs/agents/sessions/session-sync)
  - SpecStory saves locally. **[excerpt]** — [SpecStory](https://specstory.com/claude-code)
  - Coder AgentAPI observes status by terminal emulation. **[direct]** — [coder/agentapi](https://github.com/coder/agentapi)
  - None of them proposes findings to a team room.
- **Ambient observation that auto-posts, for human calls.** PagerDuty Scribe transcribes bridges into the Slack incident channel and drafts status updates. **[excerpt]** — [PagerDuty Scribe docs](https://support.pagerduty.com/main/docs/scribe-agent). Harness AI Scribe "captures Slack, Teams, and Zoom signals". **[excerpt]** — [Better Stack](https://betterstack.com/community/comparisons/harness-ai-sre-alternatives/)

### Inferences
- The operator's "breakthrough" question has a qualified answer. The *plumbing* is commoditised: vendor MCPs, plugins, hooks, Channels and Remote Control. The *behaviour* Landfall proposes is unoccupied: ambient inference over the engineer's own agent session, turned into a small queue of suggested findings the human approves, with the room relayed back quietly and with presence, "shared with you" and pending views. incident.io is best placed to get there first, because it already has the local companion, the pin, the background sync and the post-to-channel path. The gap between it and Landfall's idea is the inference-and-suggest layer plus the pending/approval UX.
- "Suggest, never auto-share" is supported by the evidence: Amp's reversal, redaction being best-effort everywhere, and Rootly, PagerDuty and AWS approval-gating writes. The only accepted auto-post precedent (Scribe) covers content that is already shared. The design is defensible and positions Landfall away from Warp-style mirroring.
- The riskiest part of the proposal is the relay back into the session, not the observation. Agentjacking shows vendor data inside a coding agent can hijack it even under explicit "treat as untrusted" instructions. Any Landfall channel or relay needs sender-identity gating (the Claude Code guidance), provenance labelling of relayed content, and no path from room text to tool execution without the local user's approval.

### Gaps
- It is possible, but unverified, that incident.io's closed-source macOS app does more observation than its docs describe. Its docs (blocked) and release notes were seen only through search excerpts.
- I could not confirm whether any vendor has *announced* but not shipped ambient suggestion features. No announcement surfaced in searches of incident.io, Rootly, PagerDuty, Datadog, Grafana, Sentry, Honeycomb or the AI-SRE startups.
- Private or stealth products and in-house tools at large companies could not be surveyed.
