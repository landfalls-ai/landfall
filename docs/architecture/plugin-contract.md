# Contract: the Landfall plugin contract

> Origin: copied from `specs/20260906-202137-pluggable-core/contracts/plugin-contract.md` (T006); the spec directory is the point-in-time record, this page is the living copy.

Every port introduced by this feature satisfies all of the following. This is the contract a
conformance suite and the guard spec enforce; it is the same shape `ContextDriver` already has.

## 1. Port

- Declared in a pure `libs/*` package (no `@nestjs/*` import in the port file).
- Either a TS `interface` (then a `Symbol` token) or an `abstract class` (then the class is the
  token). One rule per port, chosen by whether the port can be a class.
- Members: `readonly name: string`, `capabilities(): <PortCapabilities>`, and the port's
  operations. No member the port's safety invariants forbid (see §6).
- Errors: a typed error taxonomy exported next to the port (`<Port>UnavailableError`,
  `<Port>ConflictError`, `<Port>NotFoundError` as applicable). Implementations throw only those
  for expected failures.

## 2. Token and provider entry

- Token file next to the NestJS wiring: `export const X = Symbol('X')` or the abstract class.
- Exactly one provider entry per process: `{ provide: X, useFactory: resolveX, inject: [AppConfigService, ...defaults] }`.
- Per-tenant variation: a subclass bound with `useExisting` that resolves the tenant's choice per
  call; the base token stays the injection point.

## 3. Resolver

- Own file `resolve-<port>.ts`, a plain exported function, unit-testable without the DI graph.
- Reads one selector from `AppConfigService`; validates companions; returns the implementation
  or a `Promise` of it (connect at boot).
- Fails closed: unknown value, recognized-but-unavailable value, or missing companion throws a
  message naming the variable and accepted values. Never falls back silently.

## 4. Selector

- One `z.enum([...]).default('<today>')` in `libs/config/src/config.schema.ts`; one typed getter.
- The default reproduces pre-feature behaviour byte-for-byte.

## 5. Implementations

- The production default (today's behaviour) and an in-memory implementation are mandatory.
- The in-memory implementation lives with the port, refuses to construct when `NODE_ENV ===
  'production'`, and passes the conformance suite in the lib's own Jest project.
- Every implementation passes the conformance suite; production implementations run it in the
  integration project against real backing services.

## 6. Safety in the shape

- Telemetry ports: no write operation. MCP-derived operations require `readOnlyHint: true`.
- Remediation: `describe`, `dryRun`, `capabilities` only; a type-level test and a source scan
  forbid `execute`, `apply`, `rollback`.
- Memory: `applyWrite` runs behind the admission guard, which rejects any entry whose
  `sourceClaimSeq` is not an admitted claim; the extraction service and the audited admin path
  are the only writers, both through the port.
- Comms: any adapter is reachable only through `CommsService.send` after `canSend`.

## 7. Conformance suite

- `libs/<lib>/conformance/<port>-conformance.ts` exporting `run<Port>Conformance(getHarness)`.
- One `it()` per behaviour; baseline-relative assertions (never absolute ids or seqs).
- Covers: every method; every documented error; tenant isolation where the port carries tenant
  data; capability-declared skips (`it.skip` with the capability name when the implementation
  declares it unsupported; failure when it declares support and does not deliver).

## 8. Guard spec

- `apps/core-api/src/ports-injected-by-token.spec.ts`: a table of `(token, concrete class
  names, allow-listed files)`; scans non-spec `.ts` files for `new <Concrete>(` and
  `: <Concrete>` in constructor parameters outside the allow-list; fails naming the file.
- A second spec, `selectors-default.spec.ts`, resolves every selector with an empty environment
  and asserts the returned class is the pre-feature implementation.

## 9. Documentation

- `docs/architecture/pluggability-map.md` grade for the component updated in the same PR.
- If the port wraps an externally facing integration, the integration Definition of Done applies.
