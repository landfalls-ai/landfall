// in-memory-authorizer.ts — the test/local Authorizer (pluggable-core T111,
// research.md R21). Evaluates the SAME authorization model `OpenFgaService`
// writes to OpenFGA (`AUTHORIZATION_MODEL` in openfga.service.ts) over an
// in-process tuple set, so `AUTHORIZER=memory` answers the fixtures the
// permission tests use the way the real engine does.
//
// Supported userset rewrites (the whole of the shipped model, and a little more):
//   - `this`             direct assignment; a tuple's user may also be a userset
//                        (`organization:x#member`), expanded recursively
//   - `computedUserset`  `define member: [user] or admin`
//   - `union` / `intersection` / `difference`
//   - `tupleToUserset`   `define approver: admin from parent`
// Writes are validated against the model the way OpenFGA validates them: a tuple
// whose object type, relation, or user type the model does not declare is
// rejected (logged and skipped, matching the real service's swallow-and-warn).
//
// NOT supported (documented, not guessed): conditions / contextual tuples,
// wildcard subjects (`user:*`), ListObjects / ListUsers, type-checking of
// userset-typed assignments (`directly_related_user_types` entries carrying a
// `relation` — accepted, not validated), and any consistency other than
// immediate: every write is visible to the next `check`, which is why
// `capabilities().consistency` is `strong` here and `eventual` for OpenFGA.
import { Logger } from '@nestjs/common';
import { assertNotProduction } from '@landfall/config';
import type { WriteAuthorizationModelRequest } from '@openfga/sdk';
import type { Authorizer, AuthorizerCapabilities, RelationTuple } from './authorizer';
import { AUTHORIZATION_MODEL } from './openfga.service';

export interface InMemoryAuthorizerOptions {
  /** Defaults to the model `OpenFgaService` writes; a test may pass its own. */
  model?: WriteAuthorizationModelRequest;
  /** Defaults to `process.env.NODE_ENV`; `production` refuses to construct. */
  nodeEnv?: string;
}

/** One userset rewrite in the SDK's JSON model (a structural subset of `Userset`). */
interface UsersetRewrite {
  this?: object;
  computedUserset?: { relation?: string };
  tupleToUserset?: { tupleset?: { relation?: string }; computedUserset?: { relation?: string } };
  union?: { child?: UsersetRewrite[] };
  intersection?: { child?: UsersetRewrite[] };
  difference?: { base?: UsersetRewrite; subtract?: UsersetRewrite };
}

/** Guards against a model whose rewrites loop back on themselves. */
const MAX_DEPTH = 32;

function tupleKey({ user, relation, object }: RelationTuple): string {
  return `${user}|${relation}|${object}`;
}

function typeOf(id: string): string {
  const colon = id.indexOf(':');
  return colon === -1 ? id : id.slice(0, colon);
}

export class InMemoryAuthorizer implements Authorizer {
  readonly name = 'memory';
  private readonly logger = new Logger(InMemoryAuthorizer.name);
  private readonly model: WriteAuthorizationModelRequest;
  private readonly tuples = new Map<string, RelationTuple>();

  constructor(options: InMemoryAuthorizerOptions = {}) {
    assertNotProduction('InMemoryAuthorizer', options.nodeEnv ?? process.env.NODE_ENV);
    this.model = options.model ?? AUTHORIZATION_MODEL;
  }

  capabilities(): AuthorizerCapabilities {
    return { listObjects: false, consistency: 'strong' };
  }

  async check(user: string, relation: string, object: string): Promise<boolean> {
    try {
      return this.evaluate(user, relation, object, 0);
    } catch (error) {
      // Default-deny, the same way the OpenFGA-backed service treats an API error.
      this.logger.debug(`in-memory check denied on error (${user} ${relation} ${object}): ${String(error)}`);
      return false;
    }
  }

  async writeTuples(tuples: RelationTuple[]): Promise<void> {
    for (const tuple of tuples) {
      if (!this.isValidForModel(tuple)) continue;
      this.tuples.set(tupleKey(tuple), { ...tuple });
    }
  }

  async deleteTuples(tuples: RelationTuple[]): Promise<void> {
    for (const tuple of tuples) {
      this.tuples.delete(tupleKey(tuple));
    }
  }

  /** Every tuple currently held — for assertions in tests, not for callers. */
  snapshot(): RelationTuple[] {
    return [...this.tuples.values()].map((tuple) => ({ ...tuple }));
  }

  // ── model evaluation ───────────────────────────────────────────────────────

  private typeDefinition(type: string) {
    return this.model.type_definitions.find((definition) => definition.type === type);
  }

  private isValidForModel(tuple: RelationTuple): boolean {
    const definition = this.typeDefinition(typeOf(tuple.object));
    const rewrite = definition?.relations?.[tuple.relation];
    if (!definition || !rewrite) {
      this.logger.warn(`in-memory writeTuples rejected ${tupleKey(tuple)}: unknown object type or relation`);
      return false;
    }
    // A userset subject (`organization:x#member`) is accepted without type-checking (see header).
    if (tuple.user.includes('#')) return true;
    const allowed = definition.metadata?.relations?.[tuple.relation]?.directly_related_user_types ?? [];
    const userType = typeOf(tuple.user);
    if (!allowed.some((entry) => entry.type === userType && !entry.relation)) {
      this.logger.warn(
        `in-memory writeTuples rejected ${tupleKey(tuple)}: user type ${userType} is not assignable to ${tuple.relation}`,
      );
      return false;
    }
    return true;
  }

  private evaluate(user: string, relation: string, object: string, depth: number): boolean {
    if (depth > MAX_DEPTH) throw new Error('userset rewrite depth exceeded');
    const definition = this.typeDefinition(typeOf(object));
    const rewrite = definition?.relations?.[relation] as UsersetRewrite | undefined;
    if (!rewrite) return false;
    return this.evaluateRewrite(rewrite, user, relation, object, depth);
  }

  private evaluateRewrite(
    rewrite: UsersetRewrite,
    user: string,
    relation: string,
    object: string,
    depth: number,
  ): boolean {
    if (rewrite.this && this.hasDirect(user, relation, object, depth)) {
      return true;
    }
    if (rewrite.computedUserset?.relation) {
      if (this.evaluate(user, rewrite.computedUserset.relation, object, depth + 1)) return true;
    }
    if (rewrite.tupleToUserset) {
      const tupleset = rewrite.tupleToUserset.tupleset?.relation;
      const computed = rewrite.tupleToUserset.computedUserset?.relation;
      if (tupleset && computed) {
        for (const tuple of this.tuples.values()) {
          if (tuple.relation !== tupleset || tuple.object !== object) continue;
          if (this.evaluate(user, computed, tuple.user, depth + 1)) return true;
        }
      }
    }
    if (rewrite.union?.child?.some((child) => this.evaluateRewrite(child, user, relation, object, depth + 1))) {
      return true;
    }
    if (
      rewrite.intersection?.child?.length &&
      rewrite.intersection.child.every((child) => this.evaluateRewrite(child, user, relation, object, depth + 1))
    ) {
      return true;
    }
    if (rewrite.difference?.base) {
      const inBase = this.evaluateRewrite(rewrite.difference.base, user, relation, object, depth + 1);
      const subtracted = rewrite.difference.subtract
        ? this.evaluateRewrite(rewrite.difference.subtract, user, relation, object, depth + 1)
        : false;
      if (inBase && !subtracted) return true;
    }
    return false;
  }

  /** Direct assignment, expanding userset subjects (`type:id#relation`) recursively. */
  private hasDirect(user: string, relation: string, object: string, depth: number): boolean {
    if (this.tuples.has(tupleKey({ user, relation, object }))) return true;
    for (const tuple of this.tuples.values()) {
      if (tuple.relation !== relation || tuple.object !== object) continue;
      const hash = tuple.user.indexOf('#');
      if (hash === -1) continue;
      const subjectObject = tuple.user.slice(0, hash);
      const subjectRelation = tuple.user.slice(hash + 1);
      if (this.evaluate(user, subjectRelation, subjectObject, depth + 1)) return true;
    }
    return false;
  }
}
