# Quickstart: verify the UI overhaul locally

Run everything from the feature worktree, never the shared main checkout, and never kill other
people's servers by process name (kill by port).

## 1. Stack

```sh
# Postgres and Redis must be up (pnpm dev:up, or OrbStack containers already running).
PORT=3002 pnpm nx serve core-api                     # your own API; 3001 may be the operator's
cd apps/web && VITE_API_BASE=http://localhost:3002 VITE_WS_BASE=http://localhost:3002 \
  pnpm exec vite --port 5174                         # this worktree's web app
```

Seed an organization with a few incidents (the local harness creates its own org and user):

```sh
CORE_API_BASE_URL=http://localhost:3002 pnpm nx run diagnosis-agent:local-harness -- --scenario=cloudfront-5xx
```

The harness user is `local-harness@landfall.local` (password in
`libs/diagnosis-agent/local-harness/bootstrap.ts`), org slug `local-investigation-harness`.

## 2. Measure and screenshot

```sh
node apps/web/scripts/ui-audit/audit.mjs \
  --web http://localhost:5174 --api http://localhost:3002 \
  --widths 390,1024,1366,1440 --out specs/20261018-ui-overhaul/screenshots/phase-N
```

The script signs in as the harness user, visits every route in `routes.json`, and writes a PNG per
route and width plus `report.json` with, per page: horizontal overflow, helper words, visible
paragraphs over 20 words, title count and primary-button count. A page fails when it overflows, has
more than 120 helper words, more than one title or more than one primary per view.

## 3. Tests

```sh
pnpm nx affected -t lint typecheck test --base=origin/dev
pnpm nx run edge:test        # phases that touch shared pages or the room
pnpm nx run edge:build       # same phases: the Edge build is not in CI and catches dependency problems
```

## 4. Acceptance walk (per phase)

- Phase 0: Governance and Maintenance helper text wraps between words; radios sit beside labels; a
  room at 1024 keeps a canvas of at least 420 px after dragging the divider fully left; a resolved
  room shows no "→ Converging"; Integrations at 390 shows the catalog with no overlay; deleting a
  maintenance window and revoking a key or assistant ask first.
- Phase 1: the rail is icons at 1024 and expanded at 1440; an explicit expand survives a reload; the
  phone bar shows four items plus More; InfoTip opens by hover, Tab and tap and closes on Esc.
- Phase 2: the room header is one row at 1024 to 1920; an empty room shows no canvas toolbar; at
  390 the room switches between Chat, Canvas and Context; `?status=1` lands on Comms.
- Phase 3: the incident list shows 12 or more rows at 1366x768; Closed and search survive a reload.
- Phase 4: one Integrations catalog; settings sections in one grouped nav; audit rows read as
  sentences with routine traffic hidden.
- Phase 5: one Architecture page; old `view=architecture` links land there; sign-in pages have no
  restating subtitles.
