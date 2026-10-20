// fleet.test.ts: node:test coverage for the collaboration harness's people: how
// a users file is read (roles, a second org, an optional password), how
// `--users` narrows it, and how `--end` is parsed. Pure: nothing here touches
// the network, MailHog or core-api.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jwtSubject, parseUsersFile, pickUsers, sessionCachePath, USER_ROLES } from '../../local-harness/collab/fleet';
import { END_MODES, parseEndMode } from '../../local-harness/collab/types';

const PERSONAS = join(__dirname, '..', '..', 'local-harness', 'personas.json');

test('parseUsersFile: the legacy shape (email, password, name) still reads, first entry owner, the rest responders', () => {
  const specs = parseUsersFile(
    [
      { email: 'a@example.test', password: 'pw-a', name: 'alice' },
      { email: 'b@example.test', password: 'pw-b' },
    ],
    'users.json',
  );
  assert.deepEqual(
    specs.map((s) => [s.name, s.role, s.password, s.derivedPassword, s.org]),
    [
      ['alice', 'owner', 'pw-a', false, undefined],
      ['b', 'responder', 'pw-b', false, undefined],
    ],
  );
});

test('parseUsersFile: a missing password is derived from the name (or the email local part) and marked derived', () => {
  const [owner, member] = parseUsersFile([{ email: 'collab-alice@landfall.local', name: 'alice' }, { email: 'loop-vic@landfall.local' }], 'users.json');
  assert.equal(owner.password, 'collab-harness-alice-throwaway-2026');
  assert.equal(owner.derivedPassword, true);
  assert.equal(member.name, 'loop-vic');
  assert.equal(member.password, 'collab-harness-loop-vic-throwaway-2026');
});

test('parseUsersFile: every seeded role is accepted, and an entry with org is the owner of that org', () => {
  const specs = parseUsersFile(
    [
      { email: 'o@x.test', name: 'o', role: 'owner' },
      { email: 'a@x.test', name: 'a', role: 'admin' },
      { email: 'r@x.test', name: 'r', role: 'responder' },
      { email: 'v@x.test', name: 'v', role: 'viewer' },
      { email: 'b@x.test', name: 'b', role: 'billing_admin' },
      { email: 'z@x.test', name: 'z', org: 'other-org' },
    ],
    'users.json',
  );
  assert.deepEqual(specs.map((s) => s.role), ['owner', 'admin', 'responder', 'viewer', 'billing_admin', 'owner']);
  assert.deepEqual(specs.map((s) => s.org), [undefined, undefined, undefined, undefined, undefined, 'other-org']);
  assert.deepEqual([...USER_ROLES].sort(), ['admin', 'billing_admin', 'owner', 'responder', 'viewer']);
});

test('parseUsersFile: the first entry may be an admin, but not a responder or a viewer', () => {
  assert.equal(parseUsersFile([{ email: 'a@x.test', role: 'admin' }], 'f')[0].role, 'admin');
  assert.throws(() => parseUsersFile([{ email: 'a@x.test', role: 'responder' }], 'f'), /f\[0\].*must own or admin/);
  assert.throws(() => parseUsersFile([{ email: 'a@x.test', role: 'viewer' }], 'f'), /f\[0\].*must own or admin/);
});

test('parseUsersFile: a role outside the seeded set is rejected with the allowed list', () => {
  assert.throws(
    () => parseUsersFile([{ email: 'a@x.test' }, { email: 'b@x.test', role: 'commander' }], 'f'),
    (err: Error) => /f\[1\]/.test(err.message) && /role must be one of/.test(err.message) && /"commander"/.test(err.message) && /billing_admin/.test(err.message),
  );
  assert.throws(() => parseUsersFile([{ email: 'a@x.test' }, { email: 'b@x.test', role: 'Admin' }], 'f'), /role must be one of/);
});

test('parseUsersFile: org must be a valid slug, must belong to an owner, and cannot be on the first entry', () => {
  assert.throws(() => parseUsersFile([{ email: 'a@x.test' }, { email: 'z@x.test', org: 'Not A Slug' }], 'f'), /org "Not A Slug" is not a valid organization slug/);
  assert.throws(() => parseUsersFile([{ email: 'a@x.test' }, { email: 'z@x.test', org: 'ok-org', role: 'viewer' }], 'f'), /f\[1\].*role must be owner/);
  assert.throws(() => parseUsersFile([{ email: 'a@x.test', org: 'ok-org' }], 'f'), /f\[0\].*cannot name a second org/);
});

test('parseUsersFile: a file that is not a non-empty array of objects with an email is rejected', () => {
  assert.throws(() => parseUsersFile([], 'f'), /non-empty JSON array/);
  assert.throws(() => parseUsersFile({ users: [] }, 'f'), /non-empty JSON array/);
  assert.throws(() => parseUsersFile(['a@x.test'], 'f'), /f\[0\]: expected an object/);
  assert.throws(() => parseUsersFile([{ name: 'alice' }], 'f'), /f\[0\]: email is required/);
  assert.throws(() => parseUsersFile([{ email: 'not-an-email' }], 'f'), /f\[0\]: email is required/);
  assert.throws(() => parseUsersFile([{ email: 'a@x.test', password: '' }], 'f'), /password must be a non-empty string/);
});

test('parseUsersFile: a repeated email, name or org is rejected, since each names a directory, a label or a tenant', () => {
  assert.throws(() => parseUsersFile([{ email: 'a@x.test' }, { email: 'A@x.test', name: 'other' }], 'f'), /f\[1\]: email "a@x.test" repeats entry 0/);
  assert.throws(() => parseUsersFile([{ email: 'a@x.test', name: 'same' }, { email: 'b@x.test', name: 'same' }], 'f'), /f\[1\]: name "same" repeats entry 0/);
  assert.throws(
    () => parseUsersFile([{ email: 'a@x.test' }, { email: 'b@x.test', org: 'o-1' }, { email: 'c@x.test', org: 'o-1' }], 'f'),
    /f\[2\]: org "o-1" repeats entry 1/,
  );
});

test('personas.json: owner, admin, two responders, a viewer and the owner of a second org, with no secret in it', () => {
  const raw = readFileSync(PERSONAS, 'utf8');
  assert.doesNotMatch(raw, /password/i);
  const specs = parseUsersFile(JSON.parse(raw) as unknown, PERSONAS);
  assert.deepEqual(
    specs.map((s) => [s.name, s.role, s.org]),
    [
      ['alice', 'owner', undefined],
      ['adam', 'admin', undefined],
      ['bob', 'responder', undefined],
      ['carol', 'responder', undefined],
      ['vic', 'viewer', undefined],
      ['zed', 'owner', 'loop-other'],
    ],
  );
  assert.ok(specs.every((s) => s.derivedPassword));
  assert.equal(specs.find((s) => s.name === 'alice')!.password, 'collab-harness-alice-throwaway-2026');
});

test('pickUsers: no count takes the whole file, a count takes the first N, too few entries is an error', () => {
  const specs = parseUsersFile([{ email: 'a@x.test' }, { email: 'b@x.test' }, { email: 'c@x.test' }, { email: 'd@x.test' }], 'f');
  assert.equal(pickUsers(specs, undefined, 'f').length, 4);
  assert.deepEqual(pickUsers(specs, 2, 'f').map((s) => s.name), ['a', 'b']);
  assert.throws(() => pickUsers(specs, 5, 'users.json'), /--users=5 but users.json lists only 4 user\(s\)/);
});

test('parseEndMode: archive unless told otherwise, the fallback only when the flag is absent, anything else is rejected', () => {
  assert.deepEqual([...END_MODES], ['resolve', 'archive', 'keep']);
  assert.equal(parseEndMode(undefined, 'archive'), 'archive');
  assert.equal(parseEndMode(undefined, 'keep'), 'keep');
  for (const mode of END_MODES) assert.equal(parseEndMode(mode, 'archive'), mode);
  assert.throws(() => parseEndMode('resolved', 'archive'), /--end must be one of resolve, archive, keep, got "resolved"/);
  assert.throws(() => parseEndMode('', 'archive'), /--end must be one of/);
  assert.throws(() => parseEndMode('ARCHIVE', 'archive'), /--end must be one of/);
});

test('sessionCachePath: one file per organization, so two runs against different orgs cannot overwrite each other', () => {
  const a = sessionCachePath('loop-smoke');
  const b = sessionCachePath('loop-check');
  assert.notEqual(a, b);
  assert.match(a, /\.runs[\\/]collab[\\/]session-loop-smoke\.json$/);
});

test('jwtSubject: the user id in a session token\'s payload, whatever the member\'s display name is', () => {
  const token = (claims: unknown): string => `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  assert.equal(jwtSubject(token({ sub: 'u-1234', email: 'collab-bob@landfall.local' })), 'u-1234');
  assert.equal(jwtSubject(token({ email: 'collab-bob@landfall.local' })), undefined, 'no sub');
  assert.equal(jwtSubject(token({ sub: 42 })), undefined, 'a sub that is not a string');
  assert.equal(jwtSubject(token({ sub: '' })), undefined);
  assert.equal(jwtSubject('token-alice'), undefined, 'not a JWT at all');
  assert.equal(jwtSubject('a.%%%.c'), undefined, 'a payload that is not JSON');
});
