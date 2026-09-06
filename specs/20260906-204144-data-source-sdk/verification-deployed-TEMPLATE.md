# Deployed verification: Data Source SDK (template)

Copy to `verification-deployed-<YYYY-MM-DD>.md` and fill in while running the steps on
`app.landfalls.ai` against the operator organization. Every step names what to capture. Do
not run the unstaged redeploy on the app box (see the 2026-09-05 outage record); the code
lands through the normal `dev` merge.

## 0. Preconditions

- PR merged to `dev`, deploy workflow green, `GET /health/ready` on `api.landfalls.ai` OK.
- Migration `0057_source_installs` applied by the deploy (check the migrations table).
- Operator session as an org admin.

## 1. Remote source (US4)

1. Start the reference server somewhere reachable from the platform (or a tunnel):
   `node dist/libs/signals/protocol/reference-server.js --http <port> --token <token>`.
2. Settings → Integrations → Remote source: base URL, transport HTTP, token. Test connection.
   - Capture `apps/docs/public/images/remote-source/connect-panel.jpg` (the filled form).
   - Capture `apps/docs/public/images/remote-source/test-connection-ok.jpg` (Connected, with
     the captured capabilities visible).
3. Open an incident; confirm Beacon's opening prompt lists `remote` with its operations.
4. Fire the trigger payload with the org ingest token; confirm an incident opens attributed to
   the remote connection and a second identical payload deduplicates.

| Check | Result | Evidence |
|---|---|---|
| Test connection → Connected | | screenshot |
| Catalog shows `remote` with kinds | | prompt excerpt or `GET /o/:slug/plugins` |
| Trigger opens an incident attributed to `remote` | | incident link, `incident.triggered` payload |
| Duplicate payload deduplicated | | timeline |

## 2. Joining agent (US1)

1. Share the incident with an agent (share link), join from `landfall-edge mcp-serve` or the
   hosted connector.
2. Call `get_signal_catalog`, then `query_signals` on one advertised operation.
3. Settings → Audit: the `signals.invoke` row names the agent instance as actor and the human
   in metadata.

| Check | Result | Evidence |
|---|---|---|
| Catalog identical to the investigator's | | |
| Query returns the raw envelope | | |
| Audit row actor/metadata | | |

## 3. Marketplace (US5)

1. Settings → Integrations → Marketplace: uninstall a source with no connection; confirm its
   card leaves Integrations and `GET /o/:slug/plugins` no longer lists it; reinstall.
2. Try to uninstall a source with a live connection; confirm the refusal with the count.

| Check | Result | Evidence |
|---|---|---|
| Uninstall hides card and catalog entry | | |
| Reinstall restores both | | |
| Refusal while connected | | |

## 4. Discovery across sources (US2)

Run one investigation and confirm `discover_metrics` and `discover_log_groups` reached every
connected source that declares the kind (the harness check `discovery-reaches-declared-kinds`
is the local equivalent).

## 5. Sign-off

- Date, operator, commit on `dev`, and any deviation observed.
