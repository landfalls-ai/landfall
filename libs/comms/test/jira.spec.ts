// jira.spec.ts: specs/20261017-120818-jira-follow-ups (T004). The jira channel,
// the issue body, the human-only predicate in the gate, and JiraCommsAdapter.
import {
  approvedEvent,
  canSend,
  CATCH_UP_BRIEF_RULE,
  draftedEvent,
  encodeJiraTarget,
  formatJiraIssueBody,
  isHumanOnlyChannel,
  isJiraChannel,
  JiraCommsAdapter,
  parseJiraIssueBody,
  parseJiraTarget,
  reduceMessage,
  selectAdapter,
  SimulationCommsAdapter,
  type CommsEvent,
  type JiraCreateIssueRequest,
  type JiraWriteAccess,
} from '../src';

const FU = '0192a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const CHANNEL = `jira:create:OPS:${FU}`;
const CTX = { tenantId: 't1', incidentId: 'i1', sentBy: 'user-a' };

describe('jira target', () => {
  it('round-trips create with a project and a follow-up', () => {
    expect(encodeJiraTarget({ action: 'create', projectKey: 'OPS', followUpId: FU })).toBe(CHANNEL);
    expect(parseJiraTarget(CHANNEL)).toEqual({ action: 'create', projectKey: 'OPS', followUpId: FU });
  });

  it('knows no verb but create', () => {
    for (const verb of ['transition', 'comment', 'edit', 'delete']) {
      expect(() => parseJiraTarget(`jira:${verb}:OPS:${FU}`)).toThrow();
    }
  });

  it('refuses a malformed project or follow-up', () => {
    expect(() => parseJiraTarget(`jira:create:ops:${FU}`)).toThrow();
    expect(() => parseJiraTarget('jira:create:OPS:not-a-uuid')).toThrow();
    expect(() => parseJiraTarget('jira:create:OPS')).toThrow();
    expect(() => parseJiraTarget(`jira:create:OPS:${FU}:extra`)).toThrow();
  });

  it('is a human-only channel, as paging channels are; chat is not', () => {
    expect(isJiraChannel(CHANNEL)).toBe(true);
    expect(isHumanOnlyChannel(CHANNEL)).toBe(true);
    expect(isHumanOnlyChannel('jira:anything')).toBe(true);
    expect(isHumanOnlyChannel('pagerduty:note:PD1')).toBe(true);
    expect(isHumanOnlyChannel('opsgenie:close:A1')).toBe(true);
    expect(isHumanOnlyChannel('#incidents')).toBe(false);
    expect(isHumanOnlyChannel('email:a@b.c')).toBe(false);
  });
});

describe('jira issue body', () => {
  const body = formatJiraIssueBody({
    description: 'Add a pool saturation alarm\n\nAt 80% for 5 minutes.',
    ownerName: 'Ravi',
    incidentLabel: 'Acme 42',
    incidentUrl: 'https://app.landfalls.ai/o/acme/incidents/abc',
  });

  it('puts the summary on line 1 and the incident address on the last line', () => {
    const lines = body.split('\n');
    expect(lines[0]).toBe('Add a pool saturation alarm');
    expect(lines.slice(-2)).toEqual(['Incident: Acme 42', 'https://app.landfalls.ai/o/acme/incidents/abc']);
    expect(body).toContain('Owner: Ravi');
  });

  it('reads back into summary, paragraphs and a link', () => {
    expect(parseJiraIssueBody(body)).toEqual({
      summary: 'Add a pool saturation alarm',
      paragraphs: ['Add a pool saturation alarm', 'At 80% for 5 minutes.', 'Owner: Ravi'],
      link: { text: 'Incident: Acme 42', href: 'https://app.landfalls.ai/o/acme/incidents/abc' },
    });
  });

  it('bounds the summary at 255 characters', () => {
    const long = formatJiraIssueBody({ description: 'x'.repeat(400), incidentLabel: 'A 1', incidentUrl: 'https://x/y' });
    expect(long.split('\n')[0]).toHaveLength(255);
    expect(long).toContain('x'.repeat(400));
  });

  it('a body not in the format still yields a summary and no link', () => {
    expect(parseJiraIssueBody('just one line')).toEqual({ summary: 'just one line', paragraphs: [] });
  });
});

describe('the gate refuses every non-human approval of a jira message (review finding 3)', () => {
  const BODY = 'Add an alarm\n\nAdd an alarm\n\nIncident: A 1\nhttps://x/y';
  let seq = 0;
  const ev = (b: { type: string; payload: Record<string, unknown> }, actorType: 'human' | 'system' = 'human'): CommsEvent => ({ seq: ++seq, type: b.type, actorType, payload: b.payload });
  const drafted = () => ev(draftedEvent('m1', CHANNEL, BODY, 'jira-create', 'now'));

  it('refuses the catch-up rule approval', () => {
    const d = drafted();
    const version = String(d.payload['version']);
    const m = reduceMessage('m1', [d, ev(approvedEvent('m1', version, 'oncall-service', 'now', undefined, CATCH_UP_BRIEF_RULE), 'system')]);
    expect(canSend(m, true)).toEqual({ ok: false, reason: 'approver-not-human' });
  });

  it('refuses a system approval with no rule', () => {
    const d = drafted();
    const m = reduceMessage('m1', [d, ev(approvedEvent('m1', String(d.payload['version']), 'svc', 'now'), 'system')]);
    expect(canSend(m, true).ok).toBe(false);
  });

  it("opens only for a person's approval of this version", () => {
    const d = drafted();
    const m = reduceMessage('m1', [d, ev(approvedEvent('m1', String(d.payload['version']), 'user-a', 'now'), 'human')]);
    expect(canSend(m, true)).toEqual({ ok: true });
  });
});

describe('JiraCommsAdapter', () => {
  const body = formatJiraIssueBody({ description: 'Add an alarm', ownerName: 'Ravi', incidentLabel: 'Acme 4', incidentUrl: 'https://app/o/acme/incidents/i1' });

  function harness(access: JiraWriteAccess | ((req: JiraCreateIssueRequest) => unknown)) {
    const calls: JiraCreateIssueRequest[] = [];
    const resolved: JiraWriteAccess =
      typeof access === 'function'
        ? {
            ok: true,
            projectKey: 'OPS',
            siteUrl: 'https://acme.atlassian.net',
            client: {
              createIssue: async (req) => {
                calls.push(req);
                return access(req) as never;
              },
            },
          }
        : access;
    return { adapter: new JiraCommsAdapter(async () => resolved), calls };
  }

  it('claims every jira channel, so simulation never answers one', () => {
    const { adapter } = harness({ ok: false, reason: 'not-configured' });
    expect(selectAdapter([adapter, new SimulationCommsAdapter()], CHANNEL)).toBe(adapter);
    expect(adapter.supports('#incidents')).toBe(false);
  });

  it('creates the issue with the follow-up label and returns the key only', async () => {
    const { adapter, calls } = harness(() => ({ ok: true, key: 'OPS-7' }));
    const r = await adapter.send({ channel: CHANNEL, body }, CTX);
    expect(r).toEqual({ ok: true, simulated: false, output: JSON.stringify({ key: 'OPS-7' }) });
    expect(calls).toEqual([
      {
        projectKey: 'OPS',
        summary: 'Add an alarm',
        paragraphs: ['Add an alarm', 'Owner: Ravi'],
        link: { text: 'Incident: Acme 4', href: 'https://app/o/acme/incidents/i1' },
        labels: [`landfall-fu-${FU}`],
      },
    ]);
  });

  it.each([
    ['not-configured', 'jira not configured for tenant'],
    ['writes-disabled', 'jira writes not enabled for this tenant'],
    ['push-disabled', 'jira pushes are switched off for this platform'],
  ] as const)('fails explicitly, never simulated, when %s', async (reason, error) => {
    const { adapter } = harness({ ok: false, reason });
    expect(await adapter.send({ channel: CHANNEL, body }, CTX)).toEqual({ ok: false, simulated: false, error });
  });

  it('re-checks the project against the configured one (review finding 1)', async () => {
    const { adapter, calls } = harness(() => ({ ok: true, key: 'SEC-1' }));
    const r = await adapter.send({ channel: `jira:create:SEC:${FU}`, body }, CTX);
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('refuses a malformed channel before resolving anything', async () => {
    const { adapter, calls } = harness(() => ({ ok: true, key: 'OPS-1' }));
    expect((await adapter.send({ channel: 'jira:transition:OPS:x', body }, CTX)).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('refuses an unexpected issue key from the provider', async () => {
    const { adapter } = harness(() => ({ ok: true, key: 'https://evil.example/OPS-1' }));
    expect(await adapter.send({ channel: CHANNEL, body }, CTX)).toEqual({ ok: false, simulated: false, error: 'jira returned an unexpected issue key' });
  });

  it('summarizes a provider failure or a thrown error', async () => {
    const failing = harness(() => ({ ok: false, error: 'Jira HTTP 400' }));
    expect(await failing.adapter.send({ channel: CHANNEL, body }, CTX)).toEqual({ ok: false, simulated: false, error: 'Jira HTTP 400' });
    const throwing = harness(() => {
      throw new Error('socket hang up');
    });
    expect(await throwing.adapter.send({ channel: CHANNEL, body }, CTX)).toEqual({ ok: false, simulated: false, error: 'jira error: socket hang up' });
  });
});
