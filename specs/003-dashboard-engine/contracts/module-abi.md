# Module ABI — the data-only sandbox contract

Generalized from the reference engine (`public/host.js`, `src/build-pipeline.js`,
`modules/*/panel.wat`). A widget module is a WebAssembly module that produces **data only**. The
build-time boundary validates this ABI; the runtime worker drives it.

## Host imports (allowlist)

A module MAY import **only** these host functions. Any other import (WASI sockets/fs, `fd_write`,
etc.) is **rejected at build** (reference: `IMPORT_ALLOWLIST`; `modules/evil-import` is refused).

```
env.host_log(ptr: i32, len: i32)        // structured logging only (bytes in linear memory)
env.host_fetch(descPtr: i32) -> i32     // request a scoped plugin read; host mediates the call.
                                        // returns a status code; data is written back into memory.
```

> The module has **no network/filesystem/credential import**. `host_fetch` does not give the module
> network access — it hands a *scoped descriptor* to the host, which routes it through the
> feature-002 credential proxy (tenant + scope enforced server-side) and writes the returned **raw**
> payload back into the module's memory. The module cannot reach anything except through the host.

## Required exports (the ABI the build validates)

```
memory                                  // the module's linear memory (data exchange surface)
build_query() -> i32                     // write a scoped invocation descriptor into memory; return status
data_ptr() -> i32                        // offset where the host writes the raw fetched payload
transform(len: i32) -> i32               // shape the raw payload into widget data; return produced length
```

Missing any required export → **rejected at build** (reference: `REQUIRED_EXPORTS`).

## The drive cycle (runtime worker)

Mirrors the reference host's three phases; the network call lives entirely in the host:

1. **build_query** — the module writes a **scoped descriptor** (which feature-002
   `source`/`operation`/`resource`/params, all as ids the trusted catalog owns) into memory. A
   malicious module may write a *forged* descriptor here.
2. **host fetch** — the **host** (not the module) reads the descriptor and calls the feature-002
   proxy. The proxy derives tenant from the verified session, **scope-checks against the signed
   manifest**, and returns **raw** provider data — or a `scope-denied` error. The host writes the
   raw payload at `data_ptr()`.
3. **transform** — the module shapes the raw payload into the widget's data (in place / into memory);
   the host reads `transform`'s produced length, extracts the data, and **validates it against the
   WidgetType data contract** before it is allowed to render.

## Scoped descriptor (generalizes the reference's integer descriptor)

The reference wrote `[metric, stat, period, count, tenant]` as integers. Landfall writes a
plugin-invocation descriptor whose ids are resolved by the **trusted** catalog (not the module):

```
descriptor := { sourceId: int, operationId: int, resourceId: int, paramIds: int[] }
```

- The module only fills scoped ids; the host maps ids → concrete `(source, operation, resource,
  params)` for the feature-002 proxy. Capability minimization: the module can name only what the
  catalog + manifest scope allow.
- `tenant` is **never** taken from the descriptor — the wall uses the verified session tenant.

## Determinism / limits

- Instantiated with hard limits (`cpuMs`, `wallMs`, `memoryBytes`, `maxOutputBytes`); exceeding any
  → the worker kills the execution and returns a structured limit error (`timeout`/`oom`/
  `output-too-large`).
- No wall-clock / randomness capability is imported, so a given (code, raw payload) transform is
  reproducible (aids eval determinism; live *data* still varies).
