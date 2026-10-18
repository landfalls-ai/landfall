// auditDescribe.test.ts: the audit log says what happened in words, never the
// raw request (specs/20261018-ui-overhaul, FR-025, task T067). Every mapping is
// one case here, so a new route that reads badly is caught by adding it.
import type { AuditLogEntry } from '../../api';
import {
  attemptedSentence,
  auditPathOf,
  auditRawLabel,
  describeAuditEntry,
  humanizeAction,
  relativeWhen,
  sourceLabel,
  whoLabel,
} from './auditDescribe';

const INCIDENT = '01a12c18-a23b-7ee3-92c4-d5ace69417ae';
const DASHES = /[–—]/;

function http(method: string, path: string, extra: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return { actorType: 'human', actorId: 'u1', action: method, targetId: path, outcome: 'allowed', ...extra };
}

describe('describeAuditEntry: requests the interceptor records', () => {
  const cases: Array<[string, AuditLogEntry, string]> = [
    ['an incident event', http('POST', `/o/acme/incidents/${INCIDENT}/events`), 'Updated incident 01a12c18'],
    [
      'an incident event with a display id in the entry',
      http('POST', `/o/acme/incidents/${INCIDENT}/events`, { metadata: { displayId: 'Landfall 188' } }),
      'Updated incident Landfall 188',
    ],
    ['a declared incident', http('POST', '/o/acme/incidents'), 'Declared an incident'],
    ['a sign-in', http('POST', '/auth/login'), 'Signed in'],
    ['a browser handoff', http('POST', '/auth/cli-handoff'), 'Signed in from a desktop or terminal app'],
    ['a handoff poll', http('POST', '/auth/cli-handoff/poll'), 'Signed in from a desktop or terminal app'],
    ['an agent joining', http('POST', `/o/acme/incidents/${INCIDENT}/edge/join`), 'Joined a war room through an agent'],
    ['an agent leaving', http('POST', `/o/acme/incidents/${INCIDENT}/edge/leave`), 'Left a war room through an agent'],
    ['a presence heartbeat', http('POST', `/o/acme/incidents/${INCIDENT}/edge/presence/heartbeat`), 'Kept presence in a war room'],
    ['a voice token', http('POST', `/o/acme/incidents/${INCIDENT}/voice/token`), 'Joined voice in a war room'],
    ['a voice recording start', http('POST', `/o/acme/incidents/${INCIDENT}/voice/recording/start`), 'Started a voice recording'],
    ['another voice route', http('POST', `/o/acme/incidents/${INCIDENT}/voice/segments`), 'Used voice in a war room'],
    ['widget data', http('POST', `/o/acme/incidents/${INCIDENT}/widgets/data`), 'Refreshed widget data in incident 01a12c18'],
    ['an admitted finding', http('POST', `/o/acme/incidents/${INCIDENT}/claims/7/admit`), 'Admitted a finding in incident 01a12c18'],
    ['a sent update', http('POST', `/o/acme/incidents/${INCIDENT}/comms/messages/m1/send`), 'Sent a stakeholder update in incident 01a12c18'],
    ['an invitation', http('POST', '/o/acme/invitations'), 'Invited someone to the organization'],
    ['a revoked invitation', http('DELETE', '/o/acme/invitations/abc'), 'Revoked an invitation'],
    ['a guest-join change', http('PUT', '/o/acme/guest-join'), 'Changed guest access'],
    ['the identity provider saved', http('PUT', '/o/acme/identity-provider'), 'Saved the identity provider'],
    ['the identity provider activated', http('POST', '/o/acme/identity-provider/activate'), 'Activated the identity provider'],
    ['a claimed domain', http('POST', '/o/acme/domains'), 'Claimed an email domain'],
    ['a created maintenance window', http('POST', '/o/acme/maintenance-windows'), 'Created a maintenance window'],
    ['a deleted maintenance window', http('DELETE', '/o/acme/maintenance-windows/w1'), 'Deleted a maintenance window'],
    ['a changed maintenance window', http('PATCH', '/o/acme/maintenance-windows/w1'), 'Changed a maintenance window'],
    ['the admission gate', http('PATCH', '/o/acme/admission-policy'), 'Changed the admission gate'],
    ['agent instructions', http('PUT', '/o/acme/instructions'), 'Changed the agent instructions'],
    ['an on-call routing rule', http('POST', '/o/acme/oncall/native/routing/rules'), 'Changed on-call routing rules'],
    ['an on-call schedule', http('PUT', '/o/acme/oncall/native/schedules/s1/layers'), 'Changed an on-call schedule'],
    ['an API key', http('POST', '/o/acme/me/api-keys'), 'Created an API key'],
    ['a revoked API key', http('DELETE', '/me/api-keys/k1'), 'Revoked an API key'],
    ['a revoked assistant', http('DELETE', '/me/assistants/a1'), 'Revoked a connected assistant'],
    ['an integration connection', http('POST', '/o/acme/integrations/datadog/connections'), 'Connected an integration'],
    ['an inbound alert', http('POST', '/triggers/pagerduty/acme'), 'Received an alert'],
    ['an org trigger secret', http('POST', '/o/acme/triggers/ingest-token'), 'Issued an alert ingest token'],
    ['a cluster agent heartbeat', http('POST', '/agents/v1/heartbeat'), 'A cluster agent checked in'],
  ];
  it.each(cases)('%s', (_name, entry, sentence) => {
    expect(describeAuditEntry(entry)).toBe(sentence);
  });

  it('ignores a query string and a trailing slash', () => {
    expect(describeAuditEntry(http('POST', '/auth/login/?x=1'))).toBe('Signed in');
    expect(describeAuditEntry(http('POST', `/o/acme/incidents/${INCIDENT}/events?trace=1`))).toBe('Updated incident 01a12c18');
  });

  it('reads an absolute URL the same as a path', () => {
    expect(describeAuditEntry(http('PUT', 'https://api.example.com/o/acme/guest-join'))).toBe('Changed guest access');
  });

  it('is not case sensitive about the method', () => {
    expect(describeAuditEntry(http('post', '/auth/login'))).toBe('Signed in');
  });

  it('falls back to the method and a tidy path for a request it does not know', () => {
    const sentence = describeAuditEntry(http('POST', `/o/acme/brand-new/${INCIDENT}/thing?x=1`));
    expect(sentence).toBe('POST /brand-new/:id/thing');
    expect(sentence).not.toContain(INCIDENT);
  });

  it('never returns an empty sentence', () => {
    expect(describeAuditEntry({})).toBe('Unknown action');
    expect(describeAuditEntry(http('DELETE', ''))).toBe('DELETE (no path)');
  });
});

describe('describeAuditEntry: routes that used to read as something else', () => {
  it('reads ruling a line out as ruling it out, not as sharing one', () => {
    expect(describeAuditEntry(http('POST', `/o/acme/incidents/${INCIDENT}/edge/lines/claim-1/ruled-out`))).toBe('Ruled out a line of inquiry');
    // Claiming a line is still sharing one, and releasing it still removes it.
    expect(describeAuditEntry(http('POST', `/o/acme/incidents/${INCIDENT}/edge/lines`))).toBe('Shared a line of inquiry through an agent');
    expect(describeAuditEntry(http('DELETE', `/o/acme/incidents/${INCIDENT}/edge/lines/claim-1`))).toBe('Removed a line of inquiry');
  });

  it('does not call an unknown line route a shared line either', () => {
    expect(describeAuditEntry(http('POST', `/o/acme/incidents/${INCIDENT}/edge/lines/claim-1/other`))).toBe(
      'POST /incidents/:id/edge/lines/claim-1/other',
    );
  });

  it('reads a heartbeat ping as a check-in, and a change to a monitor as a change', () => {
    expect(describeAuditEntry(http('POST', '/o/acme/heartbeats/nightly-backup/ping'))).toBe('A heartbeat monitor checked in');
    expect(describeAuditEntry(http('POST', '/o/acme/heartbeats'))).toBe('Changed a heartbeat monitor');
    expect(describeAuditEntry(http('PATCH', '/o/acme/heartbeats/nightly-backup'))).toBe('Changed a heartbeat monitor');
    expect(describeAuditEntry(http('DELETE', '/o/acme/heartbeats/nightly-backup'))).toBe('Changed a heartbeat monitor');
  });

  it('reads the retired approve and execute routes as a request Landfall does not act on, never as a recorded decision', () => {
    const approve = http('POST', `/o/acme/incidents/${INCIDENT}/remediation/proposals/r1/approve`, { outcome: 'denied' });
    const run = http('POST', `/o/acme/incidents/${INCIDENT}/remediation/proposals/r1/execute`, { outcome: 'denied' });
    expect(describeAuditEntry(approve)).toBe('Asked Landfall to approve a suggested fix in incident 01a12c18, which it does not do');
    expect(describeAuditEntry(run)).toBe('Asked Landfall to run a suggested fix in incident 01a12c18, which it does not do');
    // The sentence is the same whatever the outcome says, and is never prefixed twice.
    expect(describeAuditEntry({ ...approve, outcome: 'allowed' })).toBe(describeAuditEntry(approve));
    expect(describeAuditEntry(approve)).not.toMatch(/Recorded a decision|^Tried to/);
    // Suggesting a fix is still a suggestion.
    expect(describeAuditEntry(http('POST', `/o/acme/incidents/${INCIDENT}/remediation/proposals`))).toBe('Suggested a fix in incident 01a12c18');
  });
});

describe('describeAuditEntry: a refused or failed request is an attempt', () => {
  const denied = (method: string, path: string): AuditLogEntry => http(method, path, { outcome: 'denied' });

  it.each([
    ['a refused delete', denied('DELETE', '/o/acme/maintenance-windows/w1'), 'Tried to delete a maintenance window'],
    ['a conflicting instructions save', denied('PUT', '/o/acme/instructions'), 'Tried to change the agent instructions'],
    ['a refused incident update', denied('POST', `/o/acme/incidents/${INCIDENT}/events`), 'Tried to update incident 01a12c18'],
    ['a refused join', denied('POST', `/o/acme/incidents/${INCIDENT}/edge/join`), 'Tried to join a war room through an agent'],
    ['a refused leave', denied('POST', `/o/acme/incidents/${INCIDENT}/edge/leave`), 'Tried to leave a war room through an agent'],
    ['a refused presence ping', denied('POST', `/o/acme/incidents/${INCIDENT}/edge/presence/heartbeat`), 'Tried to keep presence in a war room'],
    ['a refused turn off', denied('POST', '/o/acme/scim/disable'), 'Tried to turn off SCIM'],
    ['a refused send', denied('POST', `/o/acme/incidents/${INCIDENT}/comms/messages/m1/send`), 'Tried to send a stakeholder update in incident 01a12c18'],
    ['a refused withdrawal', denied('POST', `/o/acme/incidents/${INCIDENT}/claims/7/withdraw`), 'Tried to withdraw a finding in incident 01a12c18'],
    ['a refused override', denied('POST', `/o/acme/incidents/${INCIDENT}/claims/7/override`), 'Tried to override the admission gate in incident 01a12c18'],
    ['a refused look-up', denied('POST', `/o/acme/incidents/${INCIDENT}/oncall/schedule-resolution`), 'Tried to look up who is on call'],
    ['a refused sign-in', denied('POST', '/auth/login'), 'Tried to sign in'],
    ['a refused revalidation', denied('POST', '/o/acme/identity-provider/revalidate'), 'Tried to re-validate the identity provider'],
    ['a refused alert', denied('POST', '/triggers/pagerduty/acme'), 'Tried to receive an alert'],
    ['a refused revoke', denied('DELETE', '/o/acme/me/api-keys/k1'), 'Tried to revoke an API key'],
  ])('%s', (_name, entry, sentence) => {
    expect(describeAuditEntry(entry)).toBe(sentence);
  });

  it('reads a refused signal read and a refused explicit action as attempts', () => {
    expect(
      describeAuditEntry({ action: 'signal.invoke', targetType: 'signal', targetId: 'cloudwatch:listMetrics', outcome: 'denied' }),
    ).toBe('Tried to read CloudWatch (listMetrics)');
    expect(describeAuditEntry({ action: 'audit.read', outcome: 'denied' })).toBe('Tried to open the audit log');
    expect(describeAuditEntry({ action: 'org.member.invited', outcome: 'denied' })).toBe('Tried to invite someone to the organization');
  });

  it('leaves an allowed entry, and an entry with no outcome, as it was', () => {
    expect(describeAuditEntry(http('DELETE', '/o/acme/maintenance-windows/w1'))).toBe('Deleted a maintenance window');
    expect(describeAuditEntry({ action: 'DELETE', targetId: '/o/acme/maintenance-windows/w1' })).toBe('Deleted a maintenance window');
  });

  it('leaves the entries that are the refusal itself, and unknown ones, alone', () => {
    expect(describeAuditEntry({ action: 'trigger.rejected', outcome: 'denied' })).toBe('Turned away an alert');
    expect(describeAuditEntry({ action: 'heartbeat.ping.rejected', outcome: 'denied' })).toBe('Turned away a heartbeat ping');
    // Unknown explicit actions already read as what they are; a request it does not know stays raw.
    expect(describeAuditEntry({ action: 'auth.keycloak_refused', outcome: 'denied' })).toBe('Auth keycloak refused');
    expect(describeAuditEntry(denied('POST', `/o/acme/brand-new/${INCIDENT}/thing`))).toBe('POST /brand-new/:id/thing');
  });

  it('prefixes Refused for a sentence that opens with something other than a verb it knows', () => {
    expect(describeAuditEntry(denied('POST', '/agents/v1/heartbeat'))).toBe('Refused: A cluster agent checked in');
    expect(attemptedSentence('A heartbeat monitor checked in')).toBe('Refused: A heartbeat monitor checked in');
    expect(attemptedSentence('Sentenced someone')).toBe('Refused: Sentenced someone');
  });

  it('turns the base form in with the rest of the sentence untouched', () => {
    expect(attemptedSentence('Left a war room')).toBe('Tried to leave a war room');
    expect(attemptedSentence('Turned on SCIM')).toBe('Tried to turn on SCIM');
    expect(attemptedSentence('Read')).toBe('Tried to read');
    expect(attemptedSentence('Mapped business impact in incident Landfall 188')).toBe('Tried to map business impact in incident Landfall 188');
  });

  it('keeps every attempt free of dashes and raw ids', () => {
    for (const sentence of ['Deleted a maintenance window', 'Overrode the admission gate in incident 01a12c18']) {
      expect(attemptedSentence(sentence)).not.toMatch(DASHES);
    }
  });
});

describe('describeAuditEntry: explicit actions', () => {
  it('names the source and operation of a signal read', () => {
    expect(
      describeAuditEntry({ action: 'signal.invoke', targetType: 'signal', targetId: 'cloudwatch:listMetrics', actorType: 'human', outcome: 'allowed' }),
    ).toBe('Read CloudWatch (listMetrics)');
  });

  it('reads the source from the metadata when the target has none', () => {
    expect(describeAuditEntry({ action: 'signal.invoke', metadata: { source: 'github', operation: 'listCommits' } })).toBe('Read GitHub (listCommits)');
    expect(describeAuditEntry({ action: 'signal.invoke' })).toBe('Read a connected source');
  });

  it('says an export was an export', () => {
    expect(describeAuditEntry({ action: 'audit.exported', targetType: 'organization', targetId: 'tenant-1' })).toBe('Exported the audit log');
  });

  it('knows the common explicit actions', () => {
    expect(describeAuditEntry({ action: 'tenant_idp.secret_rotated' })).toBe('Rotated the identity provider secret');
    expect(describeAuditEntry({ action: 'memory.vault.exported' })).toBe('Downloaded the Company second brain');
    expect(describeAuditEntry({ action: 'member.contact.viewed' })).toBe("Viewed someone's on-call contact details");
  });

  // The live Edge run read "Signed in the command line" and two raw "Auth cli handoff" rows.
  it('names Landfall Edge on the handoff row when the row says it was Edge', () => {
    expect(describeAuditEntry({ action: 'auth.cli_handoff', targetType: 'user', metadata: { orgSlug: 'acme', client: 'edge' }, outcome: 'allowed' })).toBe(
      'Signed in from Landfall Edge',
    );
  });

  it('stays neutral on a handoff row that cannot say which app, and never calls it the command line', () => {
    const neutral = 'Signed in from a desktop or terminal app';
    expect(describeAuditEntry({ action: 'auth.cli_handoff', metadata: { orgSlug: 'acme' } })).toBe(neutral);
    expect(describeAuditEntry({ action: 'auth.cli_handoff' })).toBe(neutral);
    // A client this code does not know is not trusted to name itself.
    expect(describeAuditEntry({ action: 'auth.cli_handoff', metadata: { client: '<b>edge</b>' } })).toBe(neutral);
    for (const entry of [http('POST', '/auth/cli-handoff'), { action: 'auth.cli_handoff' } as AuditLogEntry]) {
      expect(describeAuditEntry(entry)).not.toMatch(/command line|cli handoff/i);
    }
  });

  it('humanises an action it does not know', () => {
    expect(describeAuditEntry({ action: 'selfmon.gap.detected' })).toBe('Selfmon gap detected');
    expect(humanizeAction('some_new.thing')).toBe('Some new thing');
    expect(humanizeAction('')).toBe('Unknown action');
  });
});

describe('sentences', () => {
  it('carry no em or en dash and no raw verb for the ones it knows', () => {
    const entries = [
      http('POST', `/o/acme/incidents/${INCIDENT}/events`),
      http('POST', '/auth/login'),
      http('POST', `/o/acme/incidents/${INCIDENT}/edge/join`),
      http('POST', `/o/acme/incidents/${INCIDENT}/voice/token`),
      { action: 'audit.exported' } as AuditLogEntry,
    ];
    for (const entry of entries) {
      const sentence = describeAuditEntry(entry);
      expect(sentence).not.toMatch(DASHES);
      expect(sentence).not.toMatch(/\b(POST|PUT|PATCH|DELETE)\b/);
      expect(sentence).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
    }
  });
});

describe('auditPathOf and auditRawLabel', () => {
  it('drops the origin, the query and the organization prefix', () => {
    expect(auditPathOf('/o/acme/incidents/x/events?y=1')).toBe('/incidents/x/events');
    expect(auditPathOf('https://api.example.com/o/acme/guest-join')).toBe('/guest-join');
    expect(auditPathOf(undefined)).toBe('');
  });

  it('keeps the exact request for the tooltip', () => {
    expect(auditRawLabel(http('POST', `/o/acme/incidents/${INCIDENT}/events`))).toBe(`POST /incidents/${INCIDENT}/events`);
    expect(auditRawLabel({ action: 'signal.invoke', targetType: 'signal', targetId: 'cloudwatch:listMetrics' })).toBe(
      'signal.invoke signal cloudwatch:listMetrics',
    );
    expect(auditRawLabel({ action: 'audit.exported' })).toBe('audit.exported');
  });
});

describe('sourceLabel', () => {
  it('knows the common sources and capitalises the rest', () => {
    expect(sourceLabel('cloudwatch')).toBe('CloudWatch');
    expect(sourceLabel('DATADOG')).toBe('Datadog');
    expect(sourceLabel('acmecorp')).toBe('Acmecorp');
  });
});

describe('whoLabel', () => {
  it('prefers a display name', () => {
    expect(whoLabel({ actorType: 'human', actorId: 'u1', actorDisplayName: 'Ada Example' })).toBe('Ada Example');
  });

  it('marks an agent', () => {
    expect(whoLabel({ actorType: 'agent', actorId: 'ai-1', actorDisplayName: 'Beacon' })).toBe('Beacon (agent)');
    expect(whoLabel({ actorType: 'agent', actorId: 'ai-1' })).toBe('An agent');
  });

  it('never shows a raw id', () => {
    expect(whoLabel({ actorType: 'human', actorId: '3f2b1c9e-0000-0000-0000-000000000000' })).toBe('Someone');
    expect(whoLabel({ actorType: 'human', actorId: 'anonymous' })).toBe('Someone not signed in');
    expect(whoLabel({ actorType: 'human' })).toBe('Someone not signed in');
    expect(whoLabel({ actorType: 'system', actorId: 'sweeper' })).toBe('Landfall');
  });
});

describe('relativeWhen', () => {
  const NOW = Date.parse('2026-10-18T12:00:00.000Z');
  const ago = (ms: number): string => new Date(NOW - ms).toISOString();

  it('counts up from just now to days', () => {
    expect(relativeWhen(ago(10_000), NOW)).toBe('Just now');
    expect(relativeWhen(ago(5 * 60_000), NOW)).toBe('5 min ago');
    expect(relativeWhen(ago(3 * 3_600_000), NOW)).toBe('3 h ago');
    expect(relativeWhen(ago(2 * 86_400_000), NOW)).toBe('2 d ago');
  });

  it('gives a date after a week', () => {
    expect(relativeWhen(ago(10 * 86_400_000), NOW)).toBe(new Date(NOW - 10 * 86_400_000).toLocaleDateString());
  });

  it('treats a time in the future as just now', () => {
    expect(relativeWhen(new Date(NOW + 60_000).toISOString(), NOW)).toBe('Just now');
  });

  it('is empty when there is nothing to show', () => {
    expect(relativeWhen(undefined, NOW)).toBe('');
    expect(relativeWhen('not a date', NOW)).toBe('');
  });
});
