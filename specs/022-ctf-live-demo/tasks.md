# Tasks — 022 CTF Live Demo

- [x] T001 CTF flag planter (`libs/simulation/src/ctf/flags.ts`): ECS scaled-to-zero,
      checkout crash-loop logs, world-readable S3 config with DB_POOL_MAX=0; idempotent.
- [x] T002 One-shot game runner (`simulation:ctf`): plant flags + baseline→FAULT
      telemetry (no recovery) + fire trigger + print game-master card & AWS-CLI setup.
- [x] T003 `edge.widget` contribution kind: data-only closed `{widgetType,title,data}`
      builder (drops code/descriptors, allowlists type) + edge.service validation.
- [x] T004 Bridge `post_widget` MCP tool + narration + unit tests.
- [x] T005 Web sub-investigation: clickable presence tiles/crew chips → CanvasPanel
      shows that member's edge-widget dashboard + trail (`projectEdgeWidgets`).
- [x] T006 Status page: "Live investigation" feed + Findings tile (all participants).
- [x] T007 Postmortem: central Diagnosis Agent is a participant section; edge.widget counts.
- [x] T008 Diagnosis agent `read_room_activity` tool (read-only) + prompt step 0.
- [x] T009 Optional live data source (`DIAGNOSIS_DATA_SOURCE=live`) → signals→LocalStack
      via a fixed resource→operation map (`diagnosis/live-data.ts`).
- [x] T010 Runbook `demos/CTF-GAME.md`; integration spec `ctf-sub-investigation`.
- [x] T011 Tests/lint/typecheck green (unit + integration), commit, PR.
