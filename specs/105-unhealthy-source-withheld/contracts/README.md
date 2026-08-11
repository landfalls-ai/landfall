# Contracts

This feature adds no new HTTP endpoint, request shape, or response shape — no OpenAPI fragment
belongs here. The only interface it changes is the internal `SourceResolution`/`RefusedSource`
discriminated union in `apps/core-api/src/signals/tenant-credential-resolver.ts` (one new
`'unhealthy'` member) and one internal refusal-message branch in
`apps/core-api/src/diagnosis/live-data.ts`, both documented in `../data-model.md`.

The externally-visible surfaces this feature affects (the investigator agent's discover/query
tool responses, carried as a `partial: true` + `error: string` envelope) are unchanged in shape
— only the *content* of `error` differs for the one new case, and only when a source is
specifically withheld for a known credential failure rather than any other reason.
