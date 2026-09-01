// slack.spec.ts — the inbound Slack trust boundary's pure half (Landfall Edge
// US8, T198/T199).
//
// Every assertion here is about something that FAILS SILENTLY if it is wrong:
// a signature scheme that verifies nothing, a replay window that never closes,
// a parser that reads a vote out of a payload that did not carry one. None of
// those throw; each one just makes the route accept something it should not, or
// refuse everything while looking like a configuration problem.

import {
  SLACK_REPLAY_TOLERANCE_MS,
  SLACK_SIGNATURE_HEADER,
  SLACK_TIMESTAMP_HEADER,
  SLACK_VOTE_ACTION_PREFIX,
  computeSlackSignature,
  parseSlackInteractivityBody,
  parseSlackSignatureHeader,
  verifySlackSignature,
} from '../src/slack';
import { computePdSignature } from '../src/pagerduty';

const SECRET = 's3cr3t-signing-key';
const NOW = 1_756_600_000_000; // fixed; nothing here reads a clock of its own
const TS = String(Math.floor(NOW / 1000));
const BODY = 'payload=%7B%22type%22%3A%22block_actions%22%7D';

function sign(secret = SECRET, timestamp = TS, body = BODY): string {
  return computeSlackSignature(secret, timestamp, body);
}

describe('Slack v0 signing is NOT PagerDuty signing (T198)', () => {
  it('signs the "v0:<ts>:<body>" base string, not the raw body', () => {
    const slack = sign();
    expect(slack.startsWith('v0=')).toBe(true);
    // THE ASSERTION THAT MATTERS. Reusing `verifyPdSignature` here — the
    // tempting reuse, since the guard SHAPE transfers wholesale — would compute
    // a digest over `rawBody` alone and match nothing Slack ever sends. The two
    // digests are asserted DIFFERENT rather than the Slack one asserted equal to
    // a hard-coded constant, because a constant would still pass if both
    // functions were changed to the same wrong thing.
    expect(slack.slice(3)).not.toEqual(computePdSignature(SECRET, BODY));
  });

  it('a different timestamp yields a different signature over the same body', () => {
    // This is the property PagerDuty's scheme does not have, and it is the
    // whole basis of the replay window: without the timestamp in the base
    // string, a captured delivery would stay valid for as long as the secret
    // did, no matter what the guard checked separately.
    expect(sign(SECRET, TS)).not.toEqual(sign(SECRET, String(Number(TS) + 1)));
  });
});

describe('parseSlackSignatureHeader (step 1: cheap refusals cost nothing)', () => {
  it('accepts only a well-formed lower-case v0=<64 hex>', () => {
    expect(parseSlackSignatureHeader(sign())).toHaveLength(64);
    expect(parseSlackSignatureHeader(undefined)).toBeUndefined();
    expect(parseSlackSignatureHeader('')).toBeUndefined();
    expect(parseSlackSignatureHeader('garbage')).toBeUndefined();
    expect(parseSlackSignatureHeader('v1=' + 'a'.repeat(64))).toBeUndefined();
    // Short, long, and non-hex are each refused BEFORE any comparison, which is
    // what keeps `timingSafeEqual` from ever seeing a length mismatch.
    expect(parseSlackSignatureHeader('v0=' + 'a'.repeat(63))).toBeUndefined();
    expect(parseSlackSignatureHeader('v0=' + 'a'.repeat(65))).toBeUndefined();
    expect(parseSlackSignatureHeader('v0=' + 'z'.repeat(64))).toBeUndefined();
  });

  it('is case-insensitive about the header itself but not lax about its shape', () => {
    const upper = sign().toUpperCase();
    expect(parseSlackSignatureHeader(upper)).toEqual(parseSlackSignatureHeader(sign()));
  });
});

describe('verifySlackSignature', () => {
  const base = { rawBody: BODY, signature: sign(), timestamp: TS, secrets: [SECRET], nowMs: NOW };

  it('verifies a genuine delivery', () => {
    expect(verifySlackSignature(base)).toEqual({ ok: true });
  });

  it('FAILS CLOSED on an empty secret set — the common case, not an edge case', () => {
    // An organization that connected Slack for notifications only has a bot
    // token and NO signing secret. It must refuse every interactivity delivery,
    // which is what keeps this route inert for every tenant that never opted in.
    expect(verifySlackSignature({ ...base, secrets: [] })).toEqual({ ok: false, reason: 'not_configured' });
  });

  it('accepts any ONE of several configured secrets (a tenant may hold several apps)', () => {
    expect(verifySlackSignature({ ...base, secrets: ['other', SECRET, 'another'] })).toEqual({ ok: true });
    expect(verifySlackSignature({ ...base, secrets: ['other', 'another'] })).toEqual({ ok: false, reason: 'signature_invalid' });
  });

  it('refuses a stale timestamp IN BOTH DIRECTIONS (the replay window)', () => {
    const past = { ...base, nowMs: NOW + SLACK_REPLAY_TOLERANCE_MS + 1000 };
    expect(verifySlackSignature(past)).toEqual({ ok: false, reason: 'stale_timestamp' });
    // The future direction is the one an implementation forgets. A clock an
    // attacker controls is not a reason to accept a signature indefinitely.
    const future = { ...base, nowMs: NOW - SLACK_REPLAY_TOLERANCE_MS - 1000 };
    expect(verifySlackSignature(future)).toEqual({ ok: false, reason: 'stale_timestamp' });
    // Just inside the window still verifies.
    expect(verifySlackSignature({ ...base, nowMs: NOW + SLACK_REPLAY_TOLERANCE_MS - 1000 })).toEqual({ ok: true });
  });

  it('checks the window BEFORE resolving secrets, so a replay costs no secret lookup', () => {
    // Expressed as an assertion rather than a comment: with NO secrets at all, a
    // stale delivery still reports `stale_timestamp` — which is only possible if
    // the window is evaluated first. If the order flipped, this would report
    // `not_configured`, and every replay would have paid for a secret
    // resolution before being refused.
    expect(
      verifySlackSignature({ ...base, secrets: [], nowMs: NOW + SLACK_REPLAY_TOLERANCE_MS + 1000 }),
    ).toEqual({ ok: false, reason: 'stale_timestamp' });
  });

  it('names each cheap refusal distinctly for the AUDIT LOG (never for the wire)', () => {
    expect(verifySlackSignature({ ...base, signature: undefined })).toEqual({ ok: false, reason: 'missing_signature' });
    expect(verifySlackSignature({ ...base, signature: 'nonsense' })).toEqual({ ok: false, reason: 'malformed_signature' });
    expect(verifySlackSignature({ ...base, timestamp: undefined })).toEqual({ ok: false, reason: 'missing_timestamp' });
    expect(verifySlackSignature({ ...base, timestamp: 'not-a-number' })).toEqual({ ok: false, reason: 'malformed_timestamp' });
  });

  it('a body that changed by one byte does not verify', () => {
    expect(verifySlackSignature({ ...base, rawBody: `${BODY} ` })).toEqual({ ok: false, reason: 'signature_invalid' });
  });
});

describe('parseSlackInteractivityBody', () => {
  const wrap = (payload: unknown): string =>
    new URLSearchParams({ payload: JSON.stringify(payload) }).toString();

  it('reads team/channel/user and the first RECOGNIZED vote action', () => {
    const parsed = parseSlackInteractivityBody(
      wrap({
        type: 'block_actions',
        team: { id: 'T0ACME' },
        channel: { id: 'C0INC' },
        user: { id: 'U0DANA' },
        actions: [
          // An unrelated button in the same message must not shadow the vote.
          { action_id: 'some-other-app:click', value: 'x' },
          { action_id: `${SLACK_VOTE_ACTION_PREFIX}support`, value: 'proposal-1' },
        ],
      }),
    );
    expect(parsed).toEqual({
      type: 'block_actions',
      teamId: 'T0ACME',
      channelId: 'C0INC',
      userId: 'U0DANA',
      action: { position: 'support', proposalId: 'proposal-1' },
    });
  });

  it('yields NO action for a position that is not one of the two known values', () => {
    // A guessed position is a vote nobody cast. `abstain` is not silently
    // coerced to anything; the action simply is not there, and the controller
    // ignores the delivery.
    const parsed = parseSlackInteractivityBody(
      wrap({ type: 'block_actions', actions: [{ action_id: `${SLACK_VOTE_ACTION_PREFIX}abstain`, value: 'p1' }] }),
    );
    expect(parsed?.action).toBeUndefined();
  });

  it('yields NO action for a Landfall-prefixed button with no value', () => {
    const parsed = parseSlackInteractivityBody(
      wrap({ type: 'block_actions', actions: [{ action_id: `${SLACK_VOTE_ACTION_PREFIX}support` }] }),
    );
    expect(parsed?.action).toBeUndefined();
  });

  it('returns null for anything that is not a Slack payload at all', () => {
    expect(parseSlackInteractivityBody('')).toBeNull();
    expect(parseSlackInteractivityBody('payload=not-json')).toBeNull();
    expect(parseSlackInteractivityBody(wrap([1, 2, 3]))).toBeNull();
    expect(parseSlackInteractivityBody(wrap({ no: 'type' }))).toBeNull();
    // A JSON body — what every OTHER webhook route in this repo receives — is
    // not a Slack interactivity delivery, and reading one as if it were is the
    // mistake this route's own body parser exists to make impossible.
    expect(parseSlackInteractivityBody('{"type":"block_actions"}')).toBeNull();
  });

  it('accepts the flat team_id/channel_id/user_id spelling too', () => {
    // Slack uses the nested shape for block_actions and the flat one for slash
    // commands. Reading both costs nothing and means a later slash-command
    // surface does not need a second parser.
    const parsed = parseSlackInteractivityBody(
      wrap({ type: 'block_actions', team_id: 'T0ACME', channel_id: 'C0INC', user_id: 'U0DANA' }),
    );
    expect(parsed).toMatchObject({ teamId: 'T0ACME', channelId: 'C0INC', userId: 'U0DANA' });
  });
});

describe('the header names are the ones Slack actually sends', () => {
  it('is lower-cased, because Node lower-cases incoming header names', () => {
    expect(SLACK_SIGNATURE_HEADER).toBe('x-slack-signature');
    expect(SLACK_TIMESTAMP_HEADER).toBe('x-slack-request-timestamp');
  });
});
