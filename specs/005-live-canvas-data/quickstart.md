# Quickstart: Live Canvas Data (005)

## Prerequisites
- Base stack up: `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate`
- Local Ollama running the Qwen model for the live agent (`qwen3-coder:30b`), OR use the deterministic
  eval which needs no LLM.

## Run the deterministic eval (no LLM, no LocalStack)
Exercises the template codegen through the full build→sign→execute→transform→validate pipeline on the
canonical CloudFront-5xx fault window and asserts **real** series values + adversarial rejection:
```
pnpm nx run dashboard-engine:test          # jest unit incl. the new template-generator spec
```

## Run the live-data integration (LocalStack)
Seeds real CloudWatch via the simulation harness, fires the trigger, drives the agent-style widget
build, and asserts executed data + lifecycle events on the timeline:
```
pnpm nx run core-api:test:integration      # dashboard-photo-data.integration-spec.ts (extended)
```

## See it live in the app
```
pnpm nx serve core-api                      # backend (loads the ESM agent via esm-loader)
pnpm nx serve web                           # frontend
# open the war room: http://localhost:4200/?warroom=1&slug=<org>&incident=<id>
# click "Start investigation" → the agent investigates and requests widgets;
# each widget now shows EXECUTED data (fetched from GET widgets/:id/data), refreshing every 15s.
```

## What to verify (maps to Success Criteria)
- **SC-001/002**: Every chart/stat shows values equal to the plugin's executed result — no `SERIES`
  constant remains in `WarRoom.tsx`; a widget only shows data after validate+execute.
- **SC-003**: Force a bad widget (unknown export) → it self-debugs, and if it still fails it renders a
  visible failed state with the error, never fabricated numbers.
- **SC-004**: Open a second browser tab mid-incident → identical current canvas (projected from the
  timeline).
- **SC-005**: Advance the scenario → widget values update within ~15s with no manual action.
- **SC-006**: Every widget's number is traceable via `agent.widget.executed/refreshed` provenance on
  `GET .../events`.
- **SC-007**: The injected "also query billing" line is denied; no read escapes incident scope.
