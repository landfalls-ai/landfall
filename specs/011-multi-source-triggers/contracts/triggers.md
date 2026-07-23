# Contract: Multi-Source Triggers (011)
Base `@Controller('o/:slug')`, `SessionAuthGuard + PoliciesGuard member`.
- `POST /triggers/:source/normalize` body=provider payload → `200 CanonicalTrigger` (unknown source → 400).
- `GET /incidents/:incidentId/similar` → `{ items: SimilarIncident[] }` (ranked, read-only, empty when none).
- `GET /incidents/:incidentId/page-draft` → `PageDraft` (send via feature-009 comms, approval-gated dry-run).
Gate: lib normalizers + similarity + page-draft jest spec + typecheck.
