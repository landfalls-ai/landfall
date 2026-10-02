// no-cron-outside-registry.spec.ts — pluggable-core US2 (T056): the structural
// guard that keeps ScheduledJobsModule the only owner of the scheduler.
//
// Same mechanism as diagnosis-launcher-only.spec.ts: a source scan that fails
// the build when a new `@Cron(` / `@Interval(` decorator or a second
// `ScheduleModule.forRoot()` appears anywhere under apps/core-api/src outside
// this directory. Ten sweeps used to carry their own copy of the ownership
// guard; the registry is now the single place that decides.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ScheduledJobProvider } from '@landfall/observability';
import { DiscoveryService } from '@nestjs/core';
import { DomainClaimService } from '../tenant-idp/domain-claim.service';
import { CliHandoffSweepService } from '../tenant-idp/cli-handoff-sweep.service';
import { ProvisionalSweepService } from '../edge/provisional-sweep.service';
import { SelfMonReconcileService } from '../selfmon/selfmon-reconcile.service';
import { VoiceRetentionService } from '../voice/voice-retention.service';
import { SloEvaluatorService } from '../slo/slo-evaluator.service';
import { McpSweepService } from '../mcp-gateway/mcp-sweep.service';
import { BuzzDeliverySweepService } from '../buzz/buzz-delivery-sweep.service';
import { EscalationSweepService } from '../oncall/escalation-sweep.service';
import { OnCallHandoffSweepService } from '../oncall/oncall-handoff-sweep.service';
import { PracticeTickJob } from '../practice/practice-tick.job';
import { OrgLearningRecoverySweep } from '../org-memory/org-learning-recovery.sweep';

const ROOT = join(__dirname, '..');

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    if (!name.endsWith('.ts') || name.endsWith('.spec.ts') || name.endsWith('.d.ts')) return [];
    return [full];
  });
}

function codeLines(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
    });
}

const JOB_CLASSES = [
  DomainClaimService,
  CliHandoffSweepService,
  ProvisionalSweepService,
  SelfMonReconcileService,
  VoiceRetentionService,
  SloEvaluatorService,
  McpSweepService,
  BuzzDeliverySweepService,
  EscalationSweepService,
  OnCallHandoffSweepService,
  PracticeTickJob,
  OrgLearningRecoverySweep,
];

const EXPECTED_JOB_NAMES = [
  'tenant-idp-domain-reverify',
  'tenant-idp-cli-handoff-sweep',
  'edge-provisional-sweep',
  'selfmon-reconcile',
  'voice-retention-sweep',
  'slo-evaluate',
  'mcp-gateway-sweep',
  'buzz-delivery-sweep',
  'oncall-escalation-sweep',
  'oncall-handoff-sweep',
  'practice-tick',
  'org-learning-recovery-sweep',
];

describe('scheduled jobs are owned by ScheduledJobsModule only', () => {
  it('no @Cron / @Interval decorator and no second ScheduleModule.forRoot() outside src/jobs', () => {
    const offenders: string[] = [];
    for (const file of tsFiles(ROOT)) {
      const rel = relative(ROOT, file);
      if (rel.startsWith('jobs/')) continue;
      const lines = codeLines(file);
      if (lines.some((l) => /@Cron\(|@Interval\(|@Timeout\(/.test(l))) offenders.push(`${rel} -> cron decorator`);
      if (lines.some((l) => /ScheduleModule\.forRoot\(/.test(l))) offenders.push(`${rel} -> ScheduleModule.forRoot()`);
    }
    expect(offenders).toEqual([]);
  });

  it('the sweeps are discoverable ScheduledJob providers with stable names', () => {
    const names = JOB_CLASSES.map((cls) => {
      // @ScheduledJobProvider() is a DiscoveryService.createDecorator() decorator:
      // its metadata lives under the decorator's own KEY on the class.
      const meta = Reflect.getMetadata(ScheduledJobProvider.KEY, cls);
      expect(meta).not.toBeUndefined();
      const proto = cls.prototype as { run?: unknown };
      expect(typeof proto.run).toBe('function');
      // Field initializers only exist on instances; read the declared literal
      // from the source instead of constructing a service with N dependencies.
      const src = readFileSync(join(ROOT, sourceOf(cls)), 'utf8');
      const m = /readonly name = '([a-z0-9-]+)';/.exec(src);
      expect(m).not.toBeNull();
      expect(src).toMatch(/readonly ownedBy = 'sweeps' as const;/);
      return m?.[1];
    });
    expect(names).toEqual(EXPECTED_JOB_NAMES);
    expect(typeof DiscoveryService.createDecorator).toBe('function');
  });
});

function sourceOf(cls: (typeof JOB_CLASSES)[number]): string {
  const map: Record<string, string> = {
    DomainClaimService: 'tenant-idp/domain-claim.service.ts',
    CliHandoffSweepService: 'tenant-idp/cli-handoff-sweep.service.ts',
    ProvisionalSweepService: 'edge/provisional-sweep.service.ts',
    SelfMonReconcileService: 'selfmon/selfmon-reconcile.service.ts',
    VoiceRetentionService: 'voice/voice-retention.service.ts',
    SloEvaluatorService: 'slo/slo-evaluator.service.ts',
    McpSweepService: 'mcp-gateway/mcp-sweep.service.ts',
    BuzzDeliverySweepService: 'buzz/buzz-delivery-sweep.service.ts',
    EscalationSweepService: 'oncall/escalation-sweep.service.ts',
    OnCallHandoffSweepService: 'oncall/oncall-handoff-sweep.service.ts',
    PracticeTickJob: 'practice/practice-tick.job.ts',
    OrgLearningRecoverySweep: 'org-memory/org-learning-recovery.sweep.ts',
  };
  return map[cls.name];
}
