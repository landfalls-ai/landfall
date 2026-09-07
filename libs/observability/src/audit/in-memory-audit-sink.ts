// in-memory-audit-sink.ts — the test/local AuditSink (pluggable-core T114).
//
// Keeps one append-only array per chain (per tenant, plus the platform chain)
// and computes EXACTLY the hash chain `PostgresAuditSink` computes, so the rows
// it holds satisfy `verifyAuditEntries` and the shared conformance suite runs
// unchanged against it. Never a production sink: `assertNotProduction` at
// construction (contracts/plugin-contract.md §5).
import { randomUUID } from 'node:crypto';
import { assertNotProduction } from '@landfall/config';
import type { Prisma } from '@landfall/persistence';
import { computeEntryHash } from './audit.hash';
import type { AuditChainEntry } from './audit.verify';
import type { AuditEntryInput, AuditSink, AuditSinkCapabilities } from './audit-sink';

export interface InMemoryAuditSinkOptions {
  /** Defaults to `process.env.NODE_ENV`; injectable so the guard is testable. */
  nodeEnv?: string;
}

/** The platform chain's map key (`tenantId IS NULL` in Postgres). */
const PLATFORM = '';

export class InMemoryAuditSink implements AuditSink {
  readonly name = 'memory';
  private readonly chains = new Map<string, AuditChainEntry[]>();

  constructor(options: InMemoryAuditSinkOptions = {}) {
    assertNotProduction('InMemoryAuditSink', options.nodeEnv ?? process.env.NODE_ENV);
  }

  capabilities(): AuditSinkCapabilities {
    return { hashChained: true, verifiable: true };
  }

  async record(entry: AuditEntryInput): Promise<void> {
    const tenantId = entry.tenantId ?? null;
    const occurredAt = entry.occurredAt ?? new Date();
    const metadata: Prisma.JsonValue | null =
      entry.metadata !== undefined ? (entry.metadata as Prisma.JsonValue) : null;

    const chain = this.chain(tenantId);
    const prevHash = chain.length ? chain[chain.length - 1].entryHash : null;
    const fields = {
      tenantId,
      actorType: entry.actorType,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      outcome: entry.outcome,
      occurredAt,
      metadata,
    };
    chain.push({
      id: randomUUID(),
      ...fields,
      prevHash,
      entryHash: computeEntryHash(fields, prevHash),
    });
  }

  /**
   * The chain in append order, as fresh copies: the rows `verifyAuditEntries`
   * walks. `null` reads the platform chain, mirroring `verifyAuditChain`.
   */
  readChain(tenantId: string | null): AuditChainEntry[] {
    return this.chain(tenantId).map((row) => ({ ...row }));
  }

  /** Every recorded row across every chain, oldest first within a chain. */
  entries(): AuditChainEntry[] {
    return [...this.chains.values()].flatMap((chain) => chain.map((row) => ({ ...row })));
  }

  clear(): void {
    this.chains.clear();
  }

  private chain(tenantId: string | null): AuditChainEntry[] {
    const key = tenantId ?? PLATFORM;
    let chain = this.chains.get(key);
    if (!chain) {
      chain = [];
      this.chains.set(key, chain);
    }
    return chain;
  }
}
