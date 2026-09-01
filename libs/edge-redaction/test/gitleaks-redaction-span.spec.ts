// gitleaks-redaction-span.spec.ts — WHICH SPAN of a matched rule gets removed.
//
// `redaction.spec.ts` asserts that the detectors FIRE. This file asserts the
// half that is quieter and was wrong: that when one fires, the whole credential
// goes — not a fragment of it, with the rest published under a `redacted: true`
// banner.
//
// THE DEFECT THIS FILE EXISTS FOR. `GITLEAKS_REDACTORS` used to default to
// capture group 1 when a rule declared no `secretGroup`. For the ~152 rules
// whose single group IS the secret that happens to be right; for a rule whose
// groups are alternation branches or repetitions it is not, and the corpus has
// both:
//
//   • `jwt-base64` recognizes a base64-WRAPPED JWT by which header field it
//     carries, through ~33 mutually exclusive named branches. Group 1 is the
//     ~10-character `alg` marker, so a 224-character token lost 14 characters
//     and shipped the other 210 — from which the inner JWT, signature and all,
//     comes back verbatim by re-aligning the base64 two characters. The entry
//     still reported `redacted: true`, which made the safety signal itself a
//     false positive.
//   • `microsoft-teams-webhook`'s only group is a repeated `([a-z0-9]{4}-)`
//     fragment of a UUID: five characters out of the middle of the URL, with
//     the incoming-webhook key left in place.
//
// So the fix is not "handle jwt-base64". It is a rule about spans — absent an
// explicit `secretGroup`, the match IS the secret — and this file is written to
// hold that rule for every rule in the corpus, including ones adopted later.
import {
  GITLEAKS_REDACTORS,
  GITLEAKS_RULES,
  REDACTION_MARKER,
  redactText,
  type GitleaksRule,
  type Redactor,
} from '../src';

const BY_ID = new Map(GITLEAKS_REDACTORS.map((r) => [r.id, r]));

function redactorFor(ruleId: string): Redactor {
  const redactor = BY_ID.get(`gitleaks:${ruleId}`);
  if (!redactor) throw new Error(`no compiled redactor for corpus rule ${ruleId}`);
  return redactor;
}

/** How many capture groups a rule declares.
 *
 * The only way the language reports this: append an empty alternation branch so
 * the pattern always matches, and read the match array's length. */
function captureGroupCount(rule: GitleaksRule): number {
  try {
    const probe = new RegExp(`${rule.source}|`, rule.flags.replace('g', ''));
    return (probe.exec('')?.length ?? 1) - 1;
  } catch {
    // A source that will not compile with a trailing `|` tells us nothing about
    // its groups. The corpus-wide invariant below still covers it.
    return 0;
  }
}

function callReplacement(redactor: Redactor, ...args: string[]): string {
  if (typeof redactor.replacement !== 'function') {
    throw new Error(`${redactor.id} replaces with a template, not a function`);
  }
  return redactor.replacement(...args);
}

// ---------------------------------------------------------------------------
// The concrete case, end to end.
// ---------------------------------------------------------------------------
describe('jwt-base64 — the whole token goes, not the header field that identified it', () => {
  // A structurally real JWT with a FAKE payload and signature: HS256 header,
  // three base64url segments. Nothing here is a credential.
  const INNER_JWT =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
    'eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkxhbmRmYWxsIFJlc3BvbmRlciIsImlhdCI6MTUxNjIzOTAyMn0.' +
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const SIGNATURE = INNER_JWT.split('.')[2];
  /** The shape the rule is for: the token base64'd again, as it arrives inside
   * an env var, a `--data` blob or a config dump. Starts `ZXlK…`. */
  const WRAPPED = Buffer.from(INNER_JWT, 'utf8').toString('base64');
  const SUBJECT = `the agent posted config=${WRAPPED} to the room`;

  it('replaces the entire match, leaving only the line around it', () => {
    // `redacted: true` next to an exact output is the whole point: the entry
    // says it was cleaned AND it was. The defect satisfied the first half only.
    const out = redactText(SUBJECT, [redactorFor('jwt-base64')]);
    expect(out.value).toBe(`the agent posted config=${REDACTION_MARKER} to the room`);
    expect(out.redacted).toBe(true);
    expect(out.redactionCount).toBe(1);
    expect(out.firedRuleIds).toEqual(['gitleaks:jwt-base64']);
  });

  it('leaves no fragment long enough to be worth anything, at any offset', () => {
    // The defect left 210 of 224 characters. A single `not.toContain(WRAPPED)`
    // would have PASSED against it, because the removed 10 characters sit in
    // the middle — so the assertion has to slide.
    const out = redactText(SUBJECT).value;
    for (let i = 0; i + 20 <= WRAPPED.length; i += 1) {
      expect(out).not.toContain(WRAPPED.slice(i, i + 20));
    }
  });

  it('closes the re-alignment recovery a partial removal left open', () => {
    // This is what made the defect a leak rather than an untidiness: whatever
    // base64 survives, decoding it at each of the four alignments must not
    // hand back the token. Against the old behaviour, offset 2 returned the
    // inner JWT verbatim, signature included.
    const out = redactText(SUBJECT).value;
    for (const run of out.match(/[A-Za-z0-9+/=_-]{24,}/g) ?? []) {
      for (let offset = 0; offset < 4; offset += 1) {
        const decoded = Buffer.from(run.slice(offset), 'base64').toString('utf8');
        expect(decoded).not.toContain(SIGNATURE);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The rule, held for the WHOLE corpus — so the same defect cannot come back
// through a different rule.
// ---------------------------------------------------------------------------
describe('the span rule, over every adopted rule', () => {
  const declaresSubset = (rule: GitleaksRule) => rule.secretGroup !== undefined;

  it('removes the WHOLE match wherever the corpus declares no secretGroup', () => {
    // Probed directly at the replacement, so this covers all ~220 rules at once
    // rather than the handful a fixture table can reach. The probe is built so
    // that a group-based implementation cannot pass by accident: group 1 IS a
    // substring of the match, so returning anything other than the bare marker
    // means the implementation narrowed to a group.
    const probed = GITLEAKS_REDACTORS.filter(
      (r) => !declaresSubset(GITLEAKS_RULES.find((rule) => `gitleaks:${rule.id}` === r.id)!),
    );
    expect(probed.length).toBeGreaterThan(150);
    for (const redactor of probed) {
      expect(callReplacement(redactor, 'prefix-secret-suffix', 'secret', 'other')).toBe(
        REDACTION_MARKER,
      );
    }
  });

  it('honours a declared secretGroup in place, so its context stays readable', () => {
    const declared = GITLEAKS_RULES.filter(declaresSubset);
    // Not asserted as a fixed list of ids: the point is the behaviour, and a
    // corpus update that adds another such rule should exercise it, not fail.
    expect(declared.length).toBeGreaterThan(0);
    for (const rule of declared) {
      const group = rule.secretGroup as number;
      const args = ['prefix-secret-suffix'];
      for (let i = 1; i <= group; i += 1) args.push(i === group ? 'secret' : 'other');
      expect(callReplacement(redactorFor(rule.id), ...args)).toBe(
        `prefix-${REDACTION_MARKER}-suffix`,
      );
    }
  });

  it('falls back to the whole match when the declared group did not participate', () => {
    // An alternation branch that did not fire says nothing about where the
    // secret is, so there is nothing to narrow to.
    for (const rule of GITLEAKS_RULES.filter(declaresSubset)) {
      const group = rule.secretGroup as number;
      const missing = ['prefix-secret-suffix', ...Array<string>(group).fill('')];
      expect(callReplacement(redactorFor(rule.id), ...missing)).toBe(REDACTION_MARKER);
    }
  });

  it('falls back to the whole match when the group position is ambiguous', () => {
    // The captured text occurring twice inside the match means there is no way
    // to tell which occurrence is the credential. Picking one — what the old
    // `lastIndexOf` did — can leave the real one in place, so the whole match
    // goes instead. Fail closed, never guess.
    for (const rule of GITLEAKS_RULES.filter(declaresSubset)) {
      const group = rule.secretGroup as number;
      const args = ['secret-and-secret'];
      for (let i = 1; i <= group; i += 1) args.push(i === group ? 'secret' : 'other');
      expect(callReplacement(redactorFor(rule.id), ...args)).toBe(REDACTION_MARKER);
    }
  });
});

// ---------------------------------------------------------------------------
// And the same rule proved through real text, for every rule where the defect
// could actually bite: the ones with more than one capture group.
// ---------------------------------------------------------------------------
interface SpanFixture {
  /** The corpus rule id this exercises. */
  readonly ruleId: string;
  /** A line as it might arrive in a capture. Every value in it is FAKE. */
  readonly subject: string;
  /** The credential material. None of it may survive. */
  readonly secret: string;
  /** Context that must still be readable afterwards, where the rule declares a
   * secretGroup and can therefore keep it. */
  readonly keeps?: string;
}

const HEX = (n: number) => '0123456789abcdef'.repeat(Math.ceil(n / 16)).slice(0, n);
const WRAPPED_JWT = Buffer.from(
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
  'utf8',
).toString('base64');

const MULTI_GROUP_FIXTURES: readonly SpanFixture[] = [
  {
    ruleId: 'atlassian-api-token',
    secret: `${'b'.repeat(20)}a1b2`,
    subject: `atlassian_token = ${'b'.repeat(20)}a1b2 # rotated 2026-08-30`,
  },
  {
    ruleId: 'curl-auth-header',
    secret: 'abcdefghijklmnop12345678',
    subject: 'curl -H "Authorization: Bearer abcdefghijklmnop12345678" https://api.example.com',
  },
  {
    ruleId: 'curl-auth-user',
    secret: 'hunter2correctbattery',
    subject: 'curl -u "svcacct:hunter2correctbattery" https://api.example.com',
  },
  {
    ruleId: 'dropbox-long-lived-api-token',
    secret: `a1b2c3d4e5fAAAAAAAAAA${'z'.repeat(43)}`,
    subject: `dropbox_token = a1b2c3d4e5fAAAAAAAAAA${'z'.repeat(43)}`,
  },
  {
    ruleId: 'facebook-access-token',
    secret: `1234567890123456|${'a'.repeat(30)}`,
    subject: `the graph call used 1234567890123456|${'a'.repeat(30)} yesterday`,
  },
  {
    ruleId: 'heroku-api-key-v2',
    secret: `HRKU-AA${HEX(50)}abcdefgh`,
    subject: `deploy ran with HRKU-AA${HEX(50)}abcdefgh set`,
  },
  {
    ruleId: 'jwt-base64',
    secret: WRAPPED_JWT,
    subject: `the agent posted config=${WRAPPED_JWT} to the room`,
  },
  {
    ruleId: 'kubernetes-secret-yaml',
    secret: 'c3VwZXJzZWNyZXQ=',
    subject: 'kind: Secret\nmetadata:\n  name: db\ndata:\n  password: c3VwZXJzZWNyZXQ=\n',
  },
  {
    ruleId: 'lob-api-key',
    secret: `live_${HEX(35)}`,
    subject: `lob_key = live_${HEX(35)}`,
  },
  {
    ruleId: 'lob-pub-api-key',
    secret: `test_pub_${HEX(31)}`,
    subject: `lob_key = test_pub_${HEX(31)}`,
  },
  {
    ruleId: 'microsoft-teams-webhook',
    secret: `https://acme.webhook.office.com/webhookb2/11111111-2222-3333-4444-555555555555@66666666-7777-8888-9999-000000000000/IncomingWebhook/${'d'.repeat(32)}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`,
    subject: `paging posted to https://acme.webhook.office.com/webhookb2/11111111-2222-3333-4444-555555555555@66666666-7777-8888-9999-000000000000/IncomingWebhook/${'d'.repeat(32)}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee for alerts`,
  },
  {
    ruleId: 'sonar-api-token',
    // The one rule in the corpus that DOES declare a secretGroup: group 1 is
    // the literal `login|token` in the key name, group 2 is the credential.
    secret: `squ_${'e'.repeat(40)}`,
    subject: `sonar_token = squ_${'e'.repeat(40)}`,
    keeps: 'sonar_token',
  },
  {
    ruleId: 'sourcegraph-access-token',
    secret: `sgp_${HEX(40)}`,
    subject: `the log line carried sgp_${HEX(40)} in it`,
  },
];

describe('multi-capture-group rules remove their whole match, in real text', () => {
  it('has a fixture for EVERY multi-group rule in the corpus', () => {
    // The guard that makes this file survive a corpus update: adopt a new rule
    // with more than one capture group and this fails until somebody proves
    // what it removes. A rule with one group cannot express the defect (that
    // group is the only thing group-based defaulting could have picked), and
    // the corpus-wide probe above covers those anyway.
    const needsFixture = GITLEAKS_RULES.filter((r) => captureGroupCount(r) > 1)
      .map((r) => r.id)
      .sort();
    expect([...MULTI_GROUP_FIXTURES].map((f) => f.ruleId).sort()).toEqual(needsFixture);
  });

  for (const fixture of MULTI_GROUP_FIXTURES) {
    it(`${fixture.ruleId}: the credential does not survive`, () => {
      // Run the ONE rule, so the assertion measures that rule and is not
      // rescued by a ported family that happens to overlap it.
      const out = redactText(fixture.subject, [redactorFor(fixture.ruleId)]);
      expect(out.firedRuleIds).toEqual([`gitleaks:${fixture.ruleId}`]);
      expect(out.value).toContain(REDACTION_MARKER);
      expect(out.value).not.toContain(fixture.secret);
      // Sliding, because a partial removal from the MIDDLE of a secret defeats
      // a whole-string `not.toContain` — which is exactly how this shipped.
      for (let i = 0; i + 12 <= fixture.secret.length; i += 1) {
        expect(out.value).not.toContain(fixture.secret.slice(i, i + 12));
      }
      if (fixture.keeps) expect(out.value).toContain(fixture.keeps);
    });
  }
});
