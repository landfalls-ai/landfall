// triggers.service.suppression.spec.ts — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230). Direct tests of the private `ingest()` method's suppression gate —
// the mechanism every other regression test in this feature (M1/M2/M3) builds on top of.
//
// M1 (senior design review): the gate is keyed SOLELY on the explicit `suppressible` parameter,
// never on `IngestPath` — these tests exercise that directly, at the one place the gate itself
// lives, rather than only through a caller.
import { TriggersService } from './triggers.service';
import type { NormalizedTrigger } from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';
import type { MaintenanceWindowsService } from '../maintenance-windows/maintenance-windows.service';

const ORG: TriggerOrg = { id: '77777777-7777-7777-8777-777777777777', slug: 'acme' };

function normalized(): NormalizedTrigger {
  return {
    source: 'datadog',
    title: 'staging-api high latency',
    occurredAt: '2026-09-11T00:00:00.000Z',
    entityHints: ['staging-api'],
    severityHints: {},
    rawSummary: 'staging-api p99 latency above threshold',
    rawPayload: {},
  } as NormalizedTrigger;
}

function build(maintenanceWindows?: Partial<MaintenanceWindowsService>) {
  const incidents = {
    create: jest.fn(async () => ({ id: 'inc-new' })),
    appendSystemEvent: jest.fn(async () => undefined),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const config = { webBaseUrl: 'https://app.test', diagnosisAutostart: false };
  const service = new TriggersService(
    incidents as never,
    {} as never,
    audit as never,
    config as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    maintenanceWindows as never,
  );
  return { service, incidents, audit };
}

/** Calls the private `ingest()` method directly with the given `suppressible` value — the
 * public entry points (`ingestManual`, `ingestAutomated`, …) are exercised by their own specs;
 * this file pins the gate's OWN logic in isolation. */
async function callIngest(service: TriggersService, suppressible: boolean): Promise<unknown> {
  return (service as unknown as { ingest: (...a: unknown[]) => Promise<unknown> }).ingest(
    normalized(),
    ORG,
    'datadog',
    'token',
    false, // startDiagnosis
    undefined,
    undefined,
    undefined,
    suppressible,
  );
}

describe('TriggersService.ingest() — suppression gate (M1)', () => {
  it('suppressed when a window matches and suppressible: true', async () => {
    const maintenanceWindows = {
      isSuppressed: jest.fn(async () => ['win-1']),
      recordSuppressed: jest.fn(async () => undefined),
    };
    const { service, incidents } = build(maintenanceWindows);

    const result = await callIngest(service, true);

    expect(result).toMatchObject({ outcome: 'suppressed', incidentId: '', workspaceUrl: '' });
    expect(incidents.create).not.toHaveBeenCalled();
    expect(maintenanceWindows.recordSuppressed).toHaveBeenCalledWith(ORG.id, ['win-1'], expect.objectContaining({ source: 'datadog' }));
  });

  it('NOT suppressed when suppressible: false, even though a window matches — never keyed on IngestPath', async () => {
    const maintenanceWindows = {
      isSuppressed: jest.fn(async () => ['win-1']),
      recordSuppressed: jest.fn(async () => undefined),
    };
    const { service, incidents } = build(maintenanceWindows);

    const result = await callIngest(service, false);

    expect((result as { outcome: string }).outcome).toBe('opened');
    expect(incidents.create).toHaveBeenCalledTimes(1);
    expect(maintenanceWindows.isSuppressed).not.toHaveBeenCalled();
  });

  it('NOT suppressed when no window matches', async () => {
    const maintenanceWindows = {
      isSuppressed: jest.fn(async () => []),
      recordSuppressed: jest.fn(async () => undefined),
    };
    const { service, incidents } = build(maintenanceWindows);

    const result = await callIngest(service, true);

    expect((result as { outcome: string }).outcome).toBe('opened');
    expect(incidents.create).toHaveBeenCalledTimes(1);
  });

  it('fail-open: with no MaintenanceWindowsService wired, an incident opens exactly as before this feature', async () => {
    const { service, incidents } = build(undefined);

    const result = await callIngest(service, true);

    expect((result as { outcome: string }).outcome).toBe('opened');
    expect(incidents.create).toHaveBeenCalledTimes(1);
  });
});
