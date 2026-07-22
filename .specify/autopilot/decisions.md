# Autopilot decision & pitfall log

Append-only. The autopilot writes one block per feature iteration: the decisions it made (with
rationale) and the **architectural pitfalls / risks** those decisions may carry. The daily 08:00
Israel-time digest reads this file (plus git history + state.json) to narrate you.

Format per entry:
```
## <feature-id> — <date>
### Decisions
- <decision> — why: <rationale> [alternatives rejected]
### Pitfalls / risks
- <risk> — impact: <what could go wrong> · mitigation/status: <...>
### Shipped
- PR #<n> (merged|open) · verify: green|red · <summary>
```

---

## Standing pitfalls (whole autopilot — surface these in every digest until resolved)
- **Continuous auto-merge vs. human-in-the-loop.** The loop self-merges to `main` when the build is
  green. The green gate catches broken builds, NOT design drift or security regressions. This
  contradicts the product's own Principle V (agents propose, humans approve) — for the *build loop*,
  not the shipped product. Mitigation: review merged PRs; hard stops on red/blocked; `mergeGate` can
  be set to `manual` anytime.
- **Session-only loop.** The cron runs only while this Claude session is alive (not durable, 7-day
  cap). True persistence needs external CI (e.g. a GitHub Action) — not yet built.
- **ESM↔CommonJS fragility.** The Strands agent lib is ESM + zod4; core-api is CommonJS + zod3.
  Interop relies on a native dynamic-import shim (jest can't load it). Risk: brittle under tooling
  changes; validated only via the real serve + HTTP drivers, not jest.
- **Local model quality.** Dev/eval runs on local Qwen, which reaches the fault *mechanism* but
  inconsistently correlates the root-cause *change* (the deploy). Prod uses Claude/Bedrock. The eval's
  outcome assertions are the guard; the deterministic cassette-replay CI gate is still WIP.

## Retrospective — decisions already made (features 001–004, pre-loop)
### 001–002
- Buy/adopt over build (Keycloak/OpenFGA/NATS/Stripe/LocalStack) — Principle I. Pitfall: external-dep
  version drift (e.g. the Postgres volume kept old `situ` creds after the rebrand).
- RLS via non-superuser `landfall_app` role + SECURITY DEFINER slug resolver — provable tenant
  isolation. Pitfall: migration SQL (roles/triggers) is hand-authored, not `prisma db push` — the two
  can diverge.
- RAW-data plugins (no normalization) — resilient to provider shape changes; the agent adapts.
  Pitfall: the agent must handle heterogeneous raw shapes; more burden on generated code.
### 003
- Server-side WASM sandbox, full build+sign pipeline, credential wall = feature-002 proxy. Pitfall:
  running untrusted code server-side needs microVM/Kata isolation (**T026 deferred** — only a
  worker-thread fallback today: real timeout-kill, NOT VM-grade escape containment). Signing key is
  `EphemeralKeyProvider`, not Vault yet.
- Dashboards event-sourced on the incident timeline (no new tables). Pitfall: none major; ordering
  relies on optimistic-concurrency retries.
### 004
- Strands Agents SDK (TS) + Claude/Qwen; capability-scoped tool layer = the injection defense.
  Pitfall: the tool wall is the ONLY hard boundary — any tool added later must keep scope/tenant out
  of model control and stay read-only (no write tool).
- Widgets: agent emits structured requests → template codegen (feature-003 CodeGenerator). Pitfall:
  in the live app the `add_widget`→feature-003-engine validation loop is **not yet wired** (006) — the
  web renders representative series, so "code-behind-the-widget-validated-then-rendered" is proven in
  003's tests, not in the running app.
