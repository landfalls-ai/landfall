// authorizer.ts — the fine-grained authorization port (pluggable-core T111,
// research.md R21, contracts/phase-3-ports.md "Authorizer").
//
// The port is the EXISTING surface of `OpenFgaService` — `check`, `writeTuples`,
// `deleteTuples`, with the signatures that class has today — plus the `name` /
// `capabilities()` pair every port in this feature carries. The object-id
// helpers are pure functions exported below so callers do not need an
// authorizer instance to format an id.

/** A relation tuple in `{ user, relation, object }` form. */
export interface RelationTuple {
  user: string;
  relation: string;
  object: string;
}

export interface AuthorizerCapabilities {
  /** The backend can enumerate the objects a user holds a relation on (OpenFGA ListObjects). */
  readonly listObjects: boolean;
  /** Whether a `check` issued right after `writeTuples` resolves is guaranteed to see the write. */
  readonly consistency: 'eventual' | 'strong';
}

export interface Authorizer {
  readonly name: string;
  capabilities(): AuthorizerCapabilities;
  /** `true` iff `user` has `relation` on `object`. Default-deny: any error yields `false`. */
  check(user: string, relation: string, object: string): Promise<boolean>;
  /** Writes relationship tuples. Best-effort and idempotent: an already-present tuple is success. */
  writeTuples(tuples: RelationTuple[]): Promise<void>;
  /** Deletes relationship tuples. Best-effort and idempotent: an already-absent tuple is success. */
  deleteTuples(tuples: RelationTuple[]): Promise<void>;
}

/** DI token for the resolved {@link Authorizer}. */
export const AUTHORIZER = Symbol('AUTHORIZER');

/** Thrown by the resolver when the selected authorizer cannot be provided. */
export class AuthorizerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthorizerUnavailableError';
  }
}

/** Formats an organization object id: `organization:<tenantId>`. */
export function orgObject(tenantId: string): string {
  return `organization:${tenantId}`;
}

/** Formats an incident object id: `incident:<incidentId>`. */
export function incidentObject(incidentId: string): string {
  return `incident:${incidentId}`;
}

/** Formats a user subject id: `user:<userId>`. */
export function userSubject(userId: string): string {
  return `user:${userId}`;
}
