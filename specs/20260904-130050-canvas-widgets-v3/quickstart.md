# Quickstart: reviewing the v3 widgets on a local test incident

1. `pnpm dev:up`, `ollama serve` (model `qwen3-coder:30b` pulled), `pnpm nx run persistence:db:generate`.
2. In the worktree: `PORT=3002 pnpm nx serve core-api` and `pnpm nx serve web` (web points at 3002 via `VITE_API_URL`).
3. `pnpm nx run diagnosis-agent:local-harness -- --scenario=cloudfront-5xx` (one invocation at a time).
   The ledger must show `canvas-v3-widgets: pass` (ALB widget, per-region chart, geo widget, all with data).
4. Open the printed war-room URL. On the Canvas tab:
   - the toolbar shows the window (incident window by default) and live at 15 s;
   - switch to "last 15 min": every query-backed card re-renders and names the window;
   - the map shows eu-west-1 red and pulsing, eu-central-1 amber, the others green;
   - hover the chart: crosshair and a tooltip with every series;
   - toggle dark mode: colors switch to the dark palette;
   - restart core-api: cards keep rendering on the next refresh.
5. Ask Beacon in chat: "show ALB healthy hosts by availability zone for the last 30 minutes" and
   "is this all regions or just eu-west?" — each adds a widget with the requested window.
6. Unit checks: `pnpm nx run widget-catalog:test`, `pnpm nx run warroom-ui:test`, `pnpm nx run dashboard-engine:test`, `pnpm nx run core-api:test`.
