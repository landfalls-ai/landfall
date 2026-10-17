// comms.spec.ts — feature-009 gate. Status-update drafting + the egress gate:
// nothing sends without a human approval bound to the current version; at most
// once; no-adapter rejected; simulation adapter only.

import {
  approvedEvent,
  buildMilestoneMessage,
  buildStatusUpdate,
  canSend,
  CATCH_UP_BRIEF_RULE,
  BUSINESS_IMPACT_UPDATE_RULE,
  SYSTEM_SEND_RULES,
  draftedEvent,
  isPersonChannel,
  ROUTING_AUTO_PAGE_RULE,
  SYSTEM_APPROVAL_RULES,
  systemRuleAllows,
  reduceMessage,
  selectAdapter,
  sentEvent,
  SimulationCommsAdapter,
  versionOf,
  type CommsEvent,
} from '../src';

const ID = 'msg-1';
const CHANNEL = '#incidents';
const BODY = '[SEV-2] We are mitigating a CloudFront 5xx spike.';
const T0 = Date.parse('2026-07-23T12:00:00Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();
const adapters = [new SimulationCommsAdapter()];
const hasAdapter = (channel: string) => selectAdapter(adapters, channel) !== undefined;

function ev(built: { type: string; payload: Record<string, unknown> }, actorType: 'human' | 'system' = 'system'): CommsEvent {
  return { type: built.type, actorType, payload: built.payload };
}

describe('comms status-update draft (feature 009)', () => {
  it('US1/SC-001: includes severity, impact, status, next-update; sends nothing', () => {
    const d = buildStatusUpdate({ severity: 'SEV-2', impact: 'Checkout is degraded.', status: 'mitigating', entity: 'web-edge', nextUpdateMins: 30 });
    expect(d.severity).toBe('SEV-2');
    expect(d.impact).toContain('Checkout');
    // 2026-09-28: the status reads in the status-page vocabulary; a room that
    // is mitigating has identified the problem.
    expect(d.status).toBe('identified');
    expect(d.text).toContain('30 minutes');
    expect(d.text).toContain('web-edge');
  });

  it('milestone messages format known + unknown milestones', () => {
    expect(buildMilestoneMessage('resolved', 'All clear.')).toContain('resolved');
    expect(buildMilestoneMessage('custom-thing', 'x')).toContain('custom-thing');
  });
});

describe('comms egress gate (feature 009, Constitution V)', () => {
  it('INV-1: cannot send without approval', () => {
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0)))];
    const d = canSend(reduceMessage(ID, events), hasAdapter(CHANNEL));
    expect(d.ok).toBe(false);
    expect(d.reason).toBe('not-approved');
  });

  it('happy path: human approval of current version → sendable', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, v, 'user-a', iso(1000)), 'human')];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).ok).toBe(true);
  });

  it('INV-2: an agent (system) approval does not authorize a send', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, v, 'agent', iso(1000)), 'system')];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).reason).toBe('approver-not-human');
  });

  it('version binding: editing the message after approval invalidates it', () => {
    const staleV = versionOf(CHANNEL, 'a different message');
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, staleV, 'user-a', iso(1000)), 'human')];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).reason).toBe('version-mismatch');
  });

  it('INV-3: at most once', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [
      ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))),
      ev(approvedEvent(ID, v, 'user-a', iso(1000)), 'human'),
      ev(sentEvent(ID, v, CHANNEL, { ok: true, simulated: true, output: 'ok' }, 'user-a', iso(2000))),
    ];
    expect(canSend(reduceMessage(ID, events), hasAdapter(CHANNEL)).reason).toBe('already-sent');
  });

  it('INV-4: no adapter → rejected', () => {
    const v = versionOf(CHANNEL, BODY);
    const events = [ev(draftedEvent(ID, CHANNEL, BODY, 'status-update', iso(0))), ev(approvedEvent(ID, v, 'user-a', iso(1000)), 'human')];
    expect(canSend(reduceMessage(ID, events), false).reason).toBe('no-adapter');
  });

  it('INV-5: the simulation adapter labels simulated, sends nothing real', async () => {
    const r = await new SimulationCommsAdapter().send({ channel: CHANNEL, body: BODY }, { tenantId: 't', incidentId: 'i', sentBy: 'user-a' });
    expect(r.simulated).toBe(true);
    expect(r.output).toContain('[simulated]');
  });
});

// specs/20261017-103618-handoff-brief (research R3): the one named rule under
// which a SYSTEM approval opens the gate. Everything else stays human-only.
describe('comms egress gate: the catch-up-brief rule', () => {
  const v = versionOf(CHANNEL, BODY);
  const drafted = (channel = CHANNEL) => ev(draftedEvent(ID, channel, BODY, 'catch-up-handoff', iso(0)));
  const ruleApproval = (rule: string | undefined, channel = CHANNEL, actor: 'human' | 'system' = 'system') =>
    ev(approvedEvent(ID, versionOf(channel, BODY), 'oncall-service', iso(1000), undefined, rule), actor);

  it('accepts a system approval carrying the catch-up-brief rule', () => {
    const m = reduceMessage(ID, [drafted(), ruleApproval(CATCH_UP_BRIEF_RULE)]);
    expect(m?.approvedByRule).toBe(CATCH_UP_BRIEF_RULE);
    expect(m?.approvedByHuman).toBe(false);
    expect(canSend(m, hasAdapter(CHANNEL)).ok).toBe(true);
  });

  it('accepts a system approval carrying the business-impact-update rule (constitution v2.3.3)', () => {
    const bi = ev(draftedEvent(ID, CHANNEL, BODY, 'business-impact-update', iso(0)));
    const m = reduceMessage(ID, [bi, ruleApproval(BUSINESS_IMPACT_UPDATE_RULE)]);
    expect(m?.approvedByRule).toBe(BUSINESS_IMPACT_UPDATE_RULE);
    expect(canSend(m, hasAdapter(CHANNEL)).ok).toBe(true);
  });

  it('names exactly three system send rules (constitution v2.3.4)', () => {
    expect([...SYSTEM_SEND_RULES].sort()).toEqual(['business-impact-update', 'catch-up-brief', 'routing-auto-page']);
  });

  it('refuses the business-impact rule on a paging or work-tracker channel', () => {
    for (const ch of ['pagerduty:note:PD123', 'opsgenie:note:AL-1', 'jira:create:OPS:fu-1']) {
      const m = reduceMessage(ID, [ev(draftedEvent(ID, ch, BODY, 'business-impact-update', iso(0))), ruleApproval(BUSINESS_IMPACT_UPDATE_RULE, ch)]);
      expect(canSend(m, true).ok).toBe(false);
    }
  });

  it('refuses an unknown rule', () => {
    const m = reduceMessage(ID, [drafted(), ruleApproval('anything-else')]);
    expect(canSend(m, hasAdapter(CHANNEL)).reason).toBe('approver-not-human');
  });

  it('refuses a system approval with no rule (approver-not-human is kept)', () => {
    const m = reduceMessage(ID, [drafted(), ruleApproval(undefined)]);
    expect(m?.approvedByRule).toBeUndefined();
    expect(canSend(m, hasAdapter(CHANNEL)).reason).toBe('approver-not-human');
  });

  it('refuses the rule on a paging channel', () => {
    const ch = 'pagerduty:note:PD123';
    const m = reduceMessage(ID, [drafted(ch), ruleApproval(CATCH_UP_BRIEF_RULE, ch)]);
    expect(canSend(m, true).ok).toBe(false);
    const og = 'opsgenie:note:AL-1';
    const m2 = reduceMessage(ID, [drafted(og), ruleApproval(CATCH_UP_BRIEF_RULE, og)]);
    expect(canSend(m2, true).ok).toBe(false);
  });

  it('ignores a rule field on a human approval', () => {
    const m = reduceMessage(ID, [drafted(), ruleApproval(CATCH_UP_BRIEF_RULE, CHANNEL, 'human')]);
    expect(m?.approvedByRule).toBeUndefined();
    expect(m?.approvedByHuman).toBe(true);
  });

  it('still binds to the current version', () => {
    const stale = ev(approvedEvent(ID, versionOf(CHANNEL, 'other'), 'oncall-service', iso(1000), undefined, CATCH_UP_BRIEF_RULE), 'system');
    expect(canSend(reduceMessage(ID, [drafted(), stale]), hasAdapter(CHANNEL)).ok).toBe(false);
  });

  it('is at most once like every other send', () => {
    const sent = ev(sentEvent(ID, v, CHANNEL, { ok: true, simulated: true }, 'oncall-service', iso(2000)));
    expect(canSend(reduceMessage(ID, [drafted(), ruleApproval(CATCH_UP_BRIEF_RULE), sent]), hasAdapter(CHANNEL)).reason).toBe('already-sent');
  });

  it('leaves the human path unchanged: omitting the rule param adds no payload field', () => {
    expect(approvedEvent(ID, v, 'user-a', iso(0)).payload).not.toHaveProperty('rule');
  });
});

// specs/20261017-oncall-routing-autopage (senior design review 7): the rule
// registry. Each rule opens the gate only for the kinds it lists, never on a
// human-only channel, and the routed page only to one person.
describe('comms egress gate: the system approval rule registry', () => {
  const draftOf = (channel: string, kind: string) => ev(draftedEvent(ID, channel, BODY, kind, iso(0)));
  const approval = (channel: string, rule: string | undefined, actor: 'human' | 'system' = 'system') =>
    ev(approvedEvent(ID, versionOf(channel, BODY), 'oncall-service', iso(1000), undefined, rule), actor);
  const gate = (channel: string, kind: string, rule: string | undefined, actor: 'human' | 'system' = 'system') =>
    canSend(reduceMessage(ID, [draftOf(channel, kind), approval(channel, rule, actor)]), true);

  it('lists exactly the three named rules', () => {
    expect(Object.keys(SYSTEM_APPROVAL_RULES).sort()).toEqual([CATCH_UP_BRIEF_RULE, BUSINESS_IMPACT_UPDATE_RULE, ROUTING_AUTO_PAGE_RULE].sort());
    expect(SYSTEM_APPROVAL_RULES[ROUTING_AUTO_PAGE_RULE].kinds).toEqual(['page']);
    expect(SYSTEM_APPROVAL_RULES[BUSINESS_IMPACT_UPDATE_RULE].kinds).toEqual(['business-impact-update']);
  });

  it('business-impact-update opens its own kind on any non-human-only channel, and nothing else', () => {
    expect(gate('#exec-updates', 'business-impact-update', BUSINESS_IMPACT_UPDATE_RULE).ok).toBe(true);
    expect(gate('email:ceo@acme.example', 'business-impact-update', BUSINESS_IMPACT_UPDATE_RULE).ok).toBe(true);
    expect(gate('#exec-updates', 'status-update', BUSINESS_IMPACT_UPDATE_RULE).ok).toBe(false);
    expect(gate('email:ravi@acme.example', 'page', BUSINESS_IMPACT_UPDATE_RULE).ok).toBe(false);
    expect(gate('#exec-updates', 'business-impact-update', ROUTING_AUTO_PAGE_RULE).ok).toBe(false);
  });

  it('routing-auto-page opens a page to a Slack handle and to an email address', () => {
    expect(gate('U0123ABC', 'page', ROUTING_AUTO_PAGE_RULE).ok).toBe(true);
    expect(gate('email:ravi@acme.example', 'page', ROUTING_AUTO_PAGE_RULE).ok).toBe(true);
  });

  it('routing-auto-page refuses every other kind', () => {
    for (const kind of ['status-update', 'milestone', 'catch-up-handoff', 'catch-up-resolve', 'channel-mirror', 'bridge-entry']) {
      expect(gate('email:ravi@acme.example', kind, ROUTING_AUTO_PAGE_RULE)).toEqual({ ok: false, reason: 'approver-not-human' });
    }
  });

  it('routing-auto-page refuses paging and Jira channels', () => {
    for (const channel of ['pagerduty:note:PD1', 'opsgenie:note:AL-1', 'jira:create:OPS:fu-1']) {
      expect(gate(channel, 'page', ROUTING_AUTO_PAGE_RULE).ok).toBe(false);
    }
  });

  it('routing-auto-page refuses shared channels and the unmatched sentinel', () => {
    for (const channel of ['#incidents', 'slack:unmatched:u-1', 'teams:19:abc', 'buzz:chan', 'telegram:-100']) {
      expect(gate(channel, 'page', ROUTING_AUTO_PAGE_RULE).ok).toBe(false);
    }
  });

  it('refuses an unknown rule on a page', () => {
    expect(gate('email:ravi@acme.example', 'page', 'auto-page')).toEqual({ ok: false, reason: 'approver-not-human' });
    expect(gate('email:ravi@acme.example', 'page', '__proto__').ok).toBe(false);
  });

  it('a forged rule on a human approval stays a human approval (no rule recorded)', () => {
    const m = reduceMessage(ID, [draftOf('email:ravi@acme.example', 'page'), approval('email:ravi@acme.example', ROUTING_AUTO_PAGE_RULE, 'human')]);
    expect(m?.approvedByRule).toBeUndefined();
    expect(m?.approvedByHuman).toBe(true);
  });

  it('the catch-up rule no longer opens a page, and still opens its own kinds', () => {
    expect(gate('email:ravi@acme.example', 'page', CATCH_UP_BRIEF_RULE).ok).toBe(false);
    expect(gate('email:ravi@acme.example', 'catch-up-handoff', CATCH_UP_BRIEF_RULE).ok).toBe(true);
    expect(gate('#inc-checkout', 'catch-up-resolve', CATCH_UP_BRIEF_RULE).ok).toBe(true);
    expect(gate('#incidents', 'status-update', CATCH_UP_BRIEF_RULE).ok).toBe(false);
  });

  it('systemRuleAllows and isPersonChannel agree with the gate', () => {
    expect(systemRuleAllows(undefined, 'page', 'email:a@b.co')).toBe(false);
    expect(isPersonChannel('email:')).toBe(false);
    expect(isPersonChannel('ravi@acme.example')).toBe(true);
    expect(isPersonChannel('#ops')).toBe(false);
  });
});
