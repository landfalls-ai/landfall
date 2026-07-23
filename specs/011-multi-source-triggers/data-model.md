# Data Model: Multi-Source Triggers (011)
- **CanonicalTrigger**: { source: 'datadog'|'coralogix'|'grafana', entity, severity, title, signal,
  receivedAt, raw }.
- **SimilarIncident**: { incidentId, title, entity, signal, score, reasons[] }.
- **PageDraft**: { entity, severity, joinUrl, text }.
Invariants: unknown source rejected; no fabrication when history/payload absent; paging is
approval-gated + dry-run (feature 009); untrusted content is data.
