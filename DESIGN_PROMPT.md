# Design prompt — War Room mockup

Paste the block below into Claude (claude.ai) and ask it to build an artifact. It produces a
single interactive, self-contained HTML mockup of the War Room. **The concept is
conversation-first**: a chat/video war room where the AI agent investigates *in the thread*
and progressively builds a dashboard "canvas" from what it finds — and the canvas is
reshaped by natural-language prompts, not clicks.

---

Build an interactive, high-fidelity **mockup of an incident "War Room"** as a single self-contained HTML artifact. Read this carefully — the core idea is easy to get wrong:

**This is NOT a dashboard with a chat sidebar. It is a conversation-first workspace.** The spine is a **chat + video war room**. An AI agent **investigates inside the conversation** — narrating what it queries and finds — and *only as evidence accumulates* does it **progressively materialize a dashboard "canvas"** from the metrics and logs it pulls. The canvas is a living **output of the conversation**: the agent adds widgets as it discovers things, and **any human can reshape the canvas by typing a prompt** ("split 5xx by region," "drop the map," "add WAF block counts"). The dashboard is tailored to this specific incident and dynamic — never a fixed template.

Make it look like a polished modern SaaS product — Linear / Vercel / Datadog design language: dark theme, dense but calm, crisp typography, subtle borders, restrained palette with one accent color (reserve red/amber for severity and errors only).

**Scenario:** A live SEV-2 CloudFront incident. Datadog fired an alert — `5xx error rate > 5%` on distribution `E123` — a War Room auto-assembled, and responders are working it with the AI "Diagnosis Agent." Show the room ~7 minutes in, mid-investigation: the agent has narrated several findings, built up a partial canvas, a human has just reshaped one widget by prompt, a root-cause hypothesis is on the table, and a remediation is proposed but not yet approved.

**Layout — the CONVERSATION is the hero, the CANVAS is its output:**

- **Top bar (thin):** incident title, `SEV-2` badge, live-ticking timer since detection, status pill (`Investigating`), a **cost-of-downtime meter** ticking up ($/min), and a "Share link" button.

- **Left column — the War Room (primary, ~40% width):**
  - **Video presence strip** at the top: 3–4 small participant video tiles (IC, Comms, Ops) with role labels and a mic/speaking indicator, plus a distinct **agent tile** (✦ Diagnosis Agent). Include join/leave and mute affordances so it reads as a live call. **Also include one "terminal participant" tile that is clearly NOT video** — e.g. *"Jonathan · Claude Code (CLI)"* with a small terminal glyph and a green "active" pulse — to show that a teammate has joined from their command line with their own local coding agent.
  - **Chat thread** below, the centerpiece. Show a realistic conversation that makes the investigation-first flow obvious:
    - Agent: *"CloudFront `E123` — 5xx at 6.2%, started 14:33. Pulling edge metrics and origin health…"* then a follow-up *"Origin latency p99 jumped 4× at 14:32. Added a chart →"* (note it added a canvas widget).
    - A human (Ops): *"is this all regions or just eu-west?"*
    - Agent: *"eu-west-1 only — us-east and ap are clean. Split the 5xx chart by region →"*
    - Human: *"add the WAF block counts"* → Agent: *"Added a panel →"*
    - Agent (hypothesis): *"Likely cause: origin ALB target group has 2/6 unhealthy hosts since the 14:32 `web-edge` deploy. Confidence 78%. Recommend rollback — see the action card on the canvas."*
    - Show the agent's latest line **streaming** (a typing/▍ cursor) so it feels live.
  - A **message input** at the bottom with a subtle hint like *"Ask the agent, or reshape the canvas…"* to signal that prompts drive the canvas.

- **Right column — the Canvas (~60% width):** the dashboard the agent has built *so far*. Each widget should visibly feel **authored by the agent and traceable to the conversation** — e.g. a faint accent left-border and a tiny caption like *"✦ added 14:36 · from: origin latency finding"*. Widgets present (as if built up over the last few minutes):
  - A **5xx error-rate chart, split by region** (eu-west line spiking, others flat) with a vertical **"14:32 deploy" marker** — visibly the just-reshaped one (subtle "updated" glow).
  - An **origin latency p99** time-series (4× step-up at 14:32).
  - A **WAF block-count panel** — the most recently added, faintly highlighted as new.
  - **KPI tiles**: 5xx rate, cache-hit ratio, origin latency p99, req/s — each with a sparkline and trend.
  - An **origin-health tile**: "ALB target group — 2/6 unhealthy" in warning color.
  - A **Hypothesis card**: the 78%-confidence root cause with a confidence bar and 2–3 evidence chips linking back to widgets.
  - An **Action card** (guardrailed remediation): "Roll back `web-edge` to previous task definition" with a **dry-run preview** and **Approve / Deny / Edit** buttons (approval-gate-always).
  - An **Agent Activity lane**: a compact live feed showing what the CLI participant's local agent is doing *right now* — styled like a mini terminal — e.g. *"Jonathan · Claude Code › running `aws elbv2 describe-target-health`…"*, *"reading `web-edge/server.ts`…"*, *"drafting fix PR #4821"* — with a blinking cursor on the latest line so it reads as live. This makes "a teammate walked in from their command line" visible in the room.
  - Optionally a small **"canvas is editable by prompt"** ghost hint, e.g. a faded chip: *"try: 'pin the deploy timeline'"*.

**Make it feel alive (JS, no libraries, no network — all inline):**
- The timer and cost meter actually tick.
- The agent's last chat message streams in character by character, then a new canvas widget fades in to reinforce "conversation → canvas."
- One or two charts nudge/update lightly; the "speaking" video tile pulses.
- Charts are clean inline SVG or canvas. Realistic fake data. No real logos.

**Constraints:** responsive down to tablet width; wide content scrolls inside its own container, never the page body; theme-aware if easy.

Prioritize a convincing, screenshot-worthy first impression that unmistakably communicates: *you talk, the agent investigates in the conversation, and the dashboard builds and rebuilds itself from that conversation.* This is a vision mockup to align stakeholders, not a functional app.
