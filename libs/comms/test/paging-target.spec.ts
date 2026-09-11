// paging-target.spec.ts — the channel-encoding fix (senior design review
// finding M1, 195-paging-sync). The verb lives in `channel`, not a separate
// `action` field, so this is the ONE parser both adapters and the room UI use.
import { encodePagingTarget, isPagingChannel, parsePagingTarget } from '../src/paging-target';

describe('paging-target (M1)', () => {
  it('round-trips every PagerDuty verb', () => {
    for (const action of ['acknowledge', 'resolve', 'note'] as const) {
      const channel = encodePagingTarget({ provider: 'pagerduty', action, externalId: 'PD123' });
      expect(channel).toBe(`pagerduty:${action}:PD123`);
      expect(parsePagingTarget(channel)).toEqual({ provider: 'pagerduty', action, externalId: 'PD123' });
    }
  });

  it('round-trips every Opsgenie verb', () => {
    for (const action of ['acknowledge', 'close', 'note'] as const) {
      const channel = encodePagingTarget({ provider: 'opsgenie', action, externalId: 'AL-1' });
      expect(channel).toBe(`opsgenie:${action}:AL-1`);
      expect(parsePagingTarget(channel)).toEqual({ provider: 'opsgenie', action, externalId: 'AL-1' });
    }
  });

  it('refuses a PagerDuty-only verb on Opsgenie and vice versa', () => {
    expect(() => encodePagingTarget({ provider: 'opsgenie', action: 'resolve' as never, externalId: 'AL-1' })).toThrow(/not a valid opsgenie verb/);
    expect(() => parsePagingTarget('opsgenie:resolve:AL-1')).toThrow(/not a valid opsgenie verb/);
    expect(() => encodePagingTarget({ provider: 'pagerduty', action: 'close' as never, externalId: 'PD1' })).toThrow(/not a valid pagerduty verb/);
  });

  it('has no create/new verb at all — "create" is out of v1 scope (M2/M3)', () => {
    expect(() => parsePagingTarget('pagerduty:create:new')).toThrow();
    expect(() => parsePagingTarget('pagerduty:new')).toThrow();
  });

  it('rejects an empty or colon-bearing external id', () => {
    expect(() => encodePagingTarget({ provider: 'pagerduty', action: 'note', externalId: '' })).toThrow(/external id/);
    expect(() => encodePagingTarget({ provider: 'pagerduty', action: 'note', externalId: 'a:b' })).toThrow(/external id/);
  });

  it('rejects an unparseable or unknown-provider channel', () => {
    expect(() => parsePagingTarget('not-a-paging-channel')).toThrow(/not a valid paging channel/);
    expect(() => parsePagingTarget('slack:acknowledge:PD123')).toThrow(/not a valid paging channel/);
  });

  it('isPagingChannel recognizes both providers and nothing else', () => {
    expect(isPagingChannel('pagerduty:acknowledge:PD123')).toBe(true);
    expect(isPagingChannel('opsgenie:close:AL-1')).toBe(true);
    expect(isPagingChannel('#incidents')).toBe(false);
    expect(isPagingChannel('buzz:11111111-2222-4333-8444-555555555555')).toBe(false);
  });

  it('the verb is embedded in the channel string, so versionOf (which hashes channel) binds it for free (M1)', () => {
    // Documents the property rather than re-testing versionOf's hash itself
    // (libs/comms/test/comms.spec.ts already covers that): two channels
    // differing only in verb ARE different strings, so an approval bound to
    // one version can never carry over to the other.
    const ack = encodePagingTarget({ provider: 'pagerduty', action: 'acknowledge', externalId: 'PD123' });
    const resolve = encodePagingTarget({ provider: 'pagerduty', action: 'resolve', externalId: 'PD123' });
    expect(ack).not.toBe(resolve);
  });
});
