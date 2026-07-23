# Next spec — BACKLOG COMPLETE (autopilot stops)

The war-room autopilot backlog (005–011) is **fully implemented and merged**:

- 005 live-canvas-data · 006 edge-agent-consolidation · 007 remediation-execution ·
  008 scribe-consolidation · 009 comms-collaboration · 010 platform-deployment-eks ·
  011 multi-source-triggers.

`state.json.completed.length` has reached `maxFeatures` (11), so on its next fire the build loop
**STOPS and CronDeletes itself** (the daily 08:04 narration loop continues until you stop it).

There is **no next feature seed**. If you want the loop to continue, add the next feature to
`.specify/autopilot/roadmap.md`, bump `state.json.maxFeatures`, set `state.currentFeature`, and
re-arm the build-loop cron.

## Recommended follow-ups (NOT backlog features — need a human decision)
1. **Booted-Nest integration test (005–011)** — the standing gap: one Testcontainers test seeding a
   timeline and asserting the consolidated behavior across widgets/edge/remediation/scribe/comms/triggers.
2. **`warroom` CLI / stdio-MCP edge transport** (006 follow-up) — the local bridge binary that calls the
   `edge/*` contract.
3. **Real adapters, credential-gated** — write (007), comms (009), paging (011): implement behind the
   existing ports with human-configured credentials + a real approval flow. NEVER wired autonomously.
4. **pgvector semantic similarity** (011) + **LLM narration polish** (008/009) — quality upgrades over
   the deterministic first cuts.
5. **sandbox-worker microVM/Kata runtimeClass** (003 T026) — VM-grade isolation for server-side WASM.
