// connection-inference.spec.ts — feature 046, FR-042/SC-026.
//
// The requirement's whole weight is on FR-042c: inference MUST fail closed. The
// accepted risk of per-widget inference is that it CAN BE WRONG, and a wrong
// inference means a chart quietly showing another account's data mid-incident.
// So the assertions that matter here are the refusals.
import { inferConnection, type IncidentConnectionContext } from '../src';
import type { StoredIntegration } from '../src';

const connection = (connectionId: string, nonSecrets: Record<string, unknown>): StoredIntegration => ({
  integrationId: 'aws',
  connectionId,
  configured: true,
  nonSecrets,
  secretKeys: [],
  configuredAt: '2026-08-02T00:00:00.000Z',
});

const PROD = connection('production', { accountId: '111122223333', region: 'us-east-1' });
const STAGING = connection('staging', { accountId: '444455556666', region: 'us-east-1' });

describe('inferConnection (FR-042)', () => {
  it('with exactly one connection there is nothing to infer — FR-023 already answers it', () => {
    expect(inferConnection({}, [PROD])).toMatchObject({ status: 'resolved', connectionId: 'production' });
  });

  it('resolves from an account id carried in an incident ARN', () => {
    const ctx: IncidentConnectionContext = {
      identifiers: ['arn:aws:cloudwatch:us-east-1:444455556666:alarm:origin-5xx'],
    };
    const r = inferConnection(ctx, [PROD, STAGING]);
    expect(r).toMatchObject({ status: 'resolved', connectionId: 'staging' });
    // FR-042: what it inferred FROM is recorded, so a wrong inference can be
    // diagnosed rather than merely observed.
    expect((r as { evidence: string }).evidence).toContain('444455556666');
  });

  it('SC-026 — a context naming NOTHING leaves the widget unresolved rather than picking one', () => {
    expect(inferConnection({}, [PROD, STAGING])).toEqual({
      status: 'unresolved',
      reason: 'no-match',
      candidates: ['production', 'staging'],
    });
  });

  it('SC-026 — a context matching TWO equally leaves the widget unresolved rather than tiebreaking', () => {
    // Both connections are in us-east-1, and region is the only signal. A
    // tiebreak here would be exactly the arbitrary pick FR-042c forbids.
    const r = inferConnection({ region: 'us-east-1' }, [PROD, STAGING]);
    expect(r).toEqual({ status: 'unresolved', reason: 'ambiguous', candidates: ['production', 'staging'] });
  });

  it('a stronger signal beats a weaker one rather than being drowned by it', () => {
    // Both match on region; only one matches on account. The account wins
    // outright — that is a fact tying the incident to an account, not a heuristic.
    const ctx: IncidentConnectionContext = {
      region: 'us-east-1',
      identifiers: ['arn:aws:ecs:us-east-1:111122223333:service/web'],
    };
    expect(inferConnection(ctx, [PROD, STAGING])).toMatchObject({ status: 'resolved', connectionId: 'production' });
  });

  it('an explicit pin in the incident wins over everything', () => {
    const ctx: IncidentConnectionContext = {
      connectionId: 'staging',
      identifiers: ['arn:aws:ecs:us-east-1:111122223333:service/web'],
    };
    expect(inferConnection(ctx, [PROD, STAGING])).toMatchObject({ status: 'resolved', connectionId: 'staging' });
  });

  it('a pin naming a connection that does not exist is NOT a reason to infer over the rest', () => {
    expect(inferConnection({ connectionId: 'gone' }, [PROD, STAGING])).toEqual({
      status: 'unresolved',
      reason: 'no-match',
      candidates: ['production', 'staging'],
    });
  });

  it('resolves from an endpoint host — the sandbox case', () => {
    const sandbox = connection('sandbox', { endpoint: 'https://sandbox-dev.landfalls.ai', region: 'us-east-1' });
    const ctx: IncidentConnectionContext = { identifiers: ['https://sandbox-dev.landfalls.ai/health'] };
    expect(inferConnection(ctx, [PROD, sandbox])).toMatchObject({ status: 'resolved', connectionId: 'sandbox' });
  });

  it('never returns a connection that is not configured', () => {
    const disabled = { ...STAGING, configured: false };
    expect(inferConnection({}, [disabled])).toEqual({ status: 'unresolved', reason: 'no-match', candidates: [] });
  });
});
