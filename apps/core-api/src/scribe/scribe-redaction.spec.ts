// scribe-redaction.spec.ts — Landfall Edge T187/T188/T190, at the seam.
//
// `postmortem-redaction.integration-spec.ts` proves the property against a real
// stack. This proves the three things that are cheapest to assert directly and
// most expensive to discover late:
//
//   1. The boundary calls `libs/edge-redaction` ITSELF, so a rule added there
//      reaches the record with no second edit (T188). Asserted by adding one.
//   2. It FAILS CLOSED. A payload that defeats every detector must not be
//      served, and the refusal must not quote the thing it refused.
//   3. The export renders from the REDACTED draft, never from the raw one — the
//      only structural guarantee that an exported file cannot be less redacted
//      than the page it came from (T190(2)).
import { InternalServerErrorException } from '@nestjs/common';
import { ALL_REDACTORS, REDACTION_MARKER, type Redactor } from '@landfall/edge-redaction';
import { ScribeService } from './scribe.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { ArtifactsService } from '../artifacts/artifacts.service';
import type { GovernanceService } from '../vetting/governance.service';

interface FakeEvent {
  seq: number;
  type: string;
  actorType?: string;
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

/** A REAL-SHAPED incident primary key — the value `getDraft`/`exportRecord` are
 * given in production. A friendly stub like `'inc-1'` is what let the raw id
 * reach the exported file's title and filename unnoticed. */
const INCIDENT_ID = '3f2a1c94-7b0e-4d55-9a61-8e2c4f0b7d13';
/** What the org's incident is actually called (feature 031). */
const DISPLAY_ID = 'Acme 42';

function serviceOver(events: FakeEvent[], shared: unknown[] = []) {
  const incidents = {
    getTimeline: jest.fn().mockResolvedValue(events),
    appendEvent: jest.fn().mockResolvedValue(undefined),
    getDisplayId: jest.fn().mockResolvedValue(DISPLAY_ID),
  } as unknown as IncidentsService;
  const artifacts = {
    share: jest.fn().mockImplementation(async (_s, _i, _a, body) => {
      shared.push(body);
      return { artifactId: 'art-1', filename: body.filename, size: 1 };
    }),
  } as unknown as ArtifactsService;
  // Feature 20260904-095747: the gate/roster seam. Enforcing, empty room —
  // the fold's own defaults — so nothing in this file's assertions depends on
  // admission state.
  const governance = {
    optionsFor: jest.fn().mockResolvedValue({
      governance: { gate: { mode: 'on', policy: undefined }, roster: { members: [], joinedHumanCount: 0 }, now: '2026-07-23T10:10:00.000Z' },
      admission: { gateEnabled: true, now: '2026-07-23T10:10:00.000Z' },
    }),
  } as unknown as GovernanceService;
  return new ScribeService(incidents, artifacts, { get: () => governance } as never);
}

const ev = (seq: number, type: string, payload: Record<string, unknown>): FakeEvent => ({
  seq,
  type,
  occurredAt: `2026-07-23T10:0${seq}:00.000Z`,
  payload,
});

describe('ScribeService — FR-051’s redaction boundary', () => {
  it('redacts the record on the way out and TELLS the reader it did', async () => {
    const svc = serviceOver([ev(0, 'agent.finding', { text: 'used AKIAIOSFODNN7EXAMPLE to check the origin' })]);
    const record = await svc.getDraft('org', INCIDENT_ID);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(serialized).toContain(REDACTION_MARKER);
    expect(record.redaction.redacted).toBe(true);
    expect(record.redaction.redactionCount).toBeGreaterThan(0);
    // Detector ids are diagnostics; what they matched is the secret.
    expect(JSON.stringify(record.redaction)).not.toContain('AKIA');
  });

  it('leaves the record untouched — and says so — when nothing matched', async () => {
    const svc = serviceOver([ev(0, 'agent.finding', { text: 'origin pool unhealthy' })]);
    const record = await svc.getDraft('org', INCIDENT_ID);
    expect(record.redaction).toEqual({ redacted: false, redactionCount: 0, firedRuleIds: [] });
    expect(record.timeline[0].text).toBe('origin pool unhealthy');
  });

  it('ONE RULESET: a detector added to libs/edge-redaction changes the record with no second edit', async () => {
    const svc = serviceOver([ev(0, 'agent.finding', { text: 'the affected tenant is INTERNAL-CUSTOMER-4417' })]);
    expect(JSON.stringify(await svc.getDraft('org', INCIDENT_ID))).toContain('INTERNAL-CUSTOMER-4417');

    const added: Redactor = {
      id: 'test.configured-customer-identifier',
      pattern: /INTERNAL-CUSTOMER-\d{4}/g,
      replacement: REDACTION_MARKER,
    };
    (ALL_REDACTORS as Redactor[]).push(added);
    try {
      expect(JSON.stringify(await svc.getDraft('org', INCIDENT_ID))).not.toContain('INTERNAL-CUSTOMER-4417');
    } finally {
      (ALL_REDACTORS as Redactor[]).splice((ALL_REDACTORS as Redactor[]).indexOf(added), 1);
    }
    // Back once the rule is gone — so the assertion above measured the RULE and
    // not some unrelated filtering.
    expect(JSON.stringify(await svc.getDraft('org', INCIDENT_ID))).toContain('INTERNAL-CUSTOMER-4417');
  });

  it('FAILS CLOSED when credential material survives, and names the class only', async () => {
    // A detector that "redacts" by doing nothing: the residual check must still
    // refuse. This is what a missed pattern looks like from the outside.
    const noop: Redactor = { id: 'test.noop', pattern: /(?!)/g, replacement: '' };
    const original = [...ALL_REDACTORS];
    (ALL_REDACTORS as Redactor[]).length = 0;
    (ALL_REDACTORS as Redactor[]).push(noop);
    try {
      const svc = serviceOver([
        ev(0, 'agent.finding', { text: 'token ghp_qFVn0Xk3Lp8ZzR2bWc7YtJd4MsE6HgAa1BcD' }),
      ]);
      await expect(svc.getDraft('org', INCIDENT_ID)).rejects.toBeInstanceOf(InternalServerErrorException);
      const err = await svc.getDraft('org', INCIDENT_ID).catch((e: InternalServerErrorException) => e);
      const body = JSON.stringify((err as InternalServerErrorException).getResponse());
      expect(body).toContain('vendor-prefixed key');
      // The refusal must never quote the thing it refused — an error message is
      // a log line, and that is the failure the module exists to prevent.
      expect(body).not.toContain('ghp_qFVn0Xk3Lp8ZzR2bWc7YtJd4MsE6HgAa1BcD');
    } finally {
      (ALL_REDACTORS as Redactor[]).length = 0;
      (ALL_REDACTORS as Redactor[]).push(...original);
    }
  });
});

describe('ScribeService — export rides the shipped artifact path (T190)', () => {
  it('shares the record as an ordinary artifact rather than a bespoke download', async () => {
    const shared: unknown[] = [];
    const svc = serviceOver([ev(0, 'agent.finding', { text: 'origin pool unhealthy' })], shared);
    const result = await svc.exportRecord('org', INCIDENT_ID, 'u-dana');
    expect(result).toMatchObject({ artifactId: 'art-1' });
    expect(shared).toHaveLength(1);
    const body = shared[0] as { filename: string; contentType: string; dataBase64: string };
    expect(body.contentType).toBe('text/markdown');
    expect(body.filename).toBe('postmortem-acme-42.md');
    expect(Buffer.from(body.dataBase64, 'base64').toString('utf8')).toContain('# Post-incident record');
  });

  it('names the SHARED FILE by the display id — the raw uuid never leaves the platform', async () => {
    // The whole point of the export is that it gets forwarded: attached to a
    // ticket, mailed outside the org. `incident-display-id.ts` states the rule
    // — *"The raw incident UUID is NEVER part of it and never shown to a user"*
    // — and this is the surface where breaking it travels furthest.
    const shared: unknown[] = [];
    const svc = serviceOver([ev(0, 'agent.finding', { text: 'origin pool unhealthy' })], shared);
    await svc.exportRecord('org', INCIDENT_ID, 'u-dana');
    const body = shared[0] as { filename: string; dataBase64: string };
    const content = Buffer.from(body.dataBase64, 'base64').toString('utf8');
    expect(body.filename).not.toContain(INCIDENT_ID);
    expect(content.split('\n')[0]).toBe(`# Post-incident record — ${DISPLAY_ID}`);
    expect(content).not.toContain(INCIDENT_ID);
    // Shape-based too, so a future change that renders some OTHER raw key is
    // caught by the same assertion.
    expect(`${body.filename}\n${content}`).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
  });

  it('the LIVE VIEW carries the display id too, and keeps the raw key for machines', async () => {
    // Same contract as `RemediationLedgerEntry.approvedBy`/`approvedByActorId`:
    // the display name is what is shown, the raw id is kept in its own field
    // rather than discarded — a machine consumer still needs the key.
    const svc = serviceOver([ev(0, 'agent.finding', { text: 'origin pool unhealthy' })]);
    const record = await svc.getDraft('org', INCIDENT_ID);
    expect(record.displayId).toBe(DISPLAY_ID);
    expect(record.incidentId).toBe(INCIDENT_ID);
  });

  it('renders from the REDACTED draft — an export can never be less redacted than the page', async () => {
    const shared: unknown[] = [];
    const svc = serviceOver(
      [ev(0, 'agent.finding', { text: 'used AKIAIOSFODNN7EXAMPLE to check the origin' })],
      shared,
    );
    await svc.exportRecord('org', INCIDENT_ID, 'u-dana');
    const body = shared[0] as { dataBase64: string };
    const content = Buffer.from(body.dataBase64, 'base64').toString('utf8');
    expect(content).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(content).toContain(REDACTION_MARKER);
  });
});
