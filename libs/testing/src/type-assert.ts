// type-assert.ts — compile-time shape assertions (pluggable-core T001, research R20).
//
// `Expect<Equal<A, B>>` fails typecheck when two types differ. Used to pin a
// port's member set so a plugin author cannot add an operation the contract
// forbids (the remediation port is the first consumer: no `execute`, `apply`
// or `rollback` member may ever exist, and the guard is the type itself, not a
// review comment).
//
// Usage:
//   type _ = Expect<Equal<keyof RemediationAdapter, 'name' | 'capabilities' | 'describe' | 'dryRun'>>;

export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export type Expect<T extends true> = T;

/** Runtime no-op so a spec file that only carries type assertions still has an `it()`. */
export function typeAssertionsHold(): true {
  return true;
}
