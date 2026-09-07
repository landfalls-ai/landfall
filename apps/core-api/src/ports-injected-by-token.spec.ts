// ports-injected-by-token.spec.ts — specs/20260906-202137-pluggable-core T004
// (contracts/plugin-contract.md §8, research R2).
//
// The guard that keeps every pluggable port CONSUMED BY ITS TOKEN, never by its
// concrete class. A port is only swappable if no caller outside its owning
// module names the implementation: the moment a service writes
// `new SmtpMailTransport(` or `constructor(private readonly x: PostgresContextDriver)`,
// the env selector stops meaning anything for that caller and the port silently
// degrades back to grade D. Same mechanism as diagnosis-launcher-only.spec.ts
// and no-bare-slug-org-reads.spec.ts: a source scan that fails naming the file.
//
// The first row is the precedent the whole feature copies (feature 117's
// ContextDriver). Each later phase APPENDS rows for the ports it ships; do not
// widen an existing allow list to make a new consumer pass — inject the token.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = __dirname;

interface PortRow {
  /** The DI token (or abstract-class-as-token) consumers must inject. */
  port: string;
  /** Concrete implementations nobody outside `allow` may name. */
  concrete: string[];
  /**
   * Files (relative to apps/core-api/src) that legitimately name a concrete
   * class: the owning module, the resolver, the implementations themselves,
   * and any entrypoint that deliberately boots ONE implementation.
   */
  allow: string[];
}

/** One row per port. Later phases append here (research R2). */
const PORTS: PortRow[] = [
  {
    port: 'CONTEXT_DRIVER',
    concrete: ['PostgresContextDriver', 'GrpcContextDriver'],
    // Exactly the files that name a concrete class today. edge.module.ts only
    // REGISTERS both (providers/inject), which the scanner deliberately ignores.
    allow: [
      'edge/resolve-context-driver.ts', // the resolver takes the Postgres instance
      'edge/grpc-context-driver.ts', // its own static connect() constructs it
      // The CXI gRPC server is by design a thin shell over the Postgres driver.
      'edge/cxi-grpc-server.controller.ts',
    ],
  },
  // ── Phase 0 (pluggable-core US1) ─────────────────────────────────────────
  {
    port: 'MailTransport',
    concrete: ['SmtpMailTransport', 'InMemoryMailTransport'],
    allow: ['mail/resolve-mail-transport.ts'],
  },
  {
    port: 'BillingProvider',
    concrete: ['StripeService', 'InMemoryBillingProvider'],
    allow: ['billing/resolve-billing-provider.ts'],
  },
  {
    port: 'SecretsBackend',
    concrete: ['AwsSecretsManagerBackend', 'InMemorySecretsBackend', 'VaultSecretsBackend'],
    allow: ['secrets/resolve-secrets-backend.ts'],
  },
  // ── Phase 1 (pluggable-core US2) ─────────────────────────────────────────
  // ── Phase 1 (pluggable-core US2) ─────────────────────────────────────────
  {
    port: 'KV_STORE / DISTRIBUTED_LOCK / PUB_SUB',
    concrete: [
      'RedisKeyValueStore',
      'RedisDistributedLock',
      'RedisPubSub',
      'InMemoryKeyValueStore',
      'InMemoryDistributedLock',
      'InMemoryPubSub',
    ],
    allow: [
      'kv/resolve-kv.ts',
      // The short-link store needs a fail-closed KeyValueStore over the shared
      // client (a Redis outage must stay a 503, never "missing"), which the
      // module's single fail-open binding cannot express (research R9).
      'edge/edge-shortlink.store.ts',
    ],
  },
  {
    port: 'EVENT_BUS',
    concrete: ['NatsEventBus', 'InMemoryEventBus'],
    allow: [],
  },
  // ── Phase 2 (pluggable-core US3/US4) ─────────────────────────────────────
  {
    port: 'MEMORY_STORE / MEMORY_RETRIEVER',
    concrete: [
      'PostgresMemoryStore',
      'PostgresMemoryRetriever',
      'ZepMemoryStore',
      'ZepMemoryRetriever',
      'InMemoryMemoryStore',
      'InMemoryMemoryRetriever',
    ],
    allow: [
      'org-memory/resolve-memory-backend.ts',
      // The owning module hands the resolver its Postgres pair and a Zep
      // constructor thunk (so the SDK loads only when `zep` is selected).
      'org-memory/org-memory.module.ts',
      // The deprecated facade kept for two integration suites that still resolve
      // it by class; it is built from the two Postgres implementations.
      'org-memory/org-memory.repository.ts',
      // Within one backend the store and retriever know each other: Postgres'
      // store fire-and-forgets indexEntry on its retriever; Zep's retriever
      // reads the store's episode fold, and Zep's store composes the Postgres
      // store for citations (research R15).
      'org-memory/postgres-memory-store.ts',
      'org-memory/zep/zep-memory-store.ts',
      'org-memory/zep/zep-memory-retriever.ts',
    ],
  },
  {
    port: 'ONCALL_PROVIDER',
    concrete: ['PagerDutyOnCallProvider', 'InMemoryOnCallProvider'],
    allow: [
      'oncall/resolve-oncall-provider.ts',
      // Per-tenant resolution: the tenant's configured on-call connection wins
      // over the process default, and only IntegrationsService can see the
      // tenant's connections (research R18).
      'integrations/integrations.service.ts',
    ],
  },
  // ── Phase 3 (pluggable-core US5) ─────────────────────────────────────────
  {
    port: 'AUTHORIZER',
    concrete: ['OpenFgaService', 'InMemoryAuthorizer'],
    allow: [],
  },
  {
    port: 'AUDIT_SINK',
    concrete: ['PostgresAuditSink', 'InMemoryAuditSink', 'FanOutAuditSink'],
    allow: [
      // The personnel gate runs before the DI graph exists and builds its own
      // AuditService over the Postgres sink (the one direct construction).
      'onboarding/keycloak-personnel.gate.ts',
    ],
  },
  {
    port: 'REMEDIATION_ADAPTER',
    concrete: ['NullRemediationAdapter', 'InMemoryRemediationAdapter'],
    allow: ['remediation/resolve-remediation-adapter.ts'],
  },
  {
    port: 'WORKFLOW_RUNNER',
    concrete: ['InMemoryWorkflowRunner'],
    allow: ['workflows/resolve-workflow-runner.ts'],
  },
  {
    port: 'WIDGET_EXECUTOR',
    concrete: ['InProcessWidgetExecutor', 'SandboxWorkerWidgetExecutor', 'InMemoryWidgetExecutor'],
    allow: [
      'dashboards/resolve-widget-executor.ts',
      // The in-process adapter constructs the engine's executor over core-api's own registry.
      'dashboards/in-process-widget-executor.ts',
    ],
  },
];

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    if (!name.endsWith('.ts') || name.endsWith('.spec.ts') || name.endsWith('.d.ts')) return [];
    return [full];
  });
}

/** Strip comments — prose about a concrete class is fine, a reference is not. */
function codeOnly(src: string): string[] {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''));
}

/**
 * `new <Concrete>(` anywhere, or `: <Concrete>` — a constructor parameter or a
 * class property typed by the implementation. Bare `Concrete.staticMethod(`,
 * `providers: [Concrete]` and `inject: [..., Concrete]` are NOT matched: those
 * are registration, which is the owning module's job and is allow-listed.
 */
function references(lines: string[], concrete: string): boolean {
  const construct = new RegExp(`\\bnew\\s+${concrete}\\s*[(<]`);
  const typed = new RegExp(`:\\s*${concrete}\\b`);
  return lines.some((line) => construct.test(line) || typed.test(line));
}

describe('pluggable ports are consumed by token, never by concrete class', () => {
  it("no file outside a port's allow list names one of its concrete classes", () => {
    const offenders: string[] = [];
    const files = tsFiles(ROOT);
    for (const row of PORTS) {
      const allow = new Set(row.allow);
      for (const file of files) {
        const rel = relative(ROOT, file);
        if (allow.has(rel)) continue;
        const lines = codeOnly(readFileSync(file, 'utf8'));
        for (const concrete of row.concrete) {
          if (references(lines, concrete)) offenders.push(`${rel} -> ${concrete} (port ${row.port})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every allow-listed file still exists (a stale allow list is a lie about the seam)', () => {
    const missing = PORTS.flatMap((row) =>
      row.allow.filter((rel) => !existsSync(join(ROOT, rel))).map((rel) => `${row.port}: ${rel}`),
    );
    expect(missing).toEqual([]);
  });

  it('the scanner itself still detects the forbidden shapes (negative control)', () => {
    expect(references(['const d = new PostgresContextDriver(a, b);'], 'PostgresContextDriver')).toBe(true);
    expect(
      references(['constructor(private readonly driver: PostgresContextDriver) {}'], 'PostgresContextDriver'),
    ).toBe(true);
    expect(references(['private driver: GrpcContextDriver;'], 'GrpcContextDriver')).toBe(true);
    // Registration and static factories are not consumption.
    expect(references(['providers: [PostgresContextDriver],'], 'PostgresContextDriver')).toBe(false);
    expect(references(['return GrpcContextDriver.connect(endpoint);'], 'GrpcContextDriver')).toBe(false);
    // Token injection is the correct shape.
    expect(
      references(['@Inject(CONTEXT_DRIVER) private readonly driver: ContextDriver'], 'PostgresContextDriver'),
    ).toBe(false);
    // A longer identifier sharing the prefix is a different class.
    expect(references(['x: PostgresContextDriverOptions'], 'PostgresContextDriver')).toBe(false);
    // Comments are stripped before scanning.
    expect(
      references(codeOnly('// new PostgresContextDriver(\n/* : PostgresContextDriver */'), 'PostgresContextDriver'),
    ).toBe(false);
  });
});
