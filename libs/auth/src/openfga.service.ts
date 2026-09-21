import {
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  OpenFgaClient,
  type TupleKey,
  type TupleKeyWithoutCondition,
  type WriteAuthorizationModelRequest,
} from '@openfga/sdk';
import {
  incidentObject,
  orgObject,
  userSubject,
  type Authorizer,
  type AuthorizerCapabilities,
  type RelationTuple,
} from './authorizer';

// The tuple shape now lives on the port (pluggable-core T111); re-exported so
// the existing `import { RelationTuple } from './openfga.service'` sites hold.
export type { RelationTuple } from './authorizer';

/** The store name Landfall reuses / creates in OpenFGA. */
const STORE_NAME = 'landfall';

/**
 * The Landfall authorization model, mirroring
 * `deploy/docker/openfga/authorization-model.fga` (schema 1.1):
 *
 * ```
 * type user
 * type organization
 *   relations
 *     define admin: [user]
 *     define member: [user] or admin
 * type incident
 *   relations
 *     define parent: [organization]
 *     define viewer: [user]
 *     define approver: [user] or admin from parent
 * ```
 *
 * Expressed as the JSON model the SDK's `writeAuthorizationModel` accepts.
 * `this: {}` is the direct-assignment sentinel; `union` is `or`;
 * `tupleToUserset` is `<relation> from <tupleset>` (here: `admin from parent`).
 */
export const AUTHORIZATION_MODEL: WriteAuthorizationModelRequest = {
  schema_version: '1.1',
  type_definitions: [
    { type: 'user', relations: {}, metadata: { relations: {} } },
    {
      type: 'organization',
      relations: {
        // admin is directly assigned; member is direct OR any admin
        // (admin implies member — NOT the reverse).
        admin: { this: {} },
        member: {
          union: {
            child: [{ this: {} }, { computedUserset: { relation: 'admin' } }],
          },
        },
      },
      metadata: {
        relations: {
          admin: { directly_related_user_types: [{ type: 'user' }] },
          member: { directly_related_user_types: [{ type: 'user' }] },
        },
      },
    },
    {
      type: 'incident',
      relations: {
        parent: { this: {} },
        viewer: { this: {} },
        approver: {
          union: {
            child: [
              { this: {} },
              {
                tupleToUserset: {
                  tupleset: { relation: 'parent' },
                  computedUserset: { relation: 'admin' },
                },
              },
            ],
          },
        },
      },
      metadata: {
        relations: {
          parent: { directly_related_user_types: [{ type: 'organization' }] },
          viewer: { directly_related_user_types: [{ type: 'user' }] },
          approver: { directly_related_user_types: [{ type: 'user' }] },
        },
      },
    },
  ],
};

/**
 * Fine-grained authorization service backed by OpenFGA (US4, T049).
 *
 * Wraps the `@openfga/sdk` {@link OpenFgaClient}, pointed at
 * {@link AppConfigService.openfgaApiUrl}. On module init it idempotently ensures
 * a store named `landfall` exists (reusing an existing one, else creating it) and
 * writes the Landfall authorization model, caching the resulting store id and
 * authorization model id on the client for all subsequent calls.
 *
 * All relationship checks are **default-deny**: any transport or API error
 * resolves to `false` rather than throwing, so an OpenFGA outage fails closed.
 *
 * Pluggable-core T111 (research.md R21): this class is the `openfga`
 * implementation of the {@link Authorizer} port; its public surface is the
 * port's, unchanged. Injectors take `@Inject(AUTHORIZER)`; the class token is
 * only provided when the `AUTHORIZER` selector says `openfga`.
 */
@Injectable()
export class OpenFgaService implements OnModuleInit, Authorizer {
  readonly name = 'openfga';
  private readonly logger = new Logger(OpenFgaService.name);
  private readonly client: OpenFgaClient;

  /** Resolved once {@link onModuleInit} completes; `undefined` before that. */
  private storeId?: string;

  /** The most recent initialization failure, kept only so {@link ready} can
   * report *why* readiness never arrived instead of a bare timeout. */
  private lastInitError?: unknown;

  /**
   * The in-flight (or last completed) {@link attemptInit} call, memoized so a
   * second concurrent caller awaits the SAME attempt instead of starting a
   * duplicate one. This matters because this instance is exposed under two DI
   * tokens — the `OpenFgaService` class token, and `AUTHORIZER` (`resolveAuthorizer`
   * in `resolve-authorizer.ts` returns this exact instance) — and Nest's module
   * init hook calls `onModuleInit()` once per PROVIDER TOKEN whose resolved
   * value implements it, not once per instance. Two concurrent, independent
   * `attemptInit()` runs each call `ensureStore()`/`writeAuthorizationModel()`
   * against the SAME shared `this.client`, and depending on interleaving can
   * leave `this.storeId` (set last by whichever finishes last) referencing a
   * DIFFERENT store than the one `this.client.storeId`/`authorizationModelId`
   * end up holding — `check()` then genuinely queries a store the just-written
   * owner tuple never reached, denying every call for the life of the process
   * with no error anywhere. Reproduced locally: two `onModuleInit()` calls on
   * one instance, two distinct stores created, write and read landing on
   * different ones. Cleared back to `undefined` on a failed attempt so a later
   * `ready()` retry can start a fresh one.
   */
  private initPromise?: Promise<void>;

  constructor(private readonly config: AppConfigService) {
    this.client = new OpenFgaClient({ apiUrl: this.config.openfgaApiUrl });
  }

  /** Ensures the store + authorization model exist, caching their ids. */
  async onModuleInit(): Promise<void> {
    await this.ensureInit();
  }

  /**
   * Runs {@link attemptInit} at most once concurrently: the first caller
   * starts it and memoizes the promise; any caller that arrives before it
   * settles — including a second `onModuleInit()` on this same instance, see
   * {@link initPromise} — awaits that same promise rather than racing a
   * second attempt. Deliberately synchronous up to the point `this.initPromise`
   * is assigned, so two calls made back-to-back with no `await` between them
   * (exactly how Nest's `Promise.all(instances.map(i => i.onModuleInit()))`
   * invokes them) cannot both observe it unset.
   */
  private ensureInit(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.attemptInit().finally(() => {
        if (!this.storeId) {
          // Failed: let a future ready() call start a fresh attempt instead
          // of forever awaiting an attempt that's already given up.
          this.initPromise = undefined;
        }
      });
    }
    return this.initPromise;
  }

  /**
   * One attempt at the ensure-store + write-model sequence. Never throws: a
   * failure is logged and recorded on {@link lastInitError}, leaving
   * `storeId` unset so `check()` keeps default-denying. Always go through
   * {@link ensureInit}, never call this directly — see its doc comment for why.
   */
  private async attemptInit(): Promise<void> {
    try {
      const storeId = await this.ensureStore();
      this.client.storeId = storeId;

      const { authorization_model_id: modelId } =
        await this.client.writeAuthorizationModel(AUTHORIZATION_MODEL);
      // Cache the model id on the client so every subsequent check/write pins
      // this exact model version rather than re-resolving the latest.
      this.client.authorizationModelId = modelId;

      // Only now — once both the store id AND the model id are confirmed
      // live on the client — flip `storeId` so `check()`/`ready()` see a
      // fully-usable client, never a half-initialized one.
      this.storeId = storeId;
      this.lastInitError = undefined;

      this.logger.log(
        `OpenFGA ready (store=${this.storeId}, model=${modelId ?? 'unknown'})`,
      );
    } catch (error) {
      // Fail closed but do not crash boot: checks will default-deny until the
      // model is available. Runtime wiring is verified separately.
      this.lastInitError = error;
      this.logger.error(
        `OpenFGA initialization failed; authorization will default-deny: ${this.describe(
          error,
        )}`,
      );
    }
  }

  /**
   * Resolves once the store + authorization model are confirmed ready;
   * rejects loudly if that never happens within `timeoutMs`.
   *
   * `onModuleInit` makes exactly one attempt (via {@link ensureInit}, so a
   * duplicate concurrent call from the second DI token never races it — see
   * {@link initPromise}) and swallows a failure so boot never crashes on an
   * authorizer outage — which means a container that simply was not yet
   * accepting connections on that first attempt (the common case right after
   * `startOpenFga()` in integration tests) leaves `storeId` unset **for the
   * life of the process**, with nothing to retry it. `ready()` is the retry:
   * it re-runs the same init sequence on a short interval until it succeeds
   * or the deadline passes. It never weakens `check()` itself — that stays
   * default-deny on an unset `storeId` regardless of whether anyone ever
   * calls `ready()` — it only gives a caller that can afford to wait (test
   * bootstrap, a startup probe) a way to block until authorization is
   * actually usable instead of discovering the gap via a mysterious 403.
   */
  async ready(timeoutMs = 15_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    if (this.storeId) return;
    while (Date.now() < deadline) {
      await this.ensureInit();
      if (this.storeId) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, remaining)));
    }
    if (this.storeId) return;
    throw new Error(
      `OpenFgaService.ready(): store/model not initialized within ${timeoutMs}ms` +
        (this.lastInitError ? ` (last error: ${this.describe(this.lastInitError)})` : ''),
    );
  }

  /** True once the store + authorization model are confirmed ready, without
   * waiting or retrying — a cheap synchronous check for a caller that only
   * wants to know, not block. */
  isReady(): boolean {
    return this.storeId !== undefined;
  }

  /**
   * ListObjects is part of the OpenFGA API (not yet used by any caller); a
   * check is served from the store without a consistency preference, which the
   * SDK documents as eventual (the server may answer from its check cache).
   */
  capabilities(): AuthorizerCapabilities {
    return { listObjects: true, consistency: 'eventual' };
  }

  /**
   * Returns `true` iff `user` has `relation` on `object`. Default-deny: any
   * error (network, unconfigured store, API failure) yields `false`.
   */
  async check(
    user: string,
    relation: string,
    object: string,
  ): Promise<boolean> {
    if (!this.storeId) {
      this.logger.warn('OpenFGA check attempted before store initialization');
      return false;
    }
    try {
      const { allowed } = await this.client.check({ user, relation, object });
      return allowed === true;
    } catch (error) {
      this.logger.debug(
        `OpenFGA check denied on error (${user} ${relation} ${object}): ${this.describe(
          error,
        )}`,
      );
      return false;
    }
  }

  /**
   * Writes relationship tuples. Best-effort and idempotent: writing a tuple
   * that already exists is treated as success.
   */
  async writeTuples(tuples: RelationTuple[]): Promise<void> {
    if (!this.storeId || tuples.length === 0) {
      return;
    }
    const keys: TupleKey[] = tuples.map(({ user, relation, object }) => ({
      user,
      relation,
      object,
    }));
    try {
      await this.client.writeTuples(keys);
    } catch (error) {
      if (this.isAlreadyExistsError(error)) {
        return;
      }
      this.logger.warn(`OpenFGA writeTuples failed: ${this.describe(error)}`);
    }
  }

  /**
   * Deletes relationship tuples. Best-effort and idempotent: deleting a tuple
   * that does not exist is treated as success.
   */
  async deleteTuples(tuples: RelationTuple[]): Promise<void> {
    if (!this.storeId || tuples.length === 0) {
      return;
    }
    const keys: TupleKeyWithoutCondition[] = tuples.map(
      ({ user, relation, object }) => ({ user, relation, object }),
    );
    try {
      await this.client.deleteTuples(keys);
    } catch (error) {
      if (this.isAlreadyExistsError(error)) {
        return;
      }
      this.logger.warn(`OpenFGA deleteTuples failed: ${this.describe(error)}`);
    }
  }

  // The object-id helpers are pure functions on `./authorizer` (T111); these
  // instance forms remain for the callers and fakes that still reach them.

  /** Formats an organization object id: `organization:<tenantId>`. */
  orgObject(tenantId: string): string {
    return orgObject(tenantId);
  }

  /** Formats an incident object id: `incident:<incidentId>`. */
  incidentObject(incidentId: string): string {
    return incidentObject(incidentId);
  }

  /** Formats a user subject id: `user:<userId>`. */
  userSubject(userId: string): string {
    return userSubject(userId);
  }

  /**
   * Finds the existing `landfall` store or creates it, returning its id. The list
   * is scanned rather than assuming a single page is authoritative for the
   * name match; a fresh store is created only when none is found.
   */
  private async ensureStore(): Promise<string> {
    const { stores } = await this.client.listStores();
    const existing = stores.find((store) => store.name === STORE_NAME);
    if (existing) {
      return existing.id;
    }
    const created = await this.client.createStore({ name: STORE_NAME });
    return created.id;
  }

  /**
   * Heuristic for "the tuple already exists / was already absent" errors, which
   * OpenFGA surfaces as validation errors on write/delete. Kept broad so the
   * best-effort tuple mutations stay idempotent across SDK/server phrasings.
   */
  private isAlreadyExistsError(error: unknown): boolean {
    const message = (
      error instanceof Error ? error.message : String(error)
    ).toLowerCase();
    return (
      message.includes('already exists') ||
      message.includes('duplicate') ||
      message.includes('cannot delete') ||
      message.includes('write_failed_due_to_invalid_input')
    );
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
