// format.spec.ts: the status-update draft reads the incident's real state
// (2026-09-28 comms copy). It used to read "[SEV-?] We are currently open.
// Impact under assessment. We will provide the next update when we have more
// information." whatever the room knew.

import {
  approvedEvent,
  buildMilestoneMessage,
  buildStatusUpdate,
  causeOf,
  draftedEvent,
  reduceMessage,
  severityTag,
  statusInWords,
  versionOf,
  canSend,
  type CommsEvent,
} from '../src';

describe('buildStatusUpdate: the draft is the incident, not a template', () => {
  it('a fresh room: title, no SEV tag, investigating, a next-update line', () => {
    const d = buildStatusUpdate({ title: 'Checkout errors on web-edge', status: 'open' });
    expect(d.text).toBe(
      [
        'Checkout errors on web-edge',
        'Status: Investigating. We are looking into what is causing this.',
        'Next update: when we know more.',
      ].join('\n'),
    );
    expect(d.severity).toBeNull();
    expect(d.status).toBe('investigating');
    expect(d.cause).toBeNull();
  });

  it('never prints the placeholders the old template did', () => {
    const d = buildStatusUpdate({ status: 'open', severity: 'SEV-?' });
    expect(d.text).not.toContain('SEV-?');
    expect(d.text).not.toContain('currently open');
    expect(d.text).not.toContain('Impact under assessment');
    expect(d.text).not.toContain('—');
  });

  it('carries the severity tag when one is set', () => {
    const d = buildStatusUpdate({ title: 'CloudFront 5xx spike', severity: 'sev2', status: 'open' });
    expect(d.text.split('\n')[0]).toBe('[SEV-2] CloudFront 5xx spike');
    expect(d.severity).toBe('SEV-2');
  });

  it('quotes an admitted causal finding as the cause and reads identified', () => {
    const d = buildStatusUpdate({
      title: 'CloudFront 5xx spike',
      severity: 'SEV-1',
      status: 'open',
      findings: [
        { statement: 'origin p99 latency tripled at 09:58', claimClass: 'observation' },
        { statement: 'The 09:55 origin deploy shipped a bad cache config', claimClass: 'causal' },
      ],
      nextUpdateMins: 30,
    });
    expect(d.status).toBe('identified');
    expect(d.cause).toBe('The 09:55 origin deploy shipped a bad cache config.');
    expect(d.text).toBe(
      [
        '[SEV-1] CloudFront 5xx spike',
        'Status: Identified. We know what is wrong and are working on a fix.',
        'Cause: The 09:55 origin deploy shipped a bad cache config.',
        'Next update: within 30 minutes.',
      ].join('\n'),
    );
  });

  it('reports observations as what we know, and stays investigating without a cause', () => {
    const d = buildStatusUpdate({
      title: 'Slow checkout',
      status: 'open',
      findings: [{ statement: 'origin p99 latency tripled at 09:58', claimClass: 'observation' }],
    });
    expect(d.status).toBe('investigating');
    expect(d.text).toContain('What we know: origin p99 latency tripled at 09:58.');
    expect(d.text).not.toContain('Cause:');
  });

  it('includes an impact line only when a person gave one', () => {
    expect(buildStatusUpdate({ title: 'x', impact: 'Some customers cannot check out' }).text).toContain(
      'Impact: Some customers cannot check out.',
    );
    expect(buildStatusUpdate({ title: 'x' }).text).not.toContain('Impact:');
  });

  it('a resolved incident says so and says this is the last update', () => {
    const d = buildStatusUpdate({ title: 'CloudFront 5xx spike', status: 'resolved' });
    expect(d.status).toBe('resolved');
    expect(d.text).toContain('Status: Resolved.');
    expect(d.text).toContain('This is our last update on this incident.');
    expect(d.text).not.toContain('Next update');
  });

  it('falls back to what the incident affects, then the room id, for the headline', () => {
    expect(buildStatusUpdate({ entity: 'checkout-service' }).title).toBe('Issue affecting checkout-service');
    expect(buildStatusUpdate({ displayId: 'Acme 42' }).title).toBe('Incident Acme 42');
    expect(buildStatusUpdate({}).title).toBe('Incident update');
  });

  it('stays short: long findings are clipped and at most two are quoted', () => {
    const long = 'word '.repeat(80).trim();
    const d = buildStatusUpdate({
      title: 't',
      findings: [
        { statement: 'first cause', claimClass: 'causal' },
        { statement: 'second cause', claimClass: 'causal' },
        { statement: long, claimClass: 'causal' },
      ],
    });
    expect(d.cause).not.toContain('first cause');
    expect(d.cause!.length).toBeLessThan(260);
    expect(d.cause).toContain('…');
    expect(d.cause).toContain('second cause.');
  });
});

describe('statusInWords', () => {
  it('maps the room status first', () => {
    expect(statusInWords({ status: 'resolved' })).toBe('resolved');
    expect(statusInWords({ status: 'Closed' })).toBe('resolved');
    expect(statusInWords({ status: 'mitigated' })).toBe('monitoring');
    expect(statusInWords({ status: 'mitigating' })).toBe('identified');
    expect(statusInWords({ status: 'identified' })).toBe('identified');
    expect(statusInWords({ status: 'investigating' })).toBe('investigating');
  });

  it('reads an open room from what else it knows', () => {
    expect(statusInWords({ status: 'open' })).toBe('investigating');
    expect(statusInWords({ status: null as unknown as undefined })).toBe('investigating');
    expect(statusInWords({ status: 'open', alertRecovered: true })).toBe('monitoring');
    expect(statusInWords({ status: 'open', stage: 'mitigating' })).toBe('identified');
    expect(statusInWords({ status: 'open', stage: 'landfall' })).toBe('monitoring');
    expect(statusInWords({ status: 'open', findings: [{ statement: 'x', claimClass: 'causal' }] })).toBe('identified');
    expect(statusInWords({ status: 'open', findings: [{ statement: 'x', claimClass: 'observation' }] })).toBe('investigating');
  });

  it('a resolved room stays resolved even if the alert recovered', () => {
    expect(statusInWords({ status: 'resolved', alertRecovered: true })).toBe('resolved');
  });
});

describe('severityTag', () => {
  it('normalizes the spellings the platform stores', () => {
    expect(severityTag('sev2')).toBe('SEV-2');
    expect(severityTag('SEV2')).toBe('SEV-2');
    expect(severityTag('SEV-1')).toBe('SEV-1');
    expect(severityTag('critical')).toBe('CRITICAL');
  });

  it('treats placeholders and blanks as no severity', () => {
    for (const v of [undefined, null, '', '  ', 'SEV-?', '?', 'unknown']) expect(severityTag(v)).toBeNull();
  });
});

describe('causeOf', () => {
  it('never quotes a directive', () => {
    expect(causeOf([{ statement: 'roll back the deploy', claimClass: 'directive' }])).toEqual({ kind: 'none', text: '' });
  });

  it('prefers causal findings, newest first', () => {
    const r = causeOf([
      { statement: 'older cause', claimClass: 'causal' },
      { statement: 'an observation', claimClass: 'observation' },
      { statement: 'newer cause', claimClass: 'causal' },
    ]);
    expect(r.kind).toBe('cause');
    expect(r.text).toBe('newer cause. older cause.');
  });
});

describe('buildMilestoneMessage: no execute wording', () => {
  it('a fix is applied, never executed', () => {
    expect(buildMilestoneMessage('remediation-applied', 'rolled back the origin')).toBe('A fix has been applied: rolled back the origin');
    expect(buildMilestoneMessage('remediation-executed', 'x')).not.toMatch(/execut/i);
  });
});

describe('approvedEvent: the approver name is display only', () => {
  const ID = 'msg-1';
  const CHANNEL = '#incidents';
  const BODY = 'hello';
  const ev = (b: { type: string; payload: Record<string, unknown> }, actorType: 'human' | 'system' = 'system'): CommsEvent => ({ type: b.type, actorType, payload: b.payload });

  it('records the name when given and folds it onto the message', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', 't0')), ev(approvedEvent(ID, v, 'user-1', 't1', 'Dana Ops'), 'human')];
    const m = reduceMessage(ID, events);
    expect(m?.approvedByName).toBe('Dana Ops');
    expect(canSend(m, true).ok).toBe(true);
  });

  it('omits the field entirely when no name is known, and the gate is unchanged', () => {
    const v = versionOf(CHANNEL, BODY);
    const approved = approvedEvent(ID, v, 'user-1', 't1');
    expect('approvedByName' in approved.payload).toBe(false);
    const m = reduceMessage(ID, [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', 't0')), ev(approved, 'human')]);
    expect(m?.approvedByName).toBeUndefined();
    expect(canSend(m, true).ok).toBe(true);
  });
});
