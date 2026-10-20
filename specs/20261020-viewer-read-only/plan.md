# A viewer reads an incident and writes nothing on it

Issue: landfalls-ai/landfall#2408. Date: 2026-10-20.

## The bug

A member invited with the role `viewer` could do every incident write a responder can. `POST /o/:slug/incidents/:id/events` with `chat.message` or `status.changed` returned 201, `POST .../edge/share-link` returned 201, and so on. Only `.../claims/:seq/admit` refused a viewer, and only because it asks for admin.

The cause is that authorization knows two relations, `organization#admin` and `organization#member`. Every tuple writer collapses each non-admin role into `member`: organization creation, invitation accept and SCIM. SSO just-in-time sign-in writes no tuple at all. The stored role (`Membership.roleId` to `Role.key`, seeded keys owner, admin, billing_admin, responder, viewer) was read only by the admin checks in `org-admin.ts`. The running OpenFGA model is the JSON `AUTHORIZATION_MODEL` in `libs/auth/src/openfga.service.ts`, and the `.fga` file under `deploy/docker/openfga` is documentation only.

A second hole sat beside it. `POST /o/:slug/incidents/:incidentId/share` and `.../share/invite` carried only `SessionAuthGuard`, with no `PoliciesGuard` and no member check, so a viewer could mint human share links and so could a member of another organization.

## The decision

A `viewer` reads everything a member reads and writes nothing on an incident.

The mechanism is a core-api guard that reads the stored membership role. It is not a new OpenFGA relation, for four reasons. There is no tuple backfill to run. The edge allow-list in `PoliciesGuard` does not have to widen. It follows the `org-admin.ts` pattern. And it covers members created by SSO just-in-time sign-in and agents a viewer started, for free.

## Mechanism

- `apps/core-api/src/organizations/org-admin.ts` gains `READ_ONLY_ROLE_KEYS` (`viewer`), `resolveSessionUserId` and `resolveMemberRoleKey`. A Keycloak subject is resolved through its identity row (provider and subject together) and is never compared with a primary key. Any other issuer carries a Landfall-minted `sub` that is already the `User.id`. A guest subject (`guest:<uuid>`) names no user and resolves to no role without a query. A database error is not caught, because the caller turns "no role" into "allowed" and a failed lookup must not read as that.
- `apps/core-api/src/organizations/read-only-role.guard.ts` holds `ReadOnlyRoleGuard` and the `@AllowReadOnlyRole()` decorator. It runs after `SessionAuthGuard` and `PoliciesGuard`. GET, HEAD and OPTIONS pass. For other methods it checks the exemption (handler first, then class), then reads the caller's role in the organization `PoliciesGuard` recorded on `req.orgTenant` (falling back to the `:slug` param through the pre-tenant resolver), and refuses with 403 `role 'viewer' is read-only on incidents` when the role key is read-only. A member with no role row, a caller with no membership and a guest pass, because the other guards decide whether they may enter. The lookup is cached per request in a `WeakMap`. Its only dependencies are `Reflector` and the global `PrismaService`, so it resolves in any module without new wiring.
- Who it refuses, as a result: a viewer's browser, an API key a viewer owns, and the edge session a viewer's agent runs under (a share-link session carries the minter's user id as its subject).

## Controllers the guard is attached to

Class level `@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)` on:

- `incidents/incidents.controller.ts` (declare an incident, post events)
- `edge/edge.controller.ts`
- `edge/guardrail-decisions.controller.ts`
- `artifacts/artifacts.controller.ts`
- `artifacts/artifact-grants.controller.ts`
- `vetting/admission.controller.ts`
- `vetting/vetting.controller.ts`
- `incidents/room-context.controller.ts`
- `comms/comms.controller.ts`
- `remediation/remediation.controller.ts`
- `practice/practice.controller.ts` (the Demo sandbox creates incidents)
- `dashboards/dashboards.controller.ts`
- `oncall/oncall.controller.ts`
- `scribe/scribe.controller.ts`
- `diagnosis/diagnosis.controller.ts`
- `follow-ups/follow-ups.controller.ts`
- `cluster-agents/cluster-involvement.controller.ts`
- `business-impact/business-impact.controller.ts`, the `BusinessImpactController` class only (the incident-scoped process-impact report). `BusinessCatalogController` is under `architecture-map` and every write on it is admin only.
- `voice/voice.controller.ts`
- `voice/voice-recording.controller.ts`

Two session controllers sit outside an incident path but open an incident, so they carry the same class level guard list and are named in the structural spec with the reason "opens an incident":

- `edge/declared-intent.controller.ts`, `DeclaredIntentController` (`POST /o/:slug/edge/declared-intent`; a declaration can open a room under join-before-create). The route opts into `notFoundOnUnresolved` so that an unknown organization and a disabled one answer with the same 404. `ReadOnlyRoleGuard` therefore lets a request through when `PoliciesGuard` recorded no such organization (there is no membership and no role to enforce, and the handler gives its own 404). Answering 404 from the guard would have made the two bodies differ; `declared-intent.integration-spec.ts` ("byte-identical to an unknown organization") fails if that line is removed.
- `triggers/triggers.controller.ts`, `TriggersController` (`POST /o/:slug/triggers`, the manual trigger). It runs under `SessionAuthGuard`, so the guard has a `req.user`. The class also holds admin-only issue-secret routes, where the guard does nothing, because a viewer is refused earlier by `PoliciesGuard`.

The token-authenticated ways to open an incident are not touched, because they have no `req.user` and a viewer cannot hold those credentials: `POST /triggers` (ingest token, `TriggerIngestController`), the provider webhooks (PagerDuty, Opsgenie, Alertmanager, Buzz, GitHub, Slack interactivity) and the generic trigger endpoint.

Route level on `incidents/incident-share.controller.ts`: `mint` and `invite` now carry `@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)` and `@RequirePermission('member', ...)`. This closes the missing member check as well. `redeem` stays unguarded because the ticket is the credential, which is why this controller is guarded per route and not on the class. Guests and edge sessions on their own incident keep working, because `PoliciesGuard` honours them on `member` routes.

## Controllers on an incident path that are deliberately left out

Each is listed in `read-only-role.structural.spec.ts` with its reason and the exact writes it may have, so a new write route in one of them fails the spec.

- `edge/edge-join.controller.ts` and `oncall/ack-redeem.controller.ts`: a ticket is the credential and there is no session.
- `oncall/chat-bridge.controller.ts` and `voice/voice-retention.controller.ts`: every write is administrator only at class level.
- `vetting/governance.controller.ts`, `org-memory/org-memory-summary.controller.ts`, `org-memory/org-learning.controller.ts`, `live-metrics/live-metrics.controller.ts`, and the incident-scoped `SimilarIncidentsController` in `triggers/multi-source.controller.ts`: reads only. (The `POST normalize` in that file is a dry-run under `/triggers/:source`, not an incident route.)
- `signals/signals.controller.ts`: the one incident write route is the signal proxy `POST incidents/:id/plugins/:source/invoke`, a read of a telemetry source through a live grant, not a change to the incident.

## Exemptions

`@AllowReadOnlyRole()` appears on exactly three handlers, and the structural spec names them: `POST presence/heartbeat` and `POST presence/leave` on the edge controller (a viewer's open browser tab is presence, not a change), and `POST widgets/data` on the dashboards controller (a batch read carried in a body). A viewer's edge agent `join`, `heartbeat` and `leave` stay refused; a viewer cannot mint a link anyway.

Two routes were considered for a fourth exemption and stay refused:

- `POST .../postmortem/export` is a write. `ScribeService.exportRecord` renders the record and then calls `ArtifactsService.share`, which stores the file and puts it in the room's artifact list. A viewer still reads the same document through `GET .../postmortem`, which is a draft built on demand and writes nothing.
- `POST .../voice/token` stays refused by decision. Joining the voice room is taking part in it, not reading it.

## Tests

- `read-only-role.guard.spec.ts`: 32 unit tests against a fake Prisma transaction. Reads pass without a lookup; a viewer is 403 on POST, PUT, PATCH and DELETE; owner, admin, responder, billing_admin, a role-less member, a caller with no membership and a guest pass; a viewer's agent and a viewer's API key are refused; handler and class exemptions; a Keycloak subject is resolved before the membership is read and the raw subject never reaches the membership query; one lookup per request; the slug fallback, the 404 and the unresolvable case; a failed lookup propagates.
- `read-only-role.structural.spec.ts` (14 tests): every controller under an incident path (plus practice) lists the guard after the other two or is named in the left-out list with a checked reason; `@AllowReadOnlyRole()` is on the three handlers only and never on a class; the share routes carry the full chain and redeem stays open.
- The guard spec's 32 tests include two organization cases: no such organization recorded by `PoliciesGuard` passes with no lookup, and a failed organization lookup is a 503.
- `read-only-role.structural.spec.ts` also checks the two "opens an incident" controllers above for the guard, in order.
- `practice.controller.spec.ts`: the exact guard list now includes the new guard.
- `test/integration/declared-intent.integration-spec.ts`: the stand-in ordinary member is now a responder (a viewer cannot declare an intent), and a new case checks that a viewer gets 403 there, with no incident and no audit row created.
- `test/integration/authz.integration-spec.ts`: the invited viewer reads the timeline (200), is refused a chat message, a status change, an agent share link and a human share link (403), may still report presence (204), and the invited responder posts the same chat message (201) and mints a human share link (201). With the guard removed from the incidents controller the two event tests fail, which is the control.

## Out of scope, to become follow-up issues

- Org-level routes, such as the memory vault export. A viewer still has the member relation there.
- The guardrail rule set `PUT .../edge/guardrails` is org-wide and was open to any member; a viewer is refused now, but a responder can still rewrite it.
- A viewer's Landfall Edge daemon or CLI that declares an intent now gets 403 (with the read-only message) where it used to get 200. The CLI is in a separate repository and was not checked for how it treats a 403 on this route; it treats the 404 of a disabled organization as quiet. That check is owed.
- SSO just-in-time sign-in writes no tuple, so those members have no `member` relation at all. Re-invite drift (the stored role and the tuple disagreeing) has no backfill.
- The MCP connector's acknowledge check (`mcp-gateway`) does not read the stored role.
- Landfall Edge desktop: a viewer signed in there is a normal session and is now refused on the writes above, including the action-decision record `POST .../edge/action-decisions`. The panel should show that state, and the decision stream should be reviewed for a viewer's daemon.
- The voice token and the postmortem export stay refused for the reasons above. Whether a viewer should be able to listen to the voice room without speaking is a product question, not a guard question.
- The refusal is not written to the audit log (neither is a `PoliciesGuard` refusal). Each write by a non-viewer costs one indexed membership read; a short-lived cache keyed by user and organization would remove it if it shows in profiles.
- Landfall Edge desktop renders the same pages through its host seam and was not changed; a viewer there sees the server's refusals until the panel reads the role the way the web does.

## The web

The war room already had a read-only mode (`WarRoomHost.canWrite`, FR-034) that nothing ever switched on. `useMyRole` now exposes `isViewer` and `isReadOnly` (true for a viewer, and while the role is still being read, so a viewer never sees a composer that then goes away; false for a guest and for a failed read). `WarRoomPage` passes `readOnly` to the header, the severity, stage, classification and resolve controls, the room panel, the canvas, the vetting, paging, business-impact and on-call panels, and the Context tab (`canVote`, `canPropose`); it mounts neither the demo wizard nor the two share dialogs for a viewer. Where a control stays in view it is disabled with the reason `READ_ONLY_HINT` ("Viewers can read the room but not change it"); where the message box would be, one `Notice` says `VIEWER_NOTICE` ("You are reading as a viewer. Ask an admin for the responder role to take part."). Both strings live in `libs/warroom-ui/src/lib/readOnly.ts`. On the org pages a viewer gets no Declare button, no guided demo strip, no Demo button and no Declare on a vendor-status notification; the Comms page disables Approve and send and makes the draft read-only; the Postmortem page disables Save and Share and its follow-ups controls. `useOnCallSchedule` skips its mount-time POST for a viewer.

## Verification record (2026-10-20)

Live, against a core-api started from this branch with `ADMISSION_GATE_ENABLED=true` and the web app from the same tree:

- `pnpm nx run diagnosis-agent:collab-harness -- --users-file=libs/diagnosis-agent/local-harness/personas.json --org=loop-smoke --skip=quiet --end=resolve`: 32 checks passed, 0 failed. `viewer-reads` (timeline 200, claims 200, catch-up 200) and `viewer-writes-refused` (`chat.message 403, share-link 403, admit 403, status.changed 403; control read 200`) both pass. The harness no longer mints a share link for a viewer (`libs/diagnosis-agent/local-harness/collab/index.ts`): a viewer brings no agent, and the plays size their expectations from the agents that joined.
- The room as the viewer `loop-vic`, rendered headlessly with Playwright at 1440 and 390 px (`screenshots/viewer-room-desktop.png`, `viewer-room-phone.png`): no message box, the viewer notice once, Reopen disabled with the hint, the severity pill opening its popover only. The Incidents tab (`viewer-incidents-desktop.png`, `viewer-incidents-phone.png`) shows neither Declare nor Demo.
- Unit tests added on the web side: warroom-ui 170 suites, 2,022 tests; org-ui 104 suites, 1,580 tests; web 23 suites, 307 tests; all green with `pnpm nx run-many -t typecheck lint test -p web org-ui warroom-ui`.

Server side:

- `npx tsc -p apps/core-api/tsconfig.app.json --noEmit` and `npx tsc -p apps/core-api/tsconfig.spec.json --noEmit`: clean (the Prisma client had to be generated in this worktree first).
- `pnpm nx test core-api --testPathPattern="'(read-only-role|practice\.controller)'"`: guard spec 32 tests, structural spec 14 tests, practice controller spec, all passed.
- `pnpm nx test core-api --testPathPattern="'(structural|read-only|org-admin|policies|incidents-human-only)'"`, plus the neighbouring suites that read these controllers: all passed (10 suites, 192 tests; the neighbouring suites, 19 suites, 140 tests).
- `NODE_OPTIONS=--max-old-space-size=8192 pnpm exec jest --config apps/core-api/jest.integration.config.ts authz.integration-spec --runInBand`: 11 tests passed. With the guard removed from the incidents controller, the two event tests fail.
- The same command for `declared-intent.integration-spec`: 18 tests passed. With the unknown-organization line removed from the guard, "byte-identical to an unknown organization" fails.
- ESLint over every touched file under `apps/core-api` and `libs/warroom-ui/src/api/me.ts`: clean.
