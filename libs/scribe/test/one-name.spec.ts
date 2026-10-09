// one-name.spec.ts: 2026-09-28 readable record, review fix.
//
// The server names one member two ways. `chat.message` and the human-only
// events (`status.changed`, `remediation.applied-externally`, `chat.reaction`)
// are stamped with `displayName || email`, the FULL address
// (apps/core-api/src/incidents/incidents.service.ts, `appendEvent`), while an
// edge join, contribution, claim or vote carries `displayName || the email's
// local part` (edge.service.ts, participant-actor.service.ts). For a member
// with no profile name the record read "dana (Claude Code) shared a finding",
// then "dana@acme.com (Claude Code) corroborated a finding", then
// "dana@acme.com marked the incident resolved", and the exported file shared
// into the room said the same. These specs pin one name for one person, in the
// draft (which the page prints field for field) and in the export.
//
// The draft this room folds to is also checked in as
// `fixtures/one-name-record.json`, which the page's own spec
// (libs/org-ui/src/pages/PostmortemPage.test.tsx) renders: the page cannot run
// the fold (`@landfall/scribe` is a type-only dependency of the browser
// packages), so the fixture is how the page is tested against what the fold
// really produces. The last spec below fails when the two drift; regenerate
// with `UPDATE_SCRIBE_FIXTURES=1 pnpm exec jest --config libs/scribe/jest.config.ts one-name`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  actorLine,
  buildPostmortem,
  readerName,
  renderPostmortemMarkdown,
  type PostmortemDraft,
  type ScribeEvent,
} from '../src';
import { admittedEvent, positionEvent, stagedEvent } from '@landfall/vetting';

const INC = '3f2a1c94-7b0e-4d55-9a61-8e2c4f0b7d13';
const T0 = Date.parse('2026-07-23T10:00:00Z');
const iso = (seq: number) => new Date(T0 + seq * 60_000).toISOString();
function ev(type: string, payload: Record<string, unknown>, seq: number, extra: Partial<ScribeEvent> = {}): ScribeEvent {
  return { seq, type, occurredAt: iso(seq), payload, ...extra };
}
const wrap = (b: { type: string; payload: Record<string, unknown> }, seq: number): ScribeEvent => ({
  seq,
  type: b.type,
  payload: b.payload,
});

const DANA_ID = '6a1e0c52-1f7b-4c1d-9d0e-2b8f3a4c5d6e';
const LEE_ID = '9b2f1d63-2a8c-4d2e-8e1f-3c9a4b5d6e7f';
/** Dana has no profile display name: the server falls back to her email. */
const DANA_EMAIL = 'dana@acme.com';
/** What an edge join/contribution carries for her: the email's local part. */
const DANA_LOCAL = 'dana';
const danaEdge = {
  humanActorId: DANA_ID,
  agentInstanceId: 'a1',
  displayName: DANA_LOCAL,
  kind: 'member',
  edgeAgentLabel: 'Claude Code',
};
/** Her agent as `EdgeService.resolveAgentActor` records it: her name, its label. */
const danaAgent = { ...danaEdge, kind: 'agent' as const };
const lee = { humanActorId: LEE_ID, agentInstanceId: '', displayName: 'Lee SRE', kind: 'member' as const };
/** A human-only append: the server stamps `displayName || email`. */
const byDana: Partial<ScribeEvent> = { actorType: 'human', actorId: DANA_ID };

/** Her chat message comes FIRST, so its stamp is the first name the fold's
 * name index sees for her (first name wins), exactly the reviewer's probe. */
function oneNameRoom(): ScribeEvent[] {
  return [
    ev('chat.message', { text: 'looking at the origin pool', displayName: DANA_EMAIL }, 1, byDana),
    ev('edge.participant.joined', { ...danaEdge }, 2),
    ev('edge.finding', { ...danaEdge, text: 'origin pool unhealthy' }, 3),
    wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy', actor: danaAgent }, iso(4)), 4),
    wrap(stagedEvent({ claimClass: 'observation', statement: 'p99 at 4s', actor: lee }, iso(5)), 5),
    wrap(positionEvent({ claimSeq: 4, position: 'corroborate', actor: lee }, iso(6)), 6),
    wrap(positionEvent({ claimSeq: 5, position: 'corroborate', actor: danaAgent }, iso(6)), 7),
    // derived bar-met admissions record no actor: "admitted by" is the vouchers
    wrap(admittedEvent({ claimSeq: 4, trigger: 'bar-met' }, iso(8)), 8),
    wrap(admittedEvent({ claimSeq: 5, trigger: 'bar-met' }, iso(9)), 9),
    ev('edge.widget', { ...danaEdge, widgetType: 'stat', title: 'origin pool size', data: { value: 0 } }, 10),
    ev(
      'artifact.shared',
      { ...danaEdge, artifactId: 'art-1', filename: 'origin.log', contentType: 'text/plain', sizeBytes: 10, sha256: 'x', storageKey: 'k' },
      11,
    ),
    ev('remediation.proposed', { remediationId: 'rem-1', description: 'roll back origin deploy' }, 12),
    ev('remediation.applied-externally', { remediationId: 'rem-1', displayName: DANA_EMAIL, note: 'via the deploy CLI' }, 13, byDana),
    ev('chat.reaction', { kind: 'pin', targetSeq: 1, displayName: DANA_EMAIL }, 14, byDana),
    ev('voice.segment', { speaker: DANA_EMAIL, startMs: 0, endMs: 2000, text: 'the pool is empty', lang: 'en' }, 15),
    ev('status.changed', { status: 'resolved', displayName: DANA_EMAIL, note: 'pool size restored' }, 16, byDana),
  ];
}

const FIXTURE = resolve(__dirname, 'fixtures/one-name-record.json');

describe('readerName', () => {
  it('reads a bare email as its local part, as the war room does', () => {
    expect(readerName('dana@acme.com')).toBe('dana');
    expect(readerName('  dana.ops+oncall@acme.com ')).toBe('dana.ops+oncall');
  });

  it('leaves a name alone, including one with an @ and a space in it', () => {
    expect(readerName('Dana Ops')).toBe('Dana Ops');
    expect(readerName('Dana @ Ops')).toBe('Dana @ Ops');
    expect(readerName('@dana')).toBe('@dana');
    expect(readerName('  Lee SRE ')).toBe('Lee SRE');
  });

  it('is empty for nothing', () => {
    expect(readerName(undefined)).toBe('');
    expect(readerName(null)).toBe('');
    expect(readerName(42)).toBe('');
    expect(readerName('   ')).toBe('');
  });
});

describe('readable record: one person, one name', () => {
  const draft = (): PostmortemDraft => buildPostmortem(INC, oneNameRoom(), 'Acme 42');

  it('names her the same on every timeline row, whichever event stamped the name', () => {
    const rows = draft().timeline;
    const danaRows = rows.filter((t) =>
      [
        'edge-finding',
        'claim-corroborated',
        'edge-widget',
        'artifact-shared',
        'remediation-applied-externally',
        'status-changed',
      ].includes(t.kind),
    );
    // her own rows, and her agent's vote on Lee's finding
    expect(danaRows.map((t) => actorLine(t))).toEqual([
      'dana (Claude Code)', // shared a finding
      'Lee SRE', // corroborated her finding
      'dana (Claude Code)', // her agent corroborated Lee's
      'dana (Claude Code)', // built a widget
      'dana (Claude Code)', // shared a file
      'dana', // recorded the suggestion as applied
      'dana', // marked the incident resolved
    ]);
    expect(rows.find((t) => t.kind === 'status-changed')).toMatchObject({
      actorName: DANA_LOCAL,
      description: 'marked the incident resolved',
    });
  });

  it('names her the same in every other section the page prints', () => {
    const d = draft();
    expect(d.establishedFindings.map((f) => [f.statement, f.by, f.admittedBy])).toEqual([
      ['origin pool unhealthy', 'dana (Claude Code)', ['Lee SRE']],
      ['p99 at 4s', 'Lee SRE', ['dana (Claude Code)']],
    ]);
    expect(d.widgets).toEqual([expect.objectContaining({ title: 'origin pool size', builtBy: DANA_LOCAL })]);
    expect(d.participants.map((p) => p.displayName)).toEqual([DANA_LOCAL]);
    expect(d.remediations).toEqual([expect.objectContaining({ remediationId: 'rem-1', appliedBy: DANA_LOCAL })]);
    expect(d.pinned?.entries).toEqual([
      expect.objectContaining({ text: 'looking at the origin pool', author: DANA_LOCAL, pinnedBy: DANA_LOCAL }),
    ]);
    expect(d.voice?.speakers.map((s) => s.speaker)).toEqual([DANA_LOCAL]);
    expect(d.voice?.digest).toEqual(['[0:00] dana: the pool is empty']);
  });

  it('never prints her email address anywhere in the draft', () => {
    expect(JSON.stringify(draft())).not.toContain('@acme.com');
  });

  it('never prints her email address anywhere in the exported file, and names her as the page does', () => {
    const content = renderPostmortemMarkdown(draft()).content;
    expect(content).not.toContain('@acme.com');
    expect(content).toContain('| 2026-07-23 10:03 UTC | dana (Claude Code) | shared a finding: origin pool unhealthy |');
    expect(content).toContain('| 2026-07-23 10:06 UTC | dana (Claude Code) | corroborated a finding: p99 at 4s |');
    expect(content).toContain('| 2026-07-23 10:16 UTC | dana | marked the incident resolved: pool size restored |');
    expect(content).toContain('- "p99 at 4s" (Observation), by Lee SRE; admitted by dana (Claude Code) at 2026-07-23 10:09 UTC');
    expect(content).toContain('- **dana** (member) via Claude Code');
    expect(content).toContain('- origin pool size, built by dana (Claude Code)');
  });

  it('whatever order the events arrive in', () => {
    expect(buildPostmortem(INC, [...oneNameRoom()].reverse(), 'Acme 42').timeline).toEqual(draft().timeline);
  });

  it("keeps the on-call roster's engaged match on the names the timeline carried", () => {
    // A participant whose edge event carried a full email still matches the
    // responder with that email, though the record prints the local part.
    const d = buildPostmortem(INC, [
      ev(
        'oncall.resolved',
        {
          outcome: 'resolved',
          responders: [
            { responderId: 'PUSER1', displayName: 'Dana Ops', email: DANA_EMAIL, role: 'primary' },
            { responderId: 'PUSER2', displayName: 'lee@acme.com', role: 'secondary' },
          ],
        },
        1,
      ),
      ev('edge.finding', { humanActorId: DANA_ID, agentInstanceId: 'a1', displayName: DANA_EMAIL, text: 'origin 5xx' }, 2),
    ]);
    expect(d.participants.map((p) => p.displayName)).toEqual([DANA_LOCAL]);
    expect(d.onCall?.responders).toEqual([
      expect.objectContaining({ responderId: 'PUSER1', displayName: 'Dana Ops', engaged: true }),
      expect.objectContaining({ responderId: 'PUSER2', displayName: 'lee', engaged: false }),
    ]);
  });

  it('is the draft the page spec renders (fixtures/one-name-record.json)', () => {
    const current = JSON.parse(JSON.stringify(draft())) as unknown;
    if (process.env['UPDATE_SCRIBE_FIXTURES'] === '1') {
      mkdirSync(dirname(FIXTURE), { recursive: true });
      writeFileSync(FIXTURE, `${JSON.stringify(current, null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(FIXTURE, 'utf8'))).toEqual(current);
  });
});
