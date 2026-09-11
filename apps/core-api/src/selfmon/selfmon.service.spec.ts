// selfmon.service.spec.ts — M3 regression (senior design review, specs/20260910-222116-
// maintenance-suppression-windows, epic #201).
//
// THE GAP THIS PINS: `SelfMonService.createIncident` opens an incident by calling
// `IncidentsService.create()` DIRECTLY — it never goes through `TriggersService.ingest()`, so an
// admin's maintenance window gave it ZERO suppression coverage before this fix. This test proves
// a scope-matching active window suppresses a self-monitoring alert exactly like any other
// automated source, and that the fix touches ONLY the brand-new-incident path (`createIncident`),
// never an append to an already-open incident.
import { SelfMonService } from './selfmon.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { AuditService } from '@landfall/observability';
import type { MaintenanceWindowsService } from '../maintenance-windows/maintenance-windows.service';
import type { AllowedAlarm, NormalizedRaise, SnsEnvelope } from '@landfall/self-monitoring';

const ORG = { id: '00000000-0000-7000-8000-000000000001', slug: 'acme' };

const NORMALIZED: NormalizedRaise = {
  kind: 'raise',
  shape: 'cloudwatch-alarm',
  alarmKey: 'alarm:CoreApiErrorRate:prod',
  alarmName: 'CoreApiErrorRate',
  environment: 'prod',
  reason: 'Threshold crossed: 5 datapoints over 1.0',
  firedAt: '2026-09-11T00:00:00.000Z',
};

const ENTRY: AllowedAlarm = {
  match: 'CoreApiErrorRate',
  environment: 'prod',
  severity: 'sev2',
  noiseNote: 'fires rarely, high signal',
};

const ENVELOPE = {
  Type: 'Notification',
  MessageId: '11111111-1111-1111-1111-111111111111',
  TopicArn: 'arn:aws:sns:us-east-1:123456789012:landfall-selfmon',
  Subject: 'ALARM',
  Message: '{}',
  Timestamp: '2026-09-11T00:00:00.000Z',
} as unknown as Extract<SnsEnvelope, { Type: 'Notification' }>;

function makeService(isSuppressedResult: string[]) {
  const incidents = {
    create: jest.fn(async () => ({ id: 'inc-new' })),
    appendSystemEvent: jest.fn(async () => undefined),
  } as unknown as IncidentsService;
  const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService;
  const maintenanceWindows = {
    isSuppressed: jest.fn(async () => isSuppressedResult),
    recordSuppressed: jest.fn(async () => undefined),
  } as unknown as MaintenanceWindowsService;
  const config = { selfMonitoring: {} } as never;
  const service = new SelfMonService({} as never, incidents, audit, config, maintenanceWindows);
  return { service, incidents, audit, maintenanceWindows };
}

describe('SelfMonService.createIncident — M3 regression', () => {
  it('is suppressed when a maintenance window matches {source: cloudwatch, entityId: landfall-<environment>} — no incident row created', async () => {
    const { service, incidents, maintenanceWindows, audit } = makeService(['win-1']);
    const result = await (service as unknown as { createIncident: (...a: unknown[]) => Promise<unknown> }).createIncident(
      ORG,
      ENVELOPE,
      NORMALIZED,
      ENTRY,
    );

    expect(result).toEqual({ status: 'suppressed', httpStatus: 200 });
    expect(incidents.create).not.toHaveBeenCalled();
    expect(maintenanceWindows.isSuppressed).toHaveBeenCalledWith(ORG.id, { source: 'cloudwatch', entityId: 'landfall-prod' });
    expect(maintenanceWindows.recordSuppressed).toHaveBeenCalledWith(
      ORG.id,
      ['win-1'],
      expect.objectContaining({ source: 'cloudwatch', entityKind: 'service', entityId: 'landfall-prod' }),
    );
    // MaintenanceWindowsService.recordSuppressed already writes the trigger.suppressed audit row
    // — SelfMonService must not double-audit it.
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('opens an ordinary incident when no window matches', async () => {
    const { service, incidents, maintenanceWindows } = makeService([]);
    const result = await (service as unknown as { createIncident: (...a: unknown[]) => Promise<unknown> }).createIncident(
      ORG,
      ENVELOPE,
      NORMALIZED,
      ENTRY,
    );

    expect(maintenanceWindows.isSuppressed).toHaveBeenCalled();
    expect(incidents.create).toHaveBeenCalledTimes(1);
    expect((result as { status: string }).status).not.toBe('suppressed');
  });

  it('fail-open: with no MaintenanceWindowsService wired, an incident opens exactly as before this feature', async () => {
    const incidents = {
      create: jest.fn(async () => ({ id: 'inc-new' })),
      appendSystemEvent: jest.fn(async () => undefined),
    } as unknown as IncidentsService;
    const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService;
    const service = new SelfMonService({} as never, incidents, audit, { selfMonitoring: {} } as never);

    const result = await (service as unknown as { createIncident: (...a: unknown[]) => Promise<unknown> }).createIncident(
      ORG,
      ENVELOPE,
      NORMALIZED,
      ENTRY,
    );

    expect(incidents.create).toHaveBeenCalledTimes(1);
    expect((result as { status: string }).status).not.toBe('suppressed');
  });
});
