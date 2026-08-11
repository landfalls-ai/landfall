# Contract — `libs/net-policy` extraction (FR-007, SC-005)

## What moves

`libs/tenant-idp/src/ip-policy.ts` and `libs/tenant-idp/src/safe-fetch.ts` move, byte-for-byte
(function bodies, doc comments, and all), to `libs/net-policy/src/ip-policy.ts` and
`libs/net-policy/src/safe-fetch.ts`. Both files have zero imports from anywhere else in
`libs/tenant-idp` today (verified: their only imports are `node:dns`/`node:http`/`node:https` and
each other — `safe-fetch.ts` imports from `./ip-policy`), so the move is a pure relocation with no
entanglement to untangle.

## New library shape

```
libs/net-policy/
├── project.json          # mirrors libs/tenant-idp/project.json's targets exactly (lint/typecheck/test)
├── package.json           # name: "@landfall/net-policy", matching the sibling libs' package.json shape
├── tsconfig.lib.json
├── tsconfig.spec.json
├── jest.config.ts          # testMatch <rootDir>/test/**/*.spec.ts, mirroring libs/tenant-idp/jest.config.ts
├── src/
│   ├── index.ts            # re-exports everything ip-policy.ts + safe-fetch.ts currently export
│   ├── ip-policy.ts
│   └── safe-fetch.ts
└── test/
    ├── ip-policy.spec.ts    # moved verbatim from libs/tenant-idp/test/ip-policy.spec.ts
    └── safe-fetch.spec.ts   # moved verbatim from libs/tenant-idp/test/safe-fetch.spec.ts
```

`tsconfig.base.json` gains one path entry: `"@landfall/net-policy": ["libs/net-policy/src/index.ts"]`,
alphabetically ordered alongside the existing 27 `@landfall/*` entries.

**Addition found during #333 planning (research.md R6):** `libs/net-policy/src/index.ts` also
exports one new function beyond the moved `ip-policy.ts`/`safe-fetch.ts` API surface —
`devExemptAddressPolicy(real: typeof classifyAddress): typeof classifyAddress` (and a hostname
equivalent) — a wrapper that additionally permits `loopback`/`private`/`link-local`/`carrier-grade-nat`
while still refusing every other `IpRefusalReason`. This is new code, not part of the verbatim move;
it lives in a new `libs/net-policy/src/dev-exemption.ts` (+ its own `test/dev-exemption.spec.ts`),
consumed via `resolveAndValidate`'s existing `classifyAddressOverride`/`classifyHostnameOverride`
options — never a new option on `SafeFetchOptions` itself.

## `libs/tenant-idp` after the move

`libs/tenant-idp/src/index.ts`'s address-policy exports change from a direct re-export of local
files to a re-export of `@landfall/net-policy`:

```ts
export {
  classifyAddress, classifyHostname, classifyIpv4, classifyIpv6,
  isAddressAllowed, parseIpv4, parseIpv6,
} from '@landfall/net-policy';
export type { IpVerdict, IpRefusalReason } from '@landfall/net-policy';

export {
  safeFetch, safeFetchJson, resolveAndValidate, SafeFetchError, DEFAULTS, SIZE_CAPS,
} from '@landfall/net-policy';
export type { SafeFetchOptions, SafeFetchResult, FetchRefusalReason } from '@landfall/net-policy';
```

Every other export in `libs/tenant-idp/src/index.ts` (`jwks-policy`, `discovery`, `domain-claim`,
`return-to`) is untouched. `libs/tenant-idp` adds `@landfall/net-policy` as a dependency in its
`package.json`/`tsconfig.lib.json` path references, the same shape any other cross-lib dependency
in this monorepo already takes.

## Regression gate (SC-002/SC-005, mirrors the epic's own success criterion)

- `libs/tenant-idp/test/ip-policy.spec.ts` and `libs/tenant-idp/test/safe-fetch.spec.ts` are DELETED
  from `libs/tenant-idp` (their content lives on, verbatim, as `libs/net-policy/test/*.spec.ts`) —
  not duplicated. A duplicate copy left behind would itself be a second implementation-adjacent
  artifact the epic's SC explicitly rules out maintaining two of.
- Every existing consumer file under `apps/core-api/src/tenant-idp/` continues to import
  `classifyAddress`/`safeFetch`/etc. from `@landfall/tenant-idp` exactly as today — **zero edits**
  to any of those eight files. This is the regression proof: if any of them needed to change, the
  extraction was not actually transparent.
- `grep -rn "classifyAddress\|classifyHostname\|resolveAndValidate" libs/ apps/ --include=*.ts | grep -v net-policy | grep -v tenant-idp/src/index.ts` returns only call sites (imports of the re-exported names), never a second definition — the literal check behind FR-007/SC-005.
