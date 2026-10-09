// plain-http-private.ts — the per-connection "plain http to a private address"
// opt-in shared by the self-hosted telemetry providers (Prometheus, Loki,
// Grafana, remote source).
//
// A self-hosted Prometheus/Loki/Grafana on the same private network as Landfall
// commonly speaks plain http (the platform's own self-monitoring stack does).
// The URL guard (`@landfall/net-policy`) refuses http in production, which is
// right for anything that could leave the network. This one non-secret,
// admin-set setting lets a single connection use http, and the guard then
// requires EVERY resolved address to be an RFC 1918 private or IPv6
// unique-local address (never loopback, link-local/metadata, CGNAT or public),
// at save time and on every real read, redirect hops included.
//
// The connection's setting alone is not enough: the DEPLOYMENT must also list
// the organization and the address ranges (`PrivateHttpDeploymentPolicy`
// below), because on a multi-tenant cloud a private address is the platform's
// own network. Neither is set by default, so the opt-in is refused everywhere.
//
// It is an ordinary non-secret config field, so it travels the existing
// integration write routes: every one of them is admin-only
// (`IntegrationsController`'s class-level `@RequirePermission('admin')`) and
// recorded by the global `AuditInterceptor` like any other integration change.
import type { ConfigField, IntegrationConfigValues } from './types';

/** The non-secret config key the opt-in is stored under. */
export const ALLOW_PLAIN_HTTP_PRIVATE_KEY = 'allowPlainHttpPrivate';

/** The wizard field, appended to each self-hosted provider's schema. Default off. */
export const ALLOW_PLAIN_HTTP_PRIVATE_FIELD: ConfigField = {
  key: ALLOW_PLAIN_HTTP_PRIVATE_KEY,
  label: 'Allow plain http to a private address (this network only)',
  type: 'boolean',
  required: false,
  help:
    'Off by default. When on, this connection may use an http:// URL, but only if it resolves to a private ' +
    'network address (10.x, 172.16-31.x, 192.168.x or an IPv6 unique-local address). Loopback, cloud ' +
    'metadata, shared (100.64.x) and public addresses still need https. Only an org admin can change this.',
};

/**
 * The deployment's gate on the opt-in (`INTEGRATIONS_PRIVATE_HTTP_ORG_IDS` /
 * `INTEGRATIONS_PRIVATE_HTTP_CIDRS`, read by core-api's `AppConfigService`).
 * Landfall is multi-tenant: from its own cloud an RFC 1918 address is the
 * PLATFORM's network, not the customer's, so a connection's opt-in counts only
 * for a listed organization, and only to addresses inside the listed ranges.
 * Both empty (the default) => the opt-in is refused everywhere.
 */
export interface PrivateHttpDeploymentPolicy {
  /** Tenant (organization) ids allowed to use the opt-in. */
  orgIds: readonly string[];
  /** CIDRs plain http may reach; enforced per address, per hop, by `@landfall/net-policy`. */
  cidrs: readonly string[];
}

/** The refusal shown when a connection asks for the opt-in on a deployment or
 * organization that does not allow it. */
export const PLAIN_HTTP_PRIVATE_NOT_ENABLED =
  'plain http to a private address is not enabled for this organization on this deployment';

/** Whether the deployment lets `tenantId` use the opt-in at all. Needs the
 * tenant listed AND at least one CIDR; anything missing => false. */
export function privateHttpEnabledFor(
  policy: PrivateHttpDeploymentPolicy | undefined,
  tenantId: string | undefined,
): boolean {
  if (!policy || !tenantId) return false;
  return policy.cidrs.length > 0 && policy.orgIds.includes(tenantId);
}

/**
 * Whether a connection's config turns the opt-in on. Accepts the JSON boolean
 * an API caller sends and the `'true'` string the wizard form sends; anything
 * else, absence included, is off. Fails closed.
 */
export function allowsPlainHttpToPrivate(config: IntegrationConfigValues | undefined | null): boolean {
  const v = config?.[ALLOW_PLAIN_HTTP_PRIVATE_KEY];
  return v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true');
}
