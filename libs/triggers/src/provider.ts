// provider.ts — the `TriggerProvider` port (pluggable-core US4, research.md
// R17, contracts/phase-2-ports.md).
//
// PURE. This file declares the shape every webhook provider implements and the
// trigger shape the pipeline produces; it imports nothing from NestJS, Prisma or
// core-api. The implementations live in `apps/core-api/src/triggers/providers/`
// because the code they split (the per-provider `normalizeX`/`isX` functions and
// the per-source arms of `resolveSeverity`) is core-api's, and the registry that
// holds them is `apps/core-api/src/triggers/registry.ts`.
//
// WHAT A PROVIDER IS. One monitoring/paging/source-control system that can open
// an incident from its own signal. It states how a delivery from it is
// authenticated (`auth`), how large a body it may send (`maxBodyBytes`), how to
// recognize its payload when no provider is named in the URL (`detects`), how
// to map that payload onto the pipeline's ONE trigger shape (`normalize`), and
// how that trigger resolves to an entity and a proposed severity. Adding a
// provider is adding one object to the registry; nothing else in the ingest
// path learns its name.

import type {
  EntityRef as ContractsEntityRef,
  ExternalTriggerRef,
  IncidentLink,
  TriggerSource,
} from '@landfall/contracts';

/** The most links one trigger carries onto `incident.triggered` (`IncidentTriggeredLinksSchema`). */
export const TRIGGER_LINKS_MAX = 10;

/** The longest link label kept (`IncidentLinkSchema.label`). */
export const TRIGGER_LINK_LABEL_MAX = 120;

/**
 * specs/20260921-101054-war-room-chat-context (FR-026, research.md R10): the
 * one filter every provider's link extraction passes through before the links
 * ride on {@link NormalizedTrigger.links}. Keeps `http(s)` URLs only (an alert
 * annotation is attacker-shaped text once someone holds a valid secret, and a
 * `javascript:`/`file:` "runbook" must never reach the room or the reader),
 * drops duplicates by URL, trims labels to the schema bound, and caps the list
 * at {@link TRIGGER_LINKS_MAX}. Total: a malformed candidate is skipped, never
 * thrown on — the same "map, never interpret" posture as the normalizers.
 */
export function normalizeTriggerLinks(
  candidates: ReadonlyArray<{ kind: IncidentLink['kind']; url: unknown; label?: unknown }>,
): IncidentLink[] {
  const out: IncidentLink[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (out.length >= TRIGGER_LINKS_MAX) break;
    if (typeof c.url !== 'string') continue;
    const raw = c.url.trim();
    if (!raw) continue;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    const label = typeof c.label === 'string' ? c.label.trim().slice(0, TRIGGER_LINK_LABEL_MAX) : '';
    out.push({ kind: c.kind, url: raw, ...(label ? { label } : {}) });
  }
  return out;
}

/**
 * The three authentication shapes the public trigger surface has ever needed —
 * exactly the ones the pre-existing guards implemented, no more:
 *
 * - `hmac-sha256`: the caller signs the exact request bytes with a shared
 *   secret (PagerDuty Webhooks v3, GitHub App webhooks). The tenant is either
 *   named in the URL (`/triggers/pagerduty/:slug`, secret per tenant) or
 *   discovered inside the verified body (GitHub's `installation.id`, one
 *   platform-wide secret).
 * - `shared-header`: the caller presents a static per-organization secret in a
 *   header; its SHA-256 selects the tenant (Opsgenie, Alertmanager, Buzz — the
 *   senders that cannot compute an HMAC). The "pattern A" the Buzz guard named.
 * - `ingest-token`: `Authorization: Bearer <per-tenant ingest token>` on the
 *   shared `POST /triggers` surface (Datadog, CloudWatch, Coralogix, Sentry).
 */
export type TriggerAuthMode = 'hmac-sha256' | 'shared-header' | 'ingest-token';

/** For `hmac-sha256`: which signature encoding the provider uses. */
export type TriggerHmacScheme =
  /** `x-pagerduty-signature: v1=<hex>[,v1=<hex>…]`, several candidate secrets. */
  | 'pagerduty-v1'
  /** `x-hub-signature-256: sha256=<hex>`, one platform secret. */
  | 'github-sha256'
  /**
   * `x-xdr-hmac-sha256: <hex>` (no scheme prefix), a per-tenant secret —
   * 641-cortex-xdr-integration (M4/M5 senior-review correction). Structurally
   * closest to PagerDuty's shape (several candidate secrets, tenant from the
   * URL slug), but a distinct scheme because the header carries a bare hex
   * digest rather than PagerDuty's `v1=<hex>` list.
   */
  | 'cortex-xdr-sha256';

/** For `hmac-sha256`: where the tenant comes from. */
export type TriggerHmacTenantSource =
  /** The `:slug` route param selects which tenant's secret is checked. */
  | 'url-slug'
  /** The verified body's `installation.id` resolves the tenant afterwards. */
  | 'github-installation';

/**
 * How a delivery from this provider is authenticated.
 *
 * `secretRef` NAMES the secret store the guard resolves through; it never holds
 * a secret. The reference vocabulary is the set of stores the existing guards
 * already used:
 *   `organization.<column>`   — a per-organization SHA-256 hash column read
 *                               through its SECURITY DEFINER resolver
 *                               (`opsgenieWebhookSecretHash`, …,
 *                               `triggerIngestTokenHash`);
 *   `integration:<id>.<key>`  — a per-tenant integration secret (PagerDuty's
 *                               `webhookSecret`, resolved with a 60 s cache);
 *   `platform:<path>`         — one platform-wide secret from app config
 *                               (the GitHub App's `webhookSecret`).
 */
export interface TriggerAuth {
  mode: TriggerAuthMode;
  secretRef: string;
  /** `shared-header`: the header carrying the secret. */
  header?: string;
  /** `hmac-sha256`: the header carrying the signature. */
  signatureHeader?: string;
  /** `hmac-sha256`: signature encoding. */
  scheme?: TriggerHmacScheme;
  /** `hmac-sha256`: where the tenant is resolved from. */
  tenantFrom?: TriggerHmacTenantSource;
}

/**
 * The ONE shape every provider's delivery is mapped onto before entity and
 * severity resolution (feature 002's `NormalizedTrigger`, moved here verbatim
 * from `apps/core-api/src/triggers/triggers.types.ts`, which re-exports it).
 * Not persisted: a trigger is normalized, resolved, then seeded onto the
 * incident timeline.
 */
export interface NormalizedTrigger {
  source: TriggerSource;
  title: string;
  /** RFC3339 instant the underlying condition occurred. */
  occurredAt: string;
  /** Raw identifiers from the payload (distribution id, ARNs, tags/dimensions). */
  entityHints: string[];
  /** Thresholds/priority signals that drive the proposed severity. */
  severityHints: {
    priority?: string;
    state?: string;
    metric?: string;
    threshold?: number;
  };
  /** A short human summary of the trigger (for the timeline payload). */
  rawSummary: string;
  /** The original payload, retained for provenance. */
  rawPayload: Record<string, unknown>;
  /**
   * 20260904-090804 (alert dedup and recovery): the alert's identity (`id`,
   * the ATTACH key) and this delivery's identity (`deliveryId`), when the
   * source can state them. Absent for a source that cannot, which keeps its
   * behavior unchanged.
   */
  externalRef?: ExternalTriggerRef;
  /**
   * Whether `externalRef.deliveryId` came from the provider (an event id, a
   * state-change time) or was derived here from the payload's content. Only a
   * provider id is a replay key: a re-notification with an unchanged message
   * hashes identically and must still be recorded as a repeat.
   */
  deliveryIdSource?: 'provider' | 'derived';
  /** What the delivery says happened. Absent means `trigger`. */
  kind?: 'trigger' | 'recovery' | 'no-data';
  /**
   * specs/20260921-101054-war-room-chat-context (FR-026): runbook / dashboard /
   * alert links the provider found on the delivery, already passed through
   * {@link normalizeTriggerLinks} (http(s) only, ≤ 10). Carried verbatim onto
   * the `incident.triggered` payload's `links`. Absent for a source that
   * states none, which keeps its behavior unchanged.
   */
  links?: IncidentLink[];
}

/**
 * A resolved entity reference with its best-effort upstream/downstream chain.
 * 20260921-112107 (research R1): the ONE platform shape, `@landfall/contracts`'
 * `EntityRef` (`kind`, `id`, optional `label`, one-level `relations`), rather
 * than a third structurally-similar declaration.
 */
export type EntityRef = ContractsEntityRef;

/** A proposed severity (`sev1`..`sev4`) and the payload facts that drove it. */
export interface Severity {
  severity: string;
  /** Which payload fields/thresholds drove the severity (provenance). */
  basis: string;
}

/**
 * Per-delivery facts a provider may need that are not in the body — supplied
 * by the route, never guessed. Every field is optional: a provider that needs
 * one and does not get it must degrade honestly (a placeholder, a throw), not
 * invent it.
 */
export interface TriggerNormalizeContext {
  /** Request headers, lower-cased names (GitHub's event type rides in one). */
  headers?: Record<string, string | string[] | undefined>;
  /** A caller-resolved event type (GitHub's curated trigger types). */
  eventType?: string;
  /** A caller-resolved service name for the entity (GitHub's `repoMappings`). */
  entityService?: string;
}

/** What a provider can and cannot do — declared, so nothing has to probe. */
export interface TriggerProviderCapabilities {
  /** `detects()` is meaningful: the payload can be recognized without a URL. */
  detection: boolean;
  /** `normalize()` states an `externalRef` (open / attach / repeat dedup). */
  identity: boolean;
  /** The provider can report an alert recovered (`kind: 'recovery'`). */
  recovery: boolean;
  /** Deliveries may arrive form-encoded as well as JSON. */
  formBody: boolean;
  /** The route carries a `:slug` the tenant must match (or is selected by). */
  urlSlug: boolean;
}

/** One webhook provider. See the file header. */
export interface TriggerProvider {
  readonly id: TriggerSource;
  readonly auth: TriggerAuth;
  /** Hard cap on the request body, in bytes (the route-scoped parser's limit). */
  readonly maxBodyBytes: number;
  /** Is this body, structurally, one of this provider's deliveries? Total. */
  detects(body: unknown): boolean;
  /** Map a delivery onto the pipeline's trigger shape. May throw for a body it
   * cannot honestly map (the shared surface answers 422). */
  normalize(body: unknown, receivedAt: Date, context?: TriggerNormalizeContext): NormalizedTrigger;
  /** The entity the incident is about. Deterministic, no I/O. */
  resolveEntity(trigger: NormalizedTrigger): EntityRef;
  /** The proposed severity and its provenance. Deterministic, no I/O. */
  severity(trigger: NormalizedTrigger): Severity;
  capabilities(): TriggerProviderCapabilities;
}
