# Senior design review (2026-10-03)

Reviewer: Claude Fable 5.1, checking spec, plan and research against `dev` at `788f8276` and upstream facts
fetched the same day. All findings were applied the same day.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| M1 | must-fix | Folding involvement into the room's attached-sources scope would hide every other source | A separate involvement rule for `kubernetes` sources; attachments untouched; a regression test |
| M2 | must-fix | `topology` is not an additive kind (a closed enum in five places); the graph widget takes no source data | `k8s.topology` as kind `changes` with a `toGraph` adapter and a source-backed graph branch |
| M3 | must-fix | Plugin factories have no queue handle; Beacon runs in the worker, connector reads in core-api, polls in trigger-ingest | `agentRelay` port in `FactoryDeps`, bound in core-api and the worker; results stored and published |
| M4 | must-fix | A compromised agent could involve itself in every incident | Matches checked against offers, current version, cap, idempotent, "may be involved" |
| M5 | must-fix | 128 MiB contradicts 1,000 nodes and 30,000 pods | Sized limit table, memory limiter, informer transforms |
| M6 | must-fix | Env values leak through last-applied-configuration and annotations | Strip both, `managedFields`, env values; allow-listed annotations; then gitleaks |
| S1 | should-fix | Streams with consumer groups for a single consumer | Per-connection list with deadlines and a wake |
| S2 | should-fix | Triggering does not fit `TriggerProvider` auth modes | `/agents/v1/trigger` calls `TriggersService`; `kubernetes` added to provider ids |
| S3 | should-fix | Wrong precedent for the rotation overlap | Cite `ApiKey`; define both hash columns |
| S4 | should-fix | Liveness does not fit the 24 h freshness classifier or the panel; verify is always called | Four states, verify reads last-seen, a shared notifier |
| S5 | should-fix | Offers undefined | Enumerated fields, monotonic version, opaque refs, read model |
| S6 | should-fix | Alert labels are not persisted | `payload.hints` on `incident.triggered` |
| S7 | should-fix | Collector internals drawn backwards; OCB version | Extension owns the buffer; v0.162 from `otelcol-k8s` |
| S8 | should-fix | Local run contradicts "HTTPS only" | Dev-build-only insecure setting; `host.docker.internal` |
| S9 | should-fix | NetworkPolicy cannot name a domain | CIDR list; Cilium `toFQDNs` documented |
| S10 | should-fix | RBAC not written out | Written out per API group |
| S11 | should-fix | Caddy and Nest limits, dropped polls | Header-keyed limit on `/agents/*`; dropped poll is a reconnect |
| S12 | should-fix | Uninstall, upgrade, many clusters, one org, by-hand route, untestable SCs | All specified |
| notes | note | The amendment wording; phasing | Amendment text in the plan; involvement before queries |
