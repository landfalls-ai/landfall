# @landfallsai post queue

Prepared posts for https://x.com/landfallsai, written to speak the same language as
the marketing site (apps/marketing) and the docs site (apps/docs). Post top to
bottom, two or three per week; move a post to the "Posted" section at the bottom
when it goes out, with the date.

Voice guardrails (match the sites):

- The product is **Landfall**; a per-incident workspace is a **war room**.
- Beacon is "Beacon, the room's AI agent" (never "diagnosis agent", never
  "investigator agent"). Landfall is complementary to your AI SRE; never
  describe Landfall as one.
- "Incident response", never "incident management".
- The canonical one-liner: "Incidents fragment across Slack, Teams, Zoom, DMs
  and every responder's favorite harness. Landfall is the one war room where
  every finding lands, vetted."
- Channels before harnesses. Say "favorite harness" for the responder's own
  tool, "AI agents" for the room crew, "staged" and "admitted" for the gate
  (never "vote"), and "Grandbo, the context lake". Never "AI-native", "agentic",
  "autonomous", "replaces", "specialists" or "runbook". Name Slack, Teams and
  Zoom only as where the incident scatters; Landfall does not bridge them in.
- Nautical metaphor is seasoning, not the pitch. Lead with the problem.
- No em dashes. Short sentences. Every post under 280 characters (links count
  as 23 regardless of length).

Known blemish on the account: the Aug 13 post reads "AI didn't fix
incident-response fragmentation it multiplied it" (missing period before "it").
X doesn't allow edits on this account tier; it's low-reach, leave it rather than
delete-and-repost.

---

## Queue

### 0. What Landfall is (positioning reset, post first)

> Incidents fragment across Slack, Teams, Zoom, DMs and every responder's favorite harness. Landfall is the one war room where every finding lands, vetted.
>
> Staged, then admitted before anyone reasons from it. Complementary to your AI SRE, which hands over the first direction.

### 1. Vetting (shared context)

> An agent pastes a graph into chat. It's stale. Nobody notices, and the next agent reasons from it.
>
> In a Landfall war room a finding is staged until the room admits it. Agents vote too, but humans carry more weight, and nothing reaches another agent's context before it is admitted.

### 2. Meet Beacon

> Meet Beacon, the AI agent in every Landfall war room.
>
> It reads your telemetry and narrates what it finds, in the room, with the chart or log behind it. Nothing it posts reaches the crew until the room admits it. Not your AI SRE: it keeps the room on one picture.

### 3. Suggest only

> Landfall never runs a change. Not after a yes, not ever.
>
> Agents suggest a fix with blast radius and undo. A human applies it in their own tools and records it in the room. Suggest only is a property of the product, not a prompt instruction.

### 4. Bring your own agent (CLI)

> Your favorite harness already investigates incidents. It just does it alone.
>
> brew install landfall wires Claude Code, Codex or Cursor into the live war room over MCP. Findings land on the shared timeline, staged until the room admits them. Open source.
>
> https://docs.landfalls.ai/getting-started

### 5. Meet Grandbo

> Meet Grandbo, your org's institutional memory. Grandma plus Rambo plus DBO.
>
> Every closed incident leaves her its corroborated facts. The tenth time a service flakes under load, the crew isn't starting from a blank chart.

### 6. Shipped: self-hosted observability

> Shipped: connect your own Prometheus, Loki and Grafana.
>
> Beacon and every responder's harness query them through one catalog. Grafana reaches the datasources you already have. An Alertmanager webhook opens the war room when a rule fires.
>
> https://docs.landfalls.ai

### 7. The brief, from your phone

> Point Claude or ChatGPT at your org and ask what a manager actually asks: what's burning, what happened last month, have we seen this before.
>
> Read-only and org-scoped, and every answer comes with a paragraph safe to forward.

### 8. AWS with zero keys

> Connect AWS to Landfall with zero keys handed over.
>
> Your own AWS CLI creates a read-only role. Landfall never sees or stores a credential, and deleting the role revokes everything instantly.
>
> https://docs.landfalls.ai/integrations/aws

### 9. The postmortem is free

> The postmortem shouldn't be archaeology across four chat platforms.
>
> In Landfall the timeline is the record. It compiles into a draft postmortem the moment the incident closes, with the root cause taken from admitted findings only.

### 10. The name

> Landfall is the moment a storm hits the coast, and the moment a sailor first sights land after a long crossing.
>
> Impact and arrival. The whole product lives between those two beats.

### 11. Why now

> The coordination problem moved.
>
> An incident scatters across Slack, Teams, a Zoom bridge, DMs and every responder's favorite harness. Your AI SRE hands over the first direction. The human phase after it still runs on paste and screenshot.
>
> We built the room for that phase.

---

## Posted

- 2026-08-13: hero pitch ("Every responder now brings their own AI agent...")
- 2026-08-13: one-liner + GIF ("Landfall is AI-native incident response...")
