# Pre-merge review: `20261018-ui-overhaul-final` (4 commits, `origin/dev..HEAD`)

Worktree: `/Users/pickjonathan/WorkSpace/landfall-worktrees/20261018-ui-overhaul-final`
Read-only review against the live source, not only the diff. No builds or tests were run here.

## Verdict: merge after fixes

One must-fix, in the provider form prefill: "Test connection" on an already configured provider now
probes without the stored secret, records a failed health check on the real row, and can email the
organization's admins. Everything else is either fine or a should-fix that can follow.

## Must-fix

### 1. Prefilled form breaks "Test connection" for a configured provider (and can email admins)

Files: `libs/org-ui/src/features/integrations/ProviderDetail.tsx:89,95-102`,
`libs/org-ui/src/features/integrations/useIntegrations.ts:47`,
`apps/core-api/src/integrations/integrations.service.ts:1040-1042,1052-1071`.

What changed: the form's state now starts as `savedValuesOf(provider)` (line 89) instead of `{}`, and
`test()` still sends `values` unchanged (`onTest(values)`, line 98, through `healthCheck(slug, id,
config)` at `useIntegrations.ts:47`, `POST .../health-check { config }`).

What the server does with that (unchanged, `integrations.service.ts:1040-1042`):

```ts
let effective = config ?? {};
let stored = Object.keys(effective).length === 0 ? await this.store.get(tenantId, id, connectionId) : undefined;
if (stored?.configured) effective = { ...stored.nonSecrets, ...stored.secrets };
```

The "test what is stored" path (feature 081) runs only for an EMPTY config. Before this branch an
untouched form sent `{}`, so clicking Test on a configured Grafana, Datadog, Jira or AWS-keys
connection verified the real stored credentials. Now the untouched form sends the saved non-secrets
(`baseUrl`, `region`, `accessKeyId`, ...) with no secret, so `stored` is never read and the probe runs
with no credential.

Concrete scenario: an admin opens Settings, Integrations, Grafana (configured, working), clicks
"Test connection" without typing anything. Result:

- The probe fails (no `apiToken`), the form shows "failed".
- `prior = stored ?? store.get(...)` finds the configured row, `recordHealth(..., 'failed')` writes a
  failed check onto the real connection (line 1068), so the Integrations page flags a working
  integration as failing.
- `notifyStaleIntegration` (lines 1069-1071) sends the "An integration went quiet" email to the org's
  owners and admins unless a previous failure was recorded within 24 h (`integrations.service.ts:1105`
  area, `STALE_NOTIFY_COOLDOWN_MS`).

The same applies to the AWS keys path (`AwsProviderDetail` renders the same `ProviderDetail`;
`accessKeyId` is schema `text`, `secretAccessKey` is `secret`).

Suggested fix, either side works; the server one is more robust:

- Server (`healthCheck`): when `config` carries no key the schema types `secret` and the connection is
  configured, read the stored row and probe `{ ...stored.nonSecrets, ...stored.secrets, ...config }`.
  That also covers "I changed the base URL, let me test it" without retyping the token, and it is
  test-only (configure is untouched, so the deferred decision about keeping secrets on Save stays
  deferred).
- Client (`ProviderDetail.test`): if `provider.configured`, no secret field has a value, and `values`
  deep-equals `savedValuesOf(provider)`, send `{}` so the existing stored path runs. This restores the
  pre-branch behaviour exactly but still probes without the secret the moment the person edits any
  non-secret field.

Add a test either way; `ProviderDetail.test.tsx` covers prefill and the secret blank but not what Test
sends.

## Should-fix

### 2. Save with a prefilled form silently drops stored optional secrets

Files: `ProviderDetail.tsx:104-112` (`onSave(values)`), `integrations.service.ts:751,831-841`,
`libs/integrations/src/validate.ts:11-20`.

`configure` replaces the whole row (`secrets`, `secretKeys` from the partition at 831-841) and
`validateConfig` checks only `required` fields. The record (`verification-edge-live.md:178-185`) is
right that a required secret still has to be retyped (400 otherwise). It is silent about optional
secrets: `pagerduty.webhookSecret`, `slack.signingSecret`, `datadog.appKey`, `loki`/`prometheus`
`bearerToken`/`basicAuthPassword`, `mcp-server.bearerToken`, `remote-source` `clientCert`/`clientKey`,
`aws` `sessionToken`/`externalId` (all `type: 'secret', required: false` in `libs/integrations/src`).

Before the branch the form opened empty, so saving meant retyping everything and a blank secret was
obviously blank. Now the form looks complete (base URL and friends filled in), the secret field is
empty under a hint that reads "Stored in the vault. Never shown again." (which reads as "it is kept"),
and Save succeeds for any adapter whose save-time verify passes without that secret or that is not in
`VERIFY_BEFORE_SAVE` (line 167). The stored webhook secret or signing secret is gone with no message.

Minimal options that do not require the deferred server-side merge: refuse Save client-side when the
provider is configured and every secret field is blank, with a one-line reason ("Type the secrets
again to save; a blank one is removed"), or at least change `SECRET_FIELD_HINT` for a configured
provider to say that leaving it blank removes it.

### 3. Email canvas sits on a same-colour page with only a hairline between them

Files: `libs/email-templates/src/layout.ts` (outer wrapper `background-color:${HORIZON}`, canvas
`background-color:${PAPER};border:1px solid ${HAIRLINE}`, nav bar `bgcolor="${HORIZON}"`),
`libs/email-templates/src/tokens.ts:32,47,85` (`HORIZON = '#ffffff'`, `PAPER = '#ffffff'`,
`HAIRLINE = '#ebebeb'`).

The old shell had a 2 px ink border plus the hard shadow. Now page, canvas and nav bar are all
`#ffffff`, and in Outlook (no radius) the message is a white sheet on white with a 1.17:1 rule round
it. Not a contrast failure (text pairs are unchanged and `tokens.spec.ts` still measures them), but it
is the one place the flattening removed a separation nothing else supplies. Setting the wrapper's
background to `SKY` (`#fafafa`, already a token) would give the card the same relationship to its page
that the site's cards have.

### 4. `savedValuesOf` docstring contradicts the code (and the test)

`ProviderDetail.tsx:49-50` says a provider "whose listing predates `connections` falls back to its
first". The code at line 57 falls back to `provider.nonSecrets` only when `connections` is EMPTY; when
connections exist but none is `default` it returns `{}` (which the new test at
`ProviderDetail.test.tsx` asserts and is the safer behaviour). Fix the sentence, not the code. Also note
`listProviders` (`integrations.service.ts:633,646`) sets `provider.nonSecrets` from
`connections[0]`, so the fallback is reachable only against an older server.

### 5. Client and server search fields drifted by one key

`libs/warroom-ui/src/warroom/RoomSearch.tsx:22` keeps `SEARCH_PROSE_FIELDS = ['text', 'statement',
'description']` and says it mirrors `SEARCH_TEXT_FIELDS`; the server
(`apps/core-api/src/edge/room-state.port.ts:72`) now has `label` too. Attachments are covered through
`projectAttachments`, so the common case is fine, but any other event carrying only a `label` is
server-searchable while the bar shows no search button. Either add `label` on the client or amend the
comment so the next reader does not assume the two lists are equal.

## Notes (no action required)

- **Handoff `client` label is inert for auth.** `handoffClientOf` allow-lists the exact word `edge`
  (`cli-handoff-client.ts:18-20`); the controller passes it to `mintCliSession` on both the browser
  POST and the poll (`cli-handoff.controller.ts:74,133`); inside `tenant-auth.service.ts` the only read
  is `metadata: { orgSlug, ...(params.client ? { client } : {}) }` at line 431. Audience, lifetime,
  `inheritedTid`, `orgSlug` and the grant row are untouched (the grant does not store it). The poll's
  label is self-reported by whoever holds the nonce, so an audit row can only ever say "Edge" or
  nothing, never free text. Two audit rows per sign-in (browser mint and poll mint) can in theory carry
  different labels; cosmetic.
- **`freshnessMs: live ? 0`** (`daemon/main.ts:1874,1884`): `connected` is set on `connect` and
  cleared on `disconnect`, `connect_error` and the room `error` (`live-room.ts:214-236`). A socket that
  dies silently stays `connected` until socket.io's heartbeat gives up; core-api sets no
  `pingInterval`/`pingTimeout` (no hits in `apps/core-api/src`), so the defaults bound that window at
  roughly 45 s, during which the badge is hidden and the disconnected poll is also skipped (that part
  predates the branch). `api-request.spec.ts` covers the drop. Acceptable.
- **`isStale` threshold** (`transport.ts:51-55`): 10 s against a 4 s disconnected poll
  (`live-room.ts:137`) that calls `markSynced()` on success, plus the panel's 1 s re-read
  (`App.tsx:89`). Two missed polls and change, as the comment says.
- **Hooks order** (`App.tsx`): every hook call is at lines 171 to 387; the first-run return is at
  line 401; nothing hook-shaped remains after it through the end of `PanelApp` (line 647).
- **`closeOnEscape` and `[aria-haspopup]`**: the three `BarSlot` triggers carry
  `aria-haspopup="dialog"` (`RoomBar.tsx:683,732,762`) and precede their popover in DOM order, so
  `querySelector` returns the trigger even when a popover holds another popup button. `CrewFilter` in
  `viaMenu` mode (the only mode the bar uses) has no `[aria-haspopup]` inside its slot (`CrewFilter.tsx:257,266`,
  the toggle is rendered only when `!viaMenu`), so Escape there closes without a focus return, which is
  what it did before; the real opener is the bar's menu outside the slot.
- **Overview `synthetic`**: `openIncidents`/`recentlySettled` read `incident.synthetic`; Home's rows come
  from `useOrgOverview` -> `GET /o/:slug/overview` -> `incidents.listIncidents(slug, { limit })`
  (`overview.service.ts:23`) whose items spread `tileFor(r.id)` from the marker fold
  (`incidents.service.ts:925`, `projectTileFlags` in `incident-events.ts:489-515` includes
  `synthetic`). The `Incident` type (`libs/warroom-ui/src/api/incidents.ts:46`) declares it. Correct
  flag, present on the rows.
- **Members meta with zero invitations**: `invitationsMeta` returns `''` (`membersModel.ts:70-77`) and
  `SectionHeader` renders `meta` only when not `''`/null/undefined (`SectionHeader.tsx:27`).
- **`ProviderDetail` reset on switch**: `key={p.id}` on both the plain and the AWS branch
  (`IntegrationsPanel.tsx:271,285`); the lazy `useState` initialiser therefore re-runs per provider.
- **Checkbox prefill and never-set providers**: `savedValuesOf` adds a boolean key only when a stored
  value exists, so a provider that never had it still sends nothing. A stored `false` now round-trips
  as `'false'`, which `allowsPlainHttpToPrivate` (`libs/integrations/src/plain-http-private.ts:75-78`)
  reads as off. For an org not on the private-HTTP list the field is filtered out of the schema by
  `listProviders`, so it is never prefilled there.
- **Secrets cannot reach the form via `savedValuesOf`**: it iterates the current schema and skips
  `type === 'secret'`; `partitionSecrets` (`validate.ts:27-39`) splits by the same schema at save time,
  and keys outside the schema (`repoMappings`, `installationId`, verify data) are never iterated. One
  thing to know: `aws.accessKeyId` is schema `text`, so the saved access key id now appears in a
  visible input. It was already in the admin-only listing JSON; no new network exposure.
- **The three org-ui reads keep auth**: `fetchResponse`/`fetchJson` go through `request()`
  (`libs/warroom-ui/src/api/client.ts:173-181`), which sets `authHeaders()` (Bearer from the host) and
  routes through `warRoomHost().transport` in Edge; they also gain the one-refresh-on-401 and GET retry
  the bare `fetch` never had. Allowlist rows added are exactly the three GETs those reads make
  (`proxy-allowlist.ts`, `GET /o/:slug/demo`, `GET .../slo/:id/burn-rate`,
  `GET .../self-monitoring/coverage`); `confirmDemoLocalstack` (now `fetchJson`) has no row and is
  declared `NOT_PROXIED` in `proxy-allowlist.spec.ts:47` with a reason. Not widened beyond need.
- **`CliAuthHandoff` effect** reads `copy.malformed` with `[]` deps; `client` is fixed by a lazy
  `useState` at mount so this is correct at runtime, and `react-hooks` is not configured in
  `eslint.config.mjs`, so no lint noise either.
- **`electron.vite.config.ts` defines** live in the `main` block, which is where `socket.io-client` is
  bundled (`externalizeDeps.exclude`), so the `ws` switches reach the daemon bundle.
- **Panel CSS**: `.edge-panel .wr-root { top: var(--edge-room-top, 0px) }` works because `.wr-root`
  is `position: fixed; top: 0; bottom: 0` (`warroom.css:21-32`); the phone block only overrides
  `bottom`. `html.ct-has-banner body { padding-bottom: 0 }` outranks contact.css's
  `.ct-has-banner body` on specificity, and the class is set on `<html>` (`ContactPrompt.tsx:48`).
- **Email, Outlook**: the only Outlook-ignored properties added are `border-radius` and
  `overflow:hidden` (square fallback) and a small negative `letter-spacing`; every border colour is a
  six-digit hex (the new `templates.spec.ts` check), `cellspacing="0"` is kept by `table()`, the
  Google Fonts `@import` is gone, and all stacks end in a generic family. Separations removed (hero to
  body, body to footer, the story-strip card borders, the transcript fill) are all between surfaces of
  different colour or keep a border; `BAND_RULE` on the dark band is asserted at 3:1 or better.

## Regressions checked and found clean

- No importer of the old `features/oncall/useConfirmedAction` path remains; the three on-call panels,
  `ApiKeys.tsx` and `ConnectedAssistants.tsx` import `../shared/useConfirmedAction`.
- `SectionHeader` gained an optional `meta`; 19 call sites, none broken.
- `cliHandoff` has one caller (`CliAuthHandoff.tsx:214`) and the new fourth argument is optional.
- `SEARCH_TEXT_FIELDS` is module-private (`room-state.port.ts:72,86`).
- `hardShadow`, `FONT_PIXEL`, `BAND_FILL`, `SHADOW_OFFSET` and `card({ raised })` have no remaining
  users in `libs` or `apps`.
- `roomHasSearchableContent` depends on `isDeclarationRow` (`messageRenderers.tsx:102`) and
  `projectAttachments` (`projections/attachments.ts:79`), both exported.
- `BeliefWhyPanel` uses `ConfirmAction` props that exist (`confirmLabel`, `consequence`, `disabled`,
  `initiallyConfirming`).
- `c8817485` ("header comments without dashes") changes comment lines only.

## Prose

No em dash or en dash in any added line of the diff (perl scan over `git diff -U0`, binary pictures
excluded; the same scan counts 45 removed lines that had one, so it is seeing them). User-facing copy
changed in `ConnectionState.tsx`, `NavRail.tsx`, `CliAuthHandoff.tsx`, `auditDescribe.ts`,
`membersModel.ts` and the docs captions reads as sentences with colons, commas or parentheses.

## What was checked

Diffs and live source for: `cli-handoff-client.ts`, `cli-handoff.controller.ts`,
`tenant-auth.service.ts` (full `client` usage), `cli-handoff-grant.service.ts` claims, Edge
`control-plane/auth.ts`, `CliAuthHandoff.tsx` (params, effect, copy), `tenant-idp.ts`;
`ProviderDetail.tsx` (whole file), `IntegrationsPanel.tsx` mount and `useIntegrations.ts`,
`integrations.service.ts` (`listProviders`, `configure`, `healthCheck`, `notifyStaleIntegration`),
`validate.ts`, `plain-http-private.ts`, every adapter's field types; `api/demo.ts`, `api/slo.ts`,
`api/selfMonitoring.ts`, `warroom-ui/api/client.ts`, `proxy-allowlist.ts` and its spec;
`useDismiss.ts` and both callers; `transport.ts`, `live-room.ts`, `daemon/main.ts` freshness,
`App.tsx` (hook positions, pane key, status bar ref), `room-top.ts`, `panel.css`, `warroom.css`,
`contact.css`, `electron.vite.config.ts`, panel `main.tsx`; `overviewModel.ts`, `OverviewPanels.tsx`,
`useOrgOverview.ts`, `overview.service.ts`, `incidents.service.ts` list fold, `incident-events.ts`
flags; `membersModel.ts`, `MembersPanel.tsx`, `SectionHeader.tsx`, `layout.css`;
`useConfirmedAction.ts` and its five callers, `BeliefWhyPanel.tsx`, `ConfirmAction.tsx`;
`email-templates` `tokens.ts`, `components.ts`, `layout.ts`, both specs and every `button()`/`card()`
caller; `RoomSearch.tsx`, `RoomPanel.tsx`, `room-state.port.ts`, `messageRenderers.tsx`,
`projections/attachments.ts`; `auditDescribe.ts` and the `AuditLogEntry` type; the CLI contract doc;
`verification.md` and `verification-edge-live.md` end sections.

## Disposition

All five findings were fixed before merging.

1. Must-fix, Test on a prefilled form: `testConfigOf` (`ProviderDetail.tsx`) sends `{}` when a configured
   provider's form is as saved and no secret is typed, so the server checks what is stored (feature 081).
   Anything typed is tested as typed. Tests in `ProviderDetail.test.tsx` (`testConfigOf`).
2. Save dropping optional stored secrets: a secret the form's connection stores (`storedSecretKeysOf`,
   from the listing's `secretKeys`) says "Saved in the vault. Type it again to keep it when you save."
   while blank. Save still replaces the whole connection; keeping secrets on Save stays a separate
   decision.
3. Email page colour: the body and wrapper table are `SKY` (`#fafafa`, with `bgcolor` for Outlook), so the
   white message reads as a card without its hairline or corners. Asserted in `templates.spec.ts`.
4. `savedValuesOf` docstring rewritten; the connection choice is one helper (`formConnectionOf`).
5. `SEARCH_PROSE_FIELDS` includes `label`; `context.attached` is counted only while pinned
   (`projectAttachments`), so a removed attachment stops drawing the search button.

Found while re-running the checks: `ChatStream.threads.test.tsx` built its fixture from `Date.now()`, and at
23:55 a day separator fell inside a thread. The fixture now starts at local noon.

## Automated PR review on #2403

One blocking finding: a configured provider whose base URL was changed, with its stored token not typed
again, still sent the typed values to Test, which probed without the token, recorded a failed check on the
working connection and could email the admins. Fixed in the form: `untypedStoredSecretsOf` names the stored
secrets still blank once a value changed, and Test asks for them ("Type the API token again to test the
changed values.") instead of calling the server; the stored-secret hint now says "Type it again to save or
test changes." The server is deliberately unchanged: filling a stored secret into typed values would let a
changed base URL carry the vault's token to another host, and the lifecycle-email and freshness suites
(019d) rely on a check of typed values being recorded. The non-blocking note (`key` on the `aside` is
redundant with the caller's) is left as is; it is harmless.
