# Plan: Landfall at the Edge

**Spec**: `spec.md` | **Contracts**: `contracts/cli-json.md`, `contracts/mod-components.md`

## Where the work lands

| Repo | Path | What |
|---|---|---|
| `landfalls-ai/landfall-cli` (Go, public) | `internal/daemon`, `internal/cli`, `internal/narrate`, `internal/client` | new watch fields, new commands (`vote`, `incidents`, `join --incident`, `timeline`, `wall`, `lb`, `lines`, `comms`, `brain`), all printing one JSON line |
| same | `plugins/claude-code/hooks` | the mod: `register.js` (wiring), `core.js`, `kit.js`, `components/*.js` (one file per FR) |
| `landfalls-ai/landfall` (this repo) | `libs/mcp-gateway`, `apps/core-api/src/mcp-gateway`, `libs/warroom-ui/src/mcp-app`, `apps/web/scripts/build-mcp-app.mjs` | FR-10: two new MCP App frames, `get_room`, canvas refresh |
| same | `apps/docs` | the Claude Code docs page and figures |
| same | `external/landfall-cli` | the submodule pin, moved by the four-part edit after the CLI PR merges |

The two-PR rhythm holds: the CLI PR lands first, then this repo's PR moves the pin.

## Architecture decisions

**D1. The mod splits into one file per component (done, commit `0d87a14` on the CLI branch `edge-components`).** The engine's validator follows `$` only into functions declared in the same file and refuses `$` passed across an import, a callback, or a registry; it also takes one unmatched `session.start` hook per module graph. So:
- `register.js` is the only file that owns lifecycle: the single `session.start`, the `landfall watch` stream, the single `AbovePrompt` band hook, and the calls into every component, each written out by name.
- Components export exactly `install(on)`, `band(io, e, k)`, `onSnapshot(io, snap, prev)`, `start(io)`. `io` is a set of closures built in `register.js` (each spells `$.noun.event` itself), so components act without holding `$`.
- Inside a component's own hooks (`install`), `$` is the hook's parameter and is used directly, passed only to functions in that file.
- `kit.js` takes the element table (`$.ui.resolve(e)`), never `$`.
- A component declares commands with `addCommand()`; `register.js` registers them at start.

**D2. Every action goes through the Go CLI** (NFR-4). `io.run(args)` runs `landfall <args>` and parses the last stdout line as JSON. Commands talk to the room daemon over its socket when they need the room's session (`query`, `frame`), or call the API with the person's token when they act as the person (`vote`).

**D3. A vote is the person's.** `POST /o/:slug/incidents/:id/claims/:seq/position` without `agentInstanceId` records the position under `req.user.sub` as a human participant (`apps/core-api/src/vetting/admission.controller.ts`). `landfall vote` therefore calls it with the person's CLI token and no instance id. The 409 the server returns for an author's second vote is shown as the reason.

**D4. The watch stream carries what the band needs; panes fetch on open.** Fields the band or toasts need on every change (votes list, per-person latest contribution, Beacon's step, lines, scope) ride on `landfall watch`. Larger reads (wall, timeline pages, LB, comms, brain, incidents) are separate commands a pane runs when opened and on a refresh key, never on a timer faster than 20 s.

**D5. Surfaces.** Desktop (`Svg`, `Client`), terminal (`Raster`, `Image`, `Client`), vscode (`Svg`), mobile (`Svg`, buttons, no fields). Every component is tested on `terminal` and `desktop` at least (`claude plugin test`, one body looped over both).

**D6. Connector apps (FR-10)** reuse the existing mechanism in `libs/mcp-gateway/src/ui-resource.ts` (one `ui://` resource per frame, `_meta.ui.resourceUri` on the tool descriptor, `withUi()` on the result) and the built-frame pipeline (`apps/web/scripts/build-mcp-app.mjs` generating a TS constant). New frames: `ui://landfall/incidents.html`, `ui://landfall/room.html`. The canvas frame calls `tools/call get_incident_status` through the host bridge for refresh. `get_room` is read-only (`mcp:read`), built from `IncidentReader` the way `get_incident_status` is.

## Work split (parallel)

| Stream | Owns | Items |
|---|---|---|
| G1 Go: watch + person actions | `internal/cli/watch.go`, `internal/narrate/people.go`, `internal/narrate/attention.go`, new `internal/cli/vote.go`, `internal/cli/lines.go`, client methods they need | votes list, `latest` per person, Beacon step, lines, scope on watch; `landfall vote`; `landfall lines` |
| G2 Go: reads | new `internal/cli/{incidents,timeline,wall,lb,comms,brain}.go`, client methods they need, `join --incident` | the read commands in `contracts/cli-json.md` |
| M1 mod: surfaces | `kit.js`, `components/{room,chart,delivery,toolrows,scope,sound}.js` | FR-04, FR-05, FR-11, FR-17; desktop and mobile drawing of the existing band, pane, status |
| M2 mod: asks | `components/{vote,beacon}.js` | FR-01, FR-16, FR-09 |
| M3 mod: people and rooms | `components/{incidents,roster,lines,comms,brain}.js` | FR-02, FR-03, FR-13, FR-14, FR-15 |
| M4 mod: views | `components/{wall,lb,topology,timeline}.js` | FR-06, FR-07, FR-12, FR-08 |
| W connector + docs | `libs/mcp-gateway`, `apps/core-api/src/mcp-gateway`, `libs/warroom-ui/src/mcp-app`, `apps/web/scripts`, `apps/docs` | FR-10, NFR-8 |

`register.js` and `core.js` are touched by nobody but the integrator, except for additions to `core.js` helpers that are append-only. Mod streams code against `contracts/cli-json.md` with the CLI mocked in tests; Go streams make the contracts real.

## Verification
- Go: `go test ./...`, `go vet`, `gofmt`.
- Mod: `claude plugin validate`, `claude plugin test` (terminal and desktop per component).
- Monorepo: affected unit tests for `mcp-gateway`, `core-api` mcp-gateway, `warroom-ui` mcp-app; the Edge pin guard suites when the pin moves (`minimum-tier-baseline`, `us5-attach-modes`, `cli-submodule-precondition`).
- Live: the pair harness (`pnpm nx run diagnosis-agent:pair-harness -- --story=aws-trio --mod=...`) for screenshots, run once at the end.

## Risks
- `Svg` `isInteractive` and `Client` behaviour on the desktop Code tab has never been checked live (the spike's desktop check is still owed).
- Some server reads (org memory, comms, lines) may not be reachable with the CLI's token or the edge session; a stream that finds a route missing records it and draws "not available" instead of inventing a route.
