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
 * Whether a connection's config turns the opt-in on. Accepts the JSON boolean
 * an API caller sends and the `'true'` string the wizard form sends; anything
 * else, absence included, is off. Fails closed.
 */
export function allowsPlainHttpToPrivate(config: IntegrationConfigValues | undefined | null): boolean {
  const v = config?.[ALLOW_PLAIN_HTTP_PRIVATE_KEY];
  return v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true');
}
