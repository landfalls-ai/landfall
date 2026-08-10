# Contract: two structural checks

No HTTP endpoint, no route, no runtime interface — both checks are `jest` spec files evaluated at
test-run time. Documented here as the "contract" this story ships, per this repo's convention of
using `contracts/` for whatever the feature's actual externally-observable surface is (here: the
CI-enforced assertions themselves).

## Check 1 — `ConfigStore` mutation → invalidation (FR-001–FR-003), new file

```ts
// apps/core-api/src/signals/credential-invalidation-contract.spec.ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../../..');
const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf8');

// Methods that mutate ConfigStore state but are NOT credential-relevant (research.md R2) —
// a SHORT, JUSTIFIED exclusion list; everything else in the interface is must-invalidate
// by default, so a newly added mutating method is covered with zero edit here.
const NOT_CREDENTIAL_RELEVANT = new Set(['get', 'list', 'recordHealth']);

describe('credential-invalidation-contract — every mutating ConfigStore op invalidates (issue #307/#310)', () => {
  it('derives the must-invalidate operation set from ConfigStore itself, not a restated list', () => {
    const src = read('libs/integrations/src/config-store.ts');
    const iface = src.slice(src.indexOf('export interface ConfigStore'), src.indexOf('\n}', src.indexOf('export interface ConfigStore')));
    const methodNames = [...iface.matchAll(/^\s*(\w+)\(/gm)].map((m) => m[1]);
    const mustInvalidate = methodNames.filter((m) => !NOT_CREDENTIAL_RELEVANT.has(m));
    // Canary: documents today's derived set explicitly. A 6th ConfigStore method that
    // isn't excluded above changes this array — the point is that changing it requires
    // touching NOT_CREDENTIAL_RELEVANT deliberately, not that this line never moves.
    expect(mustInvalidate.sort()).toEqual(['remove', 'save']);
  });

  it('IntegrationsService.configure() invalidates immediately after store.save()', () => {
    const src = read('apps/core-api/src/integrations/integrations.service.ts');
    // Structural, not behavioral (matches sc010's precedent): assert the CALL SITE, not
    // an observed runtime effect — proves the wiring exists even if the invalidator is
    // itself a no-op stub in a given test double.
    expect(src).toMatch(/store\.save\([^)]*\)[\s\S]{0,200}invalidator\?\.invalidate\(/);
  });

  it('IntegrationsService.removeConnection() invalidates immediately after store.remove()', () => {
    const src = read('apps/core-api/src/integrations/integrations.service.ts');
    expect(src).toMatch(/store\.remove\([^)]*\)[\s\S]{0,200}invalidator\?\.invalidate\(/);
  });
});
```

`[BLOCKED: #308]` — `invalidator?.invalidate(` does not exist in `integrations.service.ts` until
story #308 lands (it introduces the `CREDENTIAL_CACHE_INVALIDATOR` injection point per its own
`contracts/invalidation-port.md`).

## Check 2 — resolver-bypass exception, additive block on story #291's file

```ts
// apps/core-api/src/signals/no-env-credentials.spec.ts (EXTEND, do not create a new file — R1)
describe('issue #310 — the resolver-bypass guard has no undocumented exception', () => {
  it('the RESOLVER_BYPASS_EXEMPT list (introduced by #291) carries only justified, commented entries', () => {
    const src = read('apps/core-api/src/signals/no-env-credentials.spec.ts');
    // #291 ships this as a short, in-file exempt list (research.md R4 there). This
    // assertion is a canary: it fails loudly if a NEW, uncommented entry appears,
    // rather than silently accepting scope creep in an unrelated PR.
    const exemptBlock = src.slice(src.indexOf('RESOLVER_BYPASS_EXEMPT'), src.indexOf(']', src.indexOf('RESOLVER_BYPASS_EXEMPT')));
    const entries = [...exemptBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    for (const entry of entries) {
      // Every exempt path must be preceded by a same-line or prior-line comment —
      // "a short, commented list" per #291 FR-007, verified here rather than assumed.
      const idx = exemptBlock.indexOf(entry);
      const precedingLine = exemptBlock.slice(0, idx).split('\n').slice(-2).join('\n');
      expect(precedingLine).toMatch(/\/\//);
    }
  });
});
```

`[BLOCKED: #291]` — `no-env-credentials.spec.ts` does not yet have a `RESOLVER_BYPASS_EXEMPT`
symbol (or equivalent) until story #291 lands; the exact symbol name is #291's own implementation
decision (this story's task will re-read #291's landed code before finalizing this assertion,
rather than guessing the name now — flagged explicitly in tasks.md).

## Failure-message contract (FR-008)

Both checks' `expect(...)` calls are accompanied by a Jest custom failure message (or a
preceding comment immediately above the assertion) that includes the literal string `#307` (or
`#310`/`#291` as appropriate) so a `grep`-based search or a reader scrolling past a red CI run can
find the originating issue without additional context.
