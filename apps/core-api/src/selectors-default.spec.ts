// selectors-default.spec.ts — specs/20260906-202137-pluggable-core T005
// (contracts/plugin-contract.md §8, research R3).
//
// Two promises the pluggable core makes, checked against the REAL schema and
// the REAL AppConfigService rather than a fake:
//
//   1. DEFAULTS — with nothing set, every selector resolves to the pre-feature
//      implementation. "Byte-identical default" is the phase-0 checkpoint; an
//      operator who has never heard of MAIL_TRANSPORT keeps SMTP.
//   2. REJECTS — a selector value outside its enum, or an alias that disagrees
//      with the selector it aliases, fails closed with a message that names the
//      variable. Silent fallback to the default is exactly the failure mode the
//      feature exists to remove.
//
// Later phases append rows to both tables. Resolver-level rejects (companion
// settings that are only required for one value, e.g. VAULT_ADDR when
// INTEGRATION_SECRETS_BACKEND=vault, CXI_ENDPOINT when CONTEXT_DRIVER=grpc)
// belong to the resolver's own spec, not here — see the marked extension point.
import { AppConfigService, validate } from '@landfall/config';
import type { ConfigService } from '@nestjs/config';
import { resolveMailTransport } from './mail/resolve-mail-transport';
import { resolveModelProvider } from './diagnosis/resolve-model-provider';
import { resolveSecretsBackend } from './secrets/resolve-secrets-backend';
import { resolveEventBus } from '@landfall/events';
import { resolveWidgetExecutor } from './dashboards/resolve-widget-executor';
import { resolveMemoryBackend } from './org-memory/resolve-memory-backend';
import { resolveFlagProvider } from './flags/resolve-flag-provider';
import { resolveAuditSink } from '@landfall/observability';

/**
 * The service over a validated env: `validate()` applies the schema (defaults,
 * enums, transforms) exactly as `ConfigModule.forRoot({ validate })` would at
 * boot, then a minimal ConfigService hands the parsed values to the getters.
 */
function configFrom(env: Record<string, string>): AppConfigService {
  const parsed = validate(env) as unknown as Record<string, unknown>;
  const fake = { get: (key: string) => parsed[key] } as unknown as ConfigService<never, true>;
  return new AppConfigService(fake as never);
}

/** The schema needs nothing: every variable has a default (validate({}) passes). */
const EMPTY_ENV: Record<string, string> = {};

interface DefaultRow {
  selector: string;
  read: (config: AppConfigService) => unknown;
  expected: unknown;
}

/** Selector → today's implementation. One row per selector; later phases append. */
const DEFAULTS: DefaultRow[] = [
  { selector: 'MAIL_TRANSPORT', read: (c) => c.mailTransport, expected: 'smtp' },
  { selector: 'MODEL_PROVIDER', read: (c) => c.modelProvider.name, expected: 'ollama' },
  { selector: 'BILLING_PROVIDER', read: (c) => c.billingProvider, expected: 'stripe' },
  { selector: 'INTEGRATION_SECRETS_BACKEND', read: (c) => c.integrationSecrets.backend, expected: 'aws' },
  { selector: 'CONTEXT_DRIVER', read: (c) => c.contextDriver.driver, expected: 'postgres' },
  { selector: 'DIAGNOSIS_EXECUTION', read: (c) => c.diagnosisExecution, expected: 'inline' },
  { selector: 'REALTIME_MODE', read: (c) => c.realtimeMode, expected: 'local' },
  { selector: 'KV_STORE', read: (c) => c.kvStore, expected: 'redis' },
  { selector: 'EVENT_BUS', read: (c) => c.eventBus, expected: 'nats' },
  { selector: 'WIDGET_EXECUTOR', read: (c) => c.widgetExecutor.executor, expected: 'inprocess' },
  { selector: 'ORG_MEMORY_BACKEND', read: (c) => c.orgMemoryBackend.backend, expected: 'postgres' },
  { selector: 'ONCALL_PROVIDER', read: (c) => c.oncallProvider, expected: 'pagerduty' },
  { selector: 'AUTHORIZER', read: (c) => c.authorizer, expected: 'openfga' },
  { selector: 'AUDIT_SINK', read: (c) => c.auditSink.primary, expected: 'postgres' },
  { selector: 'AUDIT_SINK_FANOUT', read: (c) => c.auditSink.fanout, expected: [] },
  { selector: 'FEATURE_FLAGS_PROVIDER', read: (c) => c.featureFlags.provider, expected: 'builtin' },
  { selector: 'WORKFLOW_RUNNER', read: (c) => c.workflowRunner, expected: 'steps' },
];

interface RejectRow {
  name: string;
  env: Record<string, string>;
  /** Where the failure surfaces: schema validation, or a getter on the service. */
  at: 'schema' | ((config: AppConfigService) => unknown);
  /** Every fragment the error message must contain (the variable names, at least). */
  message: RegExp[];
}

/** Invalid selector configurations and where they fail closed. Later phases append. */
const REJECTS: RejectRow[] = [
  {
    name: 'MAIL_TRANSPORT outside its enum fails schema validation naming MAIL_TRANSPORT',
    env: { MAIL_TRANSPORT: 'bogus' },
    at: 'schema',
    message: [/MAIL_TRANSPORT/],
  },
  {
    name: 'MODEL_PROVIDER and LANDFALL_AGENT_PROVIDER disagreeing throws naming both',
    env: { MODEL_PROVIDER: 'bedrock', LANDFALL_AGENT_PROVIDER: 'ollama' },
    at: (c) => c.modelProvider,
    message: [/MODEL_PROVIDER=bedrock/, /LANDFALL_AGENT_PROVIDER=ollama/],
  },
  {
    name: 'LANDFALL_AGENT_PROVIDER outside the provider list throws naming it',
    env: { LANDFALL_AGENT_PROVIDER: 'nope' },
    at: (c) => c.modelProvider,
    message: [/LANDFALL_AGENT_PROVIDER=nope/],
  },
  // ── Resolver-level rejects (companion settings, research R3) ─────────────
  {
    name: 'INTEGRATION_SECRETS_BACKEND=vault without VAULT_ADDR fails closed naming it',
    env: { INTEGRATION_SECRETS_BACKEND: 'vault', VAULT_TOKEN: 'root' },
    at: (c) => resolveSecretsBackend(c),
    message: [/INTEGRATION_SECRETS_BACKEND/, /VAULT_ADDR/],
  },
  {
    name: 'INTEGRATION_SECRETS_BACKEND=vault without VAULT_TOKEN fails closed naming it',
    env: { INTEGRATION_SECRETS_BACKEND: 'vault', VAULT_ADDR: 'http://localhost:8200' },
    at: (c) => resolveSecretsBackend(c),
    message: [/VAULT_TOKEN/],
  },
  {
    name: 'MODEL_PROVIDER=anthropic without ANTHROPIC_API_KEY fails closed naming it',
    env: { MODEL_PROVIDER: 'anthropic' },
    at: (c) => resolveModelProvider(c),
    message: [/ANTHROPIC_API_KEY/],
  },
  {
    name: 'MODEL_PROVIDER=openai-compatible without OPENAI_COMPAT_BASE_URL fails closed naming it',
    env: { MODEL_PROVIDER: 'openai-compatible', OPENAI_COMPAT_MODEL: 'x' },
    at: (c) => resolveModelProvider(c),
    message: [/OPENAI_COMPAT_BASE_URL/],
  },
  {
    name: 'MAIL_TRANSPORT=memory refuses to construct in production',
    env: { MAIL_TRANSPORT: 'memory', NODE_ENV: 'production' },
    at: (c) => resolveMailTransport(c),
    message: [/production/],
  },
  {
    name: 'KV_STORE outside its enum fails schema validation naming KV_STORE',
    env: { KV_STORE: 'bogus' },
    at: 'schema',
    message: [/KV_STORE/],
  },
  {
    name: 'EVENT_BUS=memory refuses to construct in production',
    env: { EVENT_BUS: 'memory', NODE_ENV: 'production' },
    at: (c) => resolveEventBus(c, null),
    message: [/production/],
  },
  {
    name: 'WIDGET_EXECUTOR=sandbox-worker without SANDBOX_WORKER_URL fails closed naming it',
    env: { WIDGET_EXECUTOR: 'sandbox-worker', SANDBOX_WORKER_TOKEN: 't' },
    at: (c) => resolveWidgetExecutor(c, {} as never),
    message: [/WIDGET_EXECUTOR/, /SANDBOX_WORKER_URL/],
  },
  {
    name: 'WIDGET_EXECUTOR=sandbox-worker without SANDBOX_WORKER_TOKEN fails closed naming it',
    env: { WIDGET_EXECUTOR: 'sandbox-worker', SANDBOX_WORKER_URL: 'http://localhost:3020' },
    at: (c) => resolveWidgetExecutor(c, {} as never),
    message: [/SANDBOX_WORKER_TOKEN/],
  },
  {
    name: 'ORG_MEMORY_BACKEND=zep without ZEP_API_KEY fails closed naming both',
    env: { ORG_MEMORY_BACKEND: 'zep' },
    at: (c) => resolveMemoryBackend(c, {} as never),
    message: [/ORG_MEMORY_BACKEND/, /ZEP_API_KEY/],
  },
  {
    name: 'ORG_MEMORY_BACKEND=memory refuses to construct in production',
    env: { ORG_MEMORY_BACKEND: 'memory', NODE_ENV: 'production' },
    at: (c) => resolveMemoryBackend(c, { nodeEnv: 'production' } as never),
    message: [/production/],
  },
  {
    name: 'FEATURE_FLAGS_PROVIDER=flagd without FLAGD_HOST fails closed naming both',
    env: { FEATURE_FLAGS_PROVIDER: 'flagd' },
    at: (c) => resolveFlagProvider(c),
    message: [/FEATURE_FLAGS_PROVIDER/, /FLAGD_HOST/],
  },
  {
    name: 'AUDIT_SINK_FANOUT naming an unknown sink fails closed naming AUDIT_SINK_FANOUT',
    env: { AUDIT_SINK_FANOUT: 'bogus' },
    at: (c) => resolveAuditSink(c, {} as never),
    message: [/AUDIT_SINK_FANOUT/],
  },
  {
    name: 'AUTHORIZER outside its enum fails schema validation naming AUTHORIZER',
    env: { AUTHORIZER: 'bogus' },
    at: 'schema',
    message: [/AUTHORIZER/],
  },
];

describe('selectors resolve to the pre-feature implementation with an empty environment', () => {
  const config = configFrom(EMPTY_ENV);
  it.each(DEFAULTS)('$selector defaults to $expected', ({ read, expected }) => {
    expect(read(config)).toEqual(expected);
  });

  it('the legacy LANDFALL_AGENT_PROVIDER alias still selects the model provider on its own', () => {
    expect(configFrom({ LANDFALL_AGENT_PROVIDER: 'bedrock' }).modelProvider.name).toBe('bedrock');
    // ...and agreeing with MODEL_PROVIDER is not a conflict.
    expect(configFrom({ MODEL_PROVIDER: 'bedrock', LANDFALL_AGENT_PROVIDER: 'bedrock' }).modelProvider.name).toBe(
      'bedrock',
    );
  });
});

describe('invalid selector configurations fail closed, naming the variable', () => {
  it.each(REJECTS)('$name', ({ env, at, message }) => {
    const attempt = at === 'schema' ? () => validate(env) : () => at(configFrom(env));
    let caught: unknown;
    try {
      attempt();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    for (const fragment of message) expect((caught as Error).message).toMatch(fragment);
  });
});
