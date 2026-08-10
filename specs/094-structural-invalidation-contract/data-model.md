# Data Model: Make the invalidation contract structural

No database schema, migration, persisted entity, or wire-format change — this story's entire
deliverable is two automated source-code checks (FR-001–FR-010). There is no runtime data model.

## Conceptual entities (for traceability only — not stored anywhere)

- **Must-invalidate `ConfigStore` operation**: A `ConfigStore` interface method whose name is not
  in the documented exclusion set `{get, list, recordHealth}` — derived at test-run time by reading
  `libs/integrations/src/config-store.ts`'s source text, never stored or persisted (research.md R2).
- **Documented resolver-bypass exception**: The single named, dated exception this story's
  additive assertion (layered on story #291's widened guard) may carry — today, none; the one
  candidate exception (`remediation.service.ts`) is expected to already be resolved by story #290
  and covered by story #291 before this story's own check is written (research.md R1), so this
  story's exclusion list is expected to ship empty.
