# Coordinator addendum (verified 2026-09-29)

## Verified fact: the server can already list incidents for a picker

- `GET /o/:slug/incidents` lists the tenant's incidents, keyset-paginated by `number` descending, `?limit` (default 50, max 200) and `?cursor`. Source: `apps/core-api/src/incidents/incidents.controller.ts:100-117` (monorepo HEAD c632894).
- Guards: `SessionAuthGuard` + `PoliciesGuard` requiring `member` on the organization (`incidents.controller.ts:59-67`).
- `SessionAuthGuard` accepts a native Landfall session, a Keycloak RS256 access token from "the CLI's OAuth 2.1 + PKCE flow", and API keys (feature 103). Edge/guest (share-link) sessions stay scoped to their one incident. Source: `apps/core-api/src/onboarding/session-auth.guard.ts:98-102, 123-143`.
- Consequence: a signed-in member (`landfall login`) can be shown a picker of incidents with no new server route; the CLI's HTTP client is currently incident-scoped (`internal/client/client.go` L89-91 per the CLI baseline notes), so it needs a client method for this route. The list query has no status filter today (limit/cursor only), so "open incidents only" is either client-side filtering or a small server addition. A share-link-only guest cannot list; for them the picker degrades to "paste a link".

## Cross-note tensions the report should resolve explicitly (pointers, not conclusions)

1. The monorepo baseline records a 2026-09-21 measurement, "Nothing can push into an idle Claude Code session". The Claude Code surfaces notes and the third-party wrappers notes both report newer mechanisms that can (the cross-session messaging inbox socket, v2.1.224; `asyncRewake` hooks; Channels, gated). Check versions and gating before stating either side.
2. Pushing room content into a session so the model acts on it may conflict with the pitch claim "Nobody in the room can send a command to a harness", with the goal of an uninterrupted session, and with the agentjacking evidence in the incident-platform notes.
3. The CLI records "there is no model anywhere in this CLI" as a decision; background inference of findings with a model would reverse it. The in-session agent already has the context and #37 already tells it to offer findings in one line; weigh that against a separate model.
4. #37's "offer, don't share" rule is prompt-only: `share_with_room` still publishes (to staging) as soon as it is called. The only human-held path today is the working-directory hold plus `landfall allow-cwd`.
5. The CLI's `landfall-investigation-dashboard` subagent is stale (whitelists tools absent in default mode, omits `share_with_room`, auto-posts a widget on join against #37). This is an incidental finding worth reporting.
6. ACP's cost to the native terminal UI is recorded in Edge's own research, and the ACP notes add authentication and terms constraints for hosting Claude on a subscription through the Agent SDK. The Claude Code notes report the legal page permits launching the unmodified `claude` binary under the user's own subscription.
