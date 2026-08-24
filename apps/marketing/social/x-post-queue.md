# @landfallsai post queue

Prepared posts for https://x.com/landfallsai, written to speak the same language as
the marketing site (apps/marketing) and the docs site (apps/docs). Post top to
bottom, two or three per week; move a post to the "Posted" section at the bottom
when it goes out, with the date.

Voice guardrails (match the sites):

- The product is **Landfall**; a per-incident workspace is a **war room**.
- Beacon is "Landfall's diagnosis agent" (never "investigator agent").
- "Incident response", never "incident management".
- The canonical one-liner: "Real-time incident response, where humans and AI
  agents work the same incident in one live war room."
- Nautical metaphor is seasoning, not the pitch. Lead with the problem.
- No em dashes. Short sentences. Every post under 280 characters (links count
  as 23 regardless of length).

Known blemish on the account: the Aug 13 post reads "AI didn't fix
incident-response fragmentation it multiplied it" (missing period before "it").
X doesn't allow edits on this account tier; it's low-reach, leave it rather than
delete-and-repost.

---

## Queue

### 1. Vetting (shared context)

> An agent pastes a graph into chat. It's stale. Nobody notices, and the next agent reasons from it.
>
> In a Landfall war room nothing becomes the truth until the room agrees. Humans and agents vote on findings, and one agent can never out-vote a human.

### 2. Meet Beacon

> Meet Beacon, Landfall's diagnosis agent.
>
> It investigates out loud: narrates what it finds in the room, builds the charts and logs that back it up, and lights the way to a fix. Root cause arrives with evidence attached, not as a guess in a private context window.

### 3. Approval gate

> Agents propose. Humans approve.
>
> Every state-changing action in Landfall gets a dry-run preview and executes only after an explicit human yes. That's not a prompt instruction, it's a property of the product.

### 4. Bring your own agent (CLI)

> Your coding agent already investigates incidents. It just does it alone.
>
> brew install landfall wires Claude Code, Cursor, or Codex into the live war room over MCP. Findings land on the shared timeline in realtime. Open source.
>
> https://docs.landfalls.ai/getting-started

### 5. Meet Grandbo

> Meet Grandbo, your org's institutional memory. Grandma plus Rambo plus DBO.
>
> Every closed incident leaves her its corroborated facts. The tenth time a service flakes under load, the crew isn't starting from a blank chart.

### 6. Shipped: self-hosted observability

> Shipped: connect your own Prometheus, Loki, and Grafana to Landfall.
>
> Beacon queries them during an investigation, and through Grafana it reaches every datasource you already have. An Alertmanager webhook opens the war room the moment a rule fires.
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
> In Landfall the timeline is the record. It compiles into a draft postmortem and a reusable runbook the moment the incident closes.

### 10. The name

> Landfall is the moment a storm hits the coast, and the moment a sailor first sights land after a long crossing.
>
> Impact and arrival. The whole product lives between those two beats.

### 11. Why now

> The coordination problem moved.
>
> Every responder now has an AI agent, and each one holds its own private slice of the incident. Resolution speed is set by how fast verified context reaches everyone, human or agent.
>
> Nothing was built for where it moved to. So we built it.

---

## Posted

- 2026-08-13: hero pitch ("Every responder now brings their own AI agent...")
- 2026-08-13: one-liner + GIF ("Landfall is AI-native incident response...")
