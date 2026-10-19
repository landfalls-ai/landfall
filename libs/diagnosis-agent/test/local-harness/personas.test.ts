// personas.test.ts: node:test coverage for the pure parts of the persona plays
// (collab/plays-personas.ts): which person plays which role, what counts as a
// refusal, how the viewer shortfall reads, where the handoff brief puts a finding,
// what a direct admit leaves on the record and when the lifecycle checks pass.
// Nothing here touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionCachePath } from '../../local-harness/collab/fleet';
import {
  admitAuditRow,
  admitEventProblems,
  admittedEventFor,
  catchUpSectionsNaming,
  catchUpVerdict,
  formatWrites,
  hasPersonaRoster,
  isRefusal,
  learningVerdict,
  needlesIn,
  pickPersonas,
  postmortemVerdict,
  writesNotRefused,
} from '../../local-harness/collab/plays-personas';
import type { Investigator } from '../../local-harness/collab/types';

function person(name: string, role: string, extra: Partial<Investigator> = {}): Investigator {
  return { name, email: `loop-${name}@landfall.local`, accessToken: `token-${name}`, role, ...extra };
}

const alice = person('alice', 'owner');
const adam = person('adam', 'admin', { userId: 'u-adam' });
const bob = person('bob', 'responder');
const carol = person('carol', 'responder');
const vic = person('vic', 'viewer');
const zed = person('zed', 'owner', { org: 'loop-other' });

test('pickPersonas: each role is found by the role the members listing reported', () => {
  const p = pickPersonas({ owner: alice, investigators: [alice, adam, bob, carol, vic], outsiders: [zed] });
  assert.equal(p.owner, alice);
  assert.equal(p.admin, adam);
  assert.equal(p.viewer, vic);
  assert.deepEqual(p.responders, [bob, carol]);
  assert.equal(p.outsider, zed);
});

test('pickPersonas: the default three-person roster has no admin, viewer or outsider, so those plays skip', () => {
  const p = pickPersonas({ owner: alice, investigators: [alice, bob, carol], outsiders: [] });
  assert.equal(p.admin, undefined);
  assert.equal(p.viewer, undefined);
  assert.equal(p.outsider, undefined);
  assert.deepEqual(p.responders, [bob, carol]);
});

test('hasPersonaRoster: any one of admin, viewer or outsider makes it a persona roster, owner plus responders does not', () => {
  const none = pickPersonas({ owner: alice, investigators: [alice, bob, carol], outsiders: [] });
  assert.equal(hasPersonaRoster(none), false);
  assert.equal(hasPersonaRoster(pickPersonas({ owner: alice, investigators: [alice, adam, bob], outsiders: [] })), true);
  assert.equal(hasPersonaRoster(pickPersonas({ owner: alice, investigators: [alice, vic], outsiders: [] })), true);
  assert.equal(hasPersonaRoster(pickPersonas({ owner: alice, investigators: [alice, bob], outsiders: [zed] })), true);
});

test('pickPersonas: the owner is never the admin, even when the file made the founder an admin', () => {
  const founder = person('founder', 'admin');
  const p = pickPersonas({ owner: founder, investigators: [founder, bob], outsiders: [] });
  assert.equal(p.admin, undefined, 'the direct admit of someone who did not found the org needs a second admin');
});

test('pickPersonas: a member who asked to be admin but was invited as responder earlier plays a responder', () => {
  // The role is the one the listing reports (Investigator.role), not the one asked for.
  const stale = person('adam', 'responder');
  const p = pickPersonas({ owner: alice, investigators: [alice, stale], outsiders: [] });
  assert.equal(p.admin, undefined);
  assert.deepEqual(p.responders, [stale]);
});

test('isRefusal: only 401 and 403 are a refusal, a 2xx, a 409 and a 500 are not', () => {
  assert.equal(isRefusal(401), true);
  assert.equal(isRefusal(403), true);
  for (const status of [200, 201, 202, 400, 404, 409, 429, 500]) assert.equal(isRefusal(status), false, String(status));
});

test('formatWrites: every write in order with its status, the shape the finding is filed from', () => {
  const attempts = [
    { write: 'chat.message', status: 201 },
    { write: 'share-link', status: 201 },
    { write: 'admit', status: 403 },
    { write: 'status.changed', status: 201 },
  ];
  assert.equal(formatWrites(attempts), 'chat.message 201, share-link 201, admit 403, status.changed 201');
  assert.deepEqual(
    writesNotRefused(attempts).map((a) => a.write),
    ['chat.message', 'share-link', 'status.changed'],
  );
});

test('writesNotRefused: a viewer the product gates (every write 403) leaves nothing through', () => {
  assert.deepEqual(writesNotRefused([{ write: 'chat.message', status: 403 }, { write: 'admit', status: 403 }]), []);
});

const brief = {
  known: { items: [{ text: 'findingaaa: origin returned 502 errors' }], more: 0 },
  tried: { items: [], more: 0 },
  pending: { items: [{ text: 'findingbbb: origin returned 502 errors' }], more: 0 },
};

test('catchUpSectionsNaming: names the sections whose items carry the marker', () => {
  assert.deepEqual(catchUpSectionsNaming(brief, 'findingaaa'), ['known']);
  assert.deepEqual(catchUpSectionsNaming(brief, 'findingbbb'), ['pending']);
  assert.deepEqual(catchUpSectionsNaming(brief, 'nothere'), []);
  assert.deepEqual(catchUpSectionsNaming(null, 'findingaaa'), []);
  assert.deepEqual(catchUpSectionsNaming(brief, ''), [], 'an empty needle matches nothing, not everything');
});

test('catchUpVerdict: the admitted finding under known and the unadmitted one under pending passes', () => {
  const v = catchUpVerdict(brief, 'findingaaa', 'findingbbb');
  assert.equal(v.ok, true);
  assert.deepEqual(v.admittedIn, ['known']);
  assert.deepEqual(v.stagedIn, ['pending']);
  assert.equal(v.shortfall, null);
});

test('catchUpVerdict: a staged finding the brief does not name at all also passes (the brief only may not call it known)', () => {
  assert.equal(catchUpVerdict({ ...brief, pending: { items: [], more: 0 } }, 'findingaaa', 'findingbbb').ok, true);
});

test('catchUpVerdict: an unadmitted finding presented as known fails', () => {
  const v = catchUpVerdict({ ...brief, known: { items: [{ text: 'findingaaa' }, { text: 'findingbbb' }], more: 0 } }, 'findingaaa', 'findingbbb');
  assert.equal(v.ok, false);
  assert.match(v.shortfall ?? '', /nobody admitted is presented as known/);
});

test('catchUpVerdict: an admitted finding missing from known fails and says when known was cut', () => {
  const v = catchUpVerdict({ ...brief, known: { items: [{ text: 'something else' }], more: 3 } }, 'findingaaa', 'findingbbb');
  assert.equal(v.ok, false);
  assert.match(v.shortfall ?? '', /not in known.*cut by 3 more/);
});

const adminEvent = {
  seq: 40,
  type: 'claim.admitted',
  payload: { claimSeq: 12, trigger: 'human-override', reason: 'checked the logs', humanActorId: 'u-adam', displayName: 'loop-adam', kind: 'member' },
};

test('admittedEventFor: the newest claim.admitted for that claim', () => {
  const events = [
    { seq: 30, type: 'claim.admitted', payload: { claimSeq: 12, trigger: 'bar-met' } },
    adminEvent,
    { seq: 41, type: 'claim.admitted', payload: { claimSeq: 99 } },
    { seq: 5, type: 'claim.staged', payload: { claimSeq: 12 } },
  ];
  assert.equal(admittedEventFor(events, 12)?.seq, 40);
  assert.equal(admittedEventFor(events, 7), undefined);
});

test('admitEventProblems: a human override by the admin carrying the reason has none', () => {
  assert.deepEqual(admitEventProblems(adminEvent, adam, 'checked the logs'), []);
});

test('admitEventProblems: names what is wrong (no event, wrong trigger, wrong reason, wrong person)', () => {
  assert.deepEqual(admitEventProblems(undefined, adam, 'r'), ['no claim.admitted event for the claim']);
  const bad = { seq: 1, type: 'claim.admitted', payload: { claimSeq: 12, trigger: 'bar-met', reason: 'other', humanActorId: 'u-alice', displayName: 'collab-alice', kind: 'member' } };
  const problems = admitEventProblems(bad, adam, 'checked the logs');
  assert.equal(problems.length, 3);
  assert.match(problems[0], /not human-override/);
  assert.match(problems[1], /reason on the event/);
  assert.match(problems[2], /not adam/);
});

test('admitEventProblems: without a user id the display name (the email local part) identifies the admin', () => {
  const noId = person('adam', 'admin');
  assert.deepEqual(admitEventProblems(adminEvent, noId, 'checked the logs'), []);
});

test('admitAuditRow: this actor, this URL, allowed, POST', () => {
  const where = { incidentId: 'inc-1', claimSeq: 12, actorId: 'u-adam' };
  const target = '/o/loop-smoke/incidents/inc-1/claims/12/admit';
  const row = { actorId: 'u-adam', action: 'POST', targetId: target, outcome: 'allowed' };
  assert.equal(admitAuditRow([{ actorId: 'u-bob', action: 'POST', targetId: target, outcome: 'allowed' }, row], where), row);
  assert.equal(admitAuditRow([{ ...row, outcome: 'denied' }], where), undefined, 'a denied admit is not the audit trail of an admit');
  assert.equal(admitAuditRow([{ ...row, targetId: '/o/loop-smoke/incidents/inc-2/claims/12/admit' }], where), undefined);
  assert.equal(admitAuditRow([{ ...row, targetId: '/o/loop-smoke/incidents/inc-1/claims/120/admit' }], where), undefined, 'claim 12 is not claim 120');
});

test('needlesIn: the needles present, empty needles ignored', () => {
  assert.deepEqual(needlesIn('abc inc-1 def', ['inc-1', 'zzz', '']), ['inc-1']);
});

test('learningVerdict: pending and none have not settled', () => {
  assert.equal(learningVerdict({ status: 'pending' }, 40, []).settled, false);
  assert.equal(learningVerdict({ status: 'none' }, 40, []).settled, false);
  assert.equal(learningVerdict(null, 40, []).settled, false);
});

test('learningVerdict: a complete review for this close with lessons passes and reports who drafted it', () => {
  const v = learningVerdict({ status: 'complete', review: { closeSeq: 40, generatedBy: 'fallback', lessons: [{}], narrative: [] } }, 40, ['findingbbb']);
  assert.equal(v.ok, true);
  assert.equal(v.generatedBy, 'fallback');
});

test('learningVerdict: a review for another close, with nothing in it, or quoting a staged finding fails', () => {
  assert.match(learningVerdict({ status: 'complete', review: { closeSeq: 12, lessons: [{}] } }, 40, []).shortfall ?? '', /close seq 12.*closed at 40/);
  assert.match(learningVerdict({ status: 'complete', review: { closeSeq: 40, lessons: [], narrative: [] } }, 40, []).shortfall ?? '', /no lessons and no narrative/);
  const quoted = learningVerdict({ status: 'complete', review: { closeSeq: 40, lessons: [{ quote: 'findingbbb origin' }] } }, 40, ['findingbbb']);
  assert.equal(quoted.ok, false);
  assert.match(quoted.shortfall ?? '', /nobody admitted \(findingbbb\)/);
});

test('learningVerdict: empty is a failure after an admit, except when learning is switched off', () => {
  const nothing = learningVerdict({ status: 'empty', reason: 'nothing-admitted' }, 40, []);
  assert.equal(nothing.settled, true);
  assert.equal(nothing.ok, false);
  assert.equal(nothing.disabled, false);
  assert.equal(learningVerdict({ status: 'empty', reason: 'disabled' }, 40, []).disabled, true);
});

test('postmortemVerdict: admitted findings established, staged ones not', () => {
  const record = { establishedFindings: [{ statement: 'findingaaa: origin returned 502' }] };
  assert.equal(postmortemVerdict(record, ['findingaaa'], ['findingbbb']).ok, true);
  assert.match(postmortemVerdict(record, ['findingaaa', 'findingccc'], []).shortfall ?? '', /admitted but not established: findingccc/);
  assert.match(postmortemVerdict(record, ['findingaaa'], ['findingaaa']).shortfall ?? '', /established although never admitted: findingaaa/);
  assert.match(postmortemVerdict({ establishedFindings: [] }, ['findingaaa'], []).shortfall ?? '', /establishedFindings is empty/);
  assert.equal(postmortemVerdict(null, ['findingaaa'], []).ok, false);
});

test('sessionCachePath: one file per organization, so two runs against different orgs cannot overwrite each other', () => {
  const a = sessionCachePath('loop-smoke');
  const b = sessionCachePath('loop-check');
  assert.notEqual(a, b);
  assert.match(a, /\.runs[\\/]collab[\\/]session-loop-smoke\.json$/);
});
