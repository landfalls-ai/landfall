# Next spec (seed for /speckit-specify) — 014 diagnosis-agent-debt

Finish feature 004's remaining tasks (the diagnosis agent shipped as a live demo without its full test
suite + some wiring). Close them one increment at a time.

Priority order:
1. **Auto-start on incident-opened (T018)** — today the agent only runs on a manual "Start investigation"
   click; subscribe the diagnosis run to the incident-opened/trigger event so it kicks off automatically
   (still propose-only; scope from the connected plugins).
2. **Agent contracts schemas in `@landfall/contracts` (T006/T036)** — Zod schemas for the agent tools,
   the `agent.*` timeline events, and the widget request; validate at the boundary.
3. **Remaining agent tests** — codegen-adapter (T019), hypothesis requires confidence+evidence (T023),
   **zero external write** assertion across the suite (T026), injection eval variant + regression
   (T030/T031). (Guards T010–T012 already done via node --test.)
4. **Web** — trust-score badge + agent chat/hypothesis rendering (T028/T033).
5. **Cassette recording (T034)** + **agent-run observability** (duration/tool-calls/tokens/injection-
   denials/gave-ups) (T035).

Also fold in the 013 follow-up: wire the raw-shape planner into `PanelHost.render` output so non-numeric
raw (logs/events) renders as its proper widget on the live path.

Guardrails unchanged: propose-only, capability-scoped tools, RAW (never normalize), sandbox intact.
ESM agent lib → node --test where jest can't load it.
