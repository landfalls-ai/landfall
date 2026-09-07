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

  constructor(private readonly config: AppConfigService) {
    this.client = new OpenFgaClient({ apiUrl: this.config.openfgaApiUrl });
  }

  /** Ensures the store + authorization model exist, caching their ids. */
  async onModuleInit(): Promise<void> {
    try {
      this.storeId = await this.ensureStore();
      this.client.storeId = this.storeId;

      const { authorization_model_id: modelId } =
        await this.client.writeAuthorizationModel(AUTHORIZATION_MODEL);
      // Cache the model id on the client so every subsequent check/write pins
      // this exact model version rather than re-resolving the latest.
      this.client.authorizationModelId = modelId;

      this.logger.log(
        `OpenFGA ready (store=${this.storeId}, model=${modelId ?? 'unknown'})`,
      );
    } catch (error) {
      // Fail closed but do not crash boot: checks will default-deny until the
      // model is available. Runtime wiring is verified separately.
      this.logger.error(
        `OpenFGA initialization failed; authorization will default-deny: ${this.describe(
          error,
        )}`,
      );
    }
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
