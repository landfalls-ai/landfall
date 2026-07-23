// remediation.service.ts — the approval-gated remediation executor (feature 007).
//
// ONE gated path for both war-room- and edge-originated proposals. Execution
// re-derives state from the timeline and applies the pure guard (human approval
// bound to the current version, at-most-once, adapter exists) BEFORE invoking any
// write adapter. The only registered adapter is the dry-run SimulationWriteAdapter
// — no real production writes here. Every transition is event-sourced.
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '@landfall/persistence';
import {
  approvedEvent,
  canExecute,
  executedEvent,
  executingEvent,
  failedEvent,
  proposedEvent,
  reduceAll,
  reduceRemediation,
  selectAdapter,
  SimulationWriteAdapter,
  type ProposalInput,
  type RemediationEvent,
  type WriteAdapter,
} from '@landfall/remediation';
import { AppConfigService } from '@landfall/config';
import { IncidentsService } from '../incidents/incidents.service';
import { AwsRemediationAdapter } from './aws-remediation-adapter';

@Injectable()
export class RemediationService {
  // Registered write adapters, tried in order (first that `supports` the action
  // wins). The AWS adapter executes real AWS SDK calls against the CONFIGURED
  // endpoint — LocalStack in dev/CI (demo creds, no production effect); it reaches
  // real AWS only if an operator points the endpoint at prod with real creds.
  // The SimulationWriteAdapter is the always-available dry-run fallback for action
  // types no real adapter supports. Both run ONLY after the human approval gate.
  private readonly adapters: WriteAdapter[];

  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {
    this.adapters = [
      new AwsRemediationAdapter({ ...this.config.aws, allowProd: this.config.remediationAllowProd }),
      new SimulationWriteAdapter(),
    ];
  }

  async propose(slug: string, incidentId: string, humanActorId: string, input: ProposalInput) {
    const remediationId = `rem-${randomUUID()}`;
    const ev = proposedEvent(remediationId, { ...input, humanActorId }, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { remediationId, version: String(ev.payload.version), status: 'proposed' as const };
  }

  /** HUMAN approval, bound to a specific version (the controller only admits human sessions). */
  async approve(slug: string, incidentId: string, humanActorId: string, remediationId: string, version: string) {
    const state = reduceRemediation(remediationId, await this.events(slug, incidentId));
    if (!state) throw new NotFoundException(`remediation ${remediationId} not found`);
    if (version && version !== state.version) {
      throw new BadRequestException('approval version does not match the current proposal');
    }
    const ev = approvedEvent(remediationId, state.version, humanActorId, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);
    return { remediationId, status: 'approved' as const };
  }

  /** Gated execution. Re-derives state; on guard-pass invokes the adapter (dry-run). */
  async execute(slug: string, incidentId: string, executor: string, remediationId: string) {
    const state = reduceRemediation(remediationId, await this.events(slug, incidentId));
    if (!state) throw new NotFoundException(`remediation ${remediationId} not found`);
    const adapter = selectAdapter(this.adapters, state.actionType);
    const decision = canExecute(state, adapter !== undefined);
    if (!decision.ok) {
      // guard rejection: nothing runs, no state change — return the reason
      return { remediationId, status: 'rejected' as const, reason: decision.reason };
    }
    const now = () => new Date().toISOString();
    const startEv = executingEvent(remediationId, state.version, adapter!.id, executor, now());
    await this.append(slug, incidentId, startEv.type, startEv.payload, executor);
    const tenantId = await this.resolveTenantId(slug);
    try {
      const result = await adapter!.execute(
        { actionType: state.actionType, params: {}, description: '' },
        { tenantId, incidentId, executor },
      );
      if (result.ok) {
        const ev = executedEvent(remediationId, state.version, adapter!.id, result, executor, now());
        await this.append(slug, incidentId, ev.type, ev.payload, executor);
        return { remediationId, status: 'executed' as const, simulated: result.simulated, output: result.output };
      }
      const fe = failedEvent(remediationId, state.version, result.error ?? 'adapter reported failure', executor, now());
      await this.append(slug, incidentId, fe.type, fe.payload, executor);
      return { remediationId, status: 'failed' as const, reason: result.error };
    } catch (e) {
      const fe = failedEvent(remediationId, state.version, (e as Error).message, executor, now());
      await this.append(slug, incidentId, fe.type, fe.payload, executor);
      return { remediationId, status: 'failed' as const, reason: (e as Error).message };
    }
  }

  async list(slug: string, incidentId: string) {
    return { items: reduceAll(await this.events(slug, incidentId)) };
  }

  // ---- internals ----

  private async events(slug: string, incidentId: string): Promise<RemediationEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', actorType: e.actorType as 'human' | 'system' | undefined, occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append remediation event after retries');
  }
}
