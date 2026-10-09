// postmortem-redaction.integration-spec.ts — Landfall Edge T179 (US7 AS4,
// FR-051, SC-007).
//
// ⚠️ THE HOLE THIS CLOSES WAS TOTAL, NOT PARTIAL. Before T187 there was ZERO
// redaction coverage on the post-incident record, anywhere: `buildPostmortem`
// copies payload text verbatim (`s(p.text)` at `postmortem.ts:76`), the
// controller returned the draft unfiltered, and the store itself is unredacted
// (`incidents.service.ts:263-289` persists payloads as-is with no secret
// filter). A credential pasted into a war room reached the postmortem intact and
// nothing in the repo would have noticed.
//
// ⚠️ IT ASSERTS ON BOTH PRESENTATIONS AGAINST THE SAME CORPUS. The live view and
// the exported file are ONE projection through ONE redaction (T190(2)), so an
// export can never be less redacted than the page it came from. Asserting only
// the page would leave exactly the asymmetry US7 AS4 names ("viewed live OR
// exported to a file").
//
// ⚠️ AND IT ASSERTS THE SINGLE-RULESET PROPERTY DIRECTLY, WHICH IS THE ONLY WAY
// "one policy, two enforcement points" IS A MECHANISM RATHER THAN A CONVENTION
// (T188). A detector added to `libs/edge-redaction` must change this record's
// output WITH NO SECOND EDIT ANYWHERE. The test adds one at runtime to the
// shared `ALL_REDACTORS` list and re-reads the record over HTTP — if the server
// were carrying its own copy of the detector set, the new rule would not fire
// and the assertion fails. Writing this as "both files contain the same
// patterns, checked by eye" would pass forever after they diverged.
//
// The corpus is built against FR-009's ENUMERATED scope (Clarifications,
// 2026-08-31 follow-up): secrets, credentials and tokens; cloud credentials and
// signed URLs. That enumeration is what makes SC-007's "zero across a full test
// corpus" falsifiable — a class outside the ruleset is out of scope by
// STATEMENT rather than by silence.
import request from 'supertest';
import type { Server } from 'node:http';
import { ALL_REDACTORS, REDACTION_MARKER, type Redactor } from '@landfall/edge-redaction';
import { ScribeService } from '../../src/scribe/scribe.service';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

/** One planted secret: what goes in, and the substring that must NOT come out. */
interface Planted {
  label: string;
  text: string;
  mustNotAppear: string;
}

const CORPUS: Planted[] = [
  {
    label: 'AWS access key id',
    text: 'the origin role is broken; I used AKIAIOSFODNN7EXAMPLE to check it',
    mustNotAppear: 'AKIAIOSFODNN7EXAMPLE',
  },
  {
    label: 'GitHub personal access token',
    text: 'deploy failed with ghp_qFVn0Xk3Lp8ZzR2bWc7YtJd4MsE6HgAa1BcD',
    mustNotAppear: 'ghp_qFVn0Xk3Lp8ZzR2bWc7YtJd4MsE6HgAa1BcD',
  },
  {
    label: 'bearer token',
    text: 'curl -H "Authorization: Bearer sk-9dK2Lm4Np8Qr6Tv0Xz3Bc5Ef7Gh1Jk" https://api.internal',
    mustNotAppear: 'sk-9dK2Lm4Np8Qr6Tv0Xz3Bc5Ef7Gh1Jk',
  },
  {
    label: 'connection string with an inline password',
    text: 'replica lag confirmed on postgres://svc:hunter2CorrectHorse@db.internal:5432/orders',
    mustNotAppear: 'hunter2CorrectHorse',
  },
  {
    label: 'secret assignment with no recognizable shape',
    // The ported `key=value` family matches on the KEY NAME, which is exactly
    // the case gitleaks' shape-based rules are structurally unable to see.
    text: 'the worker reads api_secret=7f3a9c1e5b2d8046 from its env',
    mustNotAppear: '7f3a9c1e5b2d8046',
  },
];

describe('post-incident record redaction (Landfall Edge T179; FR-051/SC-007)', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: Server;
  let token: string;
  let incidentId: string;
  const slug = 'pm-redaction-org';
  // T072: the governed finding and the vote-out reason that carries CORPUS[2]'s
  // bearer token.
  const GOVERNED_STATEMENT = 'origin pool unhealthy on 3 hosts';
  const VOTE_OUT_REASON_WITH_SECRET = `wrong region; I re-checked with ${CORPUS[2].text}`;
  let governedSeq: number;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    token = await onboardUser(stack.app, 'pm-redaction-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth())
      .send({ name: 'PM Redaction Org', slug })
      .expect(201);
    const trig = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'Origin 5xx', entityHint: 'service:cdn', severity: 'sev2' })
      .expect(201);
    incidentId = trig.body.incidentId as string;

    // Plant the corpus across the event families the record actually reads —
    // findings, hypotheses, a decision, a rule-out and the VOICE DIGEST, which
    // `postmortem.ts:364-389` copies verbatim by design (T188(a): the shared
    // ruleset only REMOVES matched values, so the digest passes the same
    // chokepoint and 020d's "never interpreted" invariant still holds).
    let seq = 0;
    const append = async (type: string, payload: Record<string, unknown>) => {
      await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/events`)
        .set(auth())
        .send({ type, expectedSeq: seq, payload })
        .expect(201);
      seq += 1;
    };
    // `expectedSeq` has to start after whatever the trigger already appended.
    const existing = await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200);
    seq = (existing.body as Array<{ seq: number }>).reduce((m, e) => Math.max(m, e.seq + 1), 0);

    await append('agent.finding', { text: CORPUS[0].text });
    await append('agent.hypothesis.raised', { statement: CORPUS[1].text, confidence: 0.7 });
    await append('edge.finding', {
      humanActorId: 'u-dana',
      agentInstanceId: 'a1',
      displayName: 'Dana Ops',
      kind: 'member',
      text: CORPUS[2].text,
    });
    await append('line.claimed', {
      claimId: 'lc-1',
      lineKey: 'db/replica',
      label: 'replica lag',
      humanActorId: 'u-dana',
      displayName: 'Dana Ops',
      kind: 'member',
    });
    await append('line.ruled_out', {
      lineKey: 'db/replica',
      claimId: 'lc-1',
      statement: CORPUS[3].text,
      humanActorId: 'u-dana',
      displayName: 'Dana Ops',
      basis: 'human',
    });
    await append('proposal.opened', {
      proposalId: 'p-1',
      statement: 'the origin rollback broke the CDN',
      subject: 'cloudfront/origin',
      humanActorId: 'u-dana',
      displayName: 'Dana Ops',
      kind: 'member',
    });
    await append('proposal.voted', {
      proposalId: 'p-1',
      position: 'support',
      humanActorId: 'u-dana',
      displayName: 'Dana Ops',
      kind: 'member',
      reason: CORPUS[4].text,
    });
    await append('voice.segment', { speaker: 'Dana Ops', startMs: 0, endMs: 4000, text: CORPUS[0].text, lang: 'en' });

    // Shared-context governance T072 (FR-026): a finding that ENTERED the main
    // context and was then voted out, with a corpus secret in a vote-out
    // reason — the one governance field a responder types under pressure that
    // the record reproduces verbatim. Raw appends, as everything above: the
    // fold derives admission (corroboration by a distinct participant) and
    // quarantine (two concurring humans) from the events themselves.
    const postEvent = async (type: string, payload: Record<string, unknown>): Promise<number> => {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const tl = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200)).body as Array<{ seq: number }>;
        const expectedSeq = tl.reduce((m, e) => Math.max(m, e.seq + 1), 0);
        const res = await request(server).post(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).send({ type, expectedSeq, payload });
        if (res.status === 201) return expectedSeq;
        if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
      }
      throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
    };
    const dana = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
    const ravi = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
    const kim = { humanActorId: 'u-kim', agentInstanceId: '', displayName: 'Kim', kind: 'member' };
    const t = (min: number) => new Date(Date.parse('2026-09-03T10:00:00.000Z') + min * 60_000).toISOString();
    governedSeq = await postEvent('claim.staged', { ...dana, at: t(1), claimClass: 'observation', statement: GOVERNED_STATEMENT, provenance: [], contradicts: [] });
    await postEvent('claim.corroborated', { ...ravi, at: t(2), claimSeq: governedSeq, position: 'corroborate', reason: 'matches the LB panel' });
    await postEvent('context.flagged', { ...ravi, at: t(3), targetSeq: governedSeq, targetKind: 'finding', reason: 'wrong region', selfRetraction: false });
    await postEvent('context.voted', { ...ravi, at: t(4), targetSeq: governedSeq, stance: 'concur', reason: VOTE_OUT_REASON_WITH_SECRET });
    await postEvent('context.voted', { ...kim, at: t(4), targetSeq: governedSeq, stance: 'concur', reason: 'agree, wrong region' });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  const record = async () =>
    (await request(server).get(`/o/${slug}/incidents/${incidentId}/postmortem`).set(auth()).expect(200)).body;

  it('the LIVE VIEW contains no unredacted secret from the corpus (US7 AS4, SC-007)', async () => {
    const body = await record();
    const serialized = JSON.stringify(body);
    for (const planted of CORPUS) {
      expect(serialized).not.toContain(planted.mustNotAppear);
    }
    // A test that only asserted absence would also pass against a record that
    // returned nothing at all. Assert the record is still a record.
    expect(body.timeline.length).toBeGreaterThan(0);
    expect(body.decisions).toBeDefined();
    expect(body.ruledOut).toBeDefined();
    expect(serialized).toContain(REDACTION_MARKER);
  });

  it('TELLS the reader that values were removed, and never what they were', async () => {
    const body = await record();
    expect(body.redaction.redacted).toBe(true);
    expect(body.redaction.redactionCount).toBeGreaterThan(0);
    // Detector IDS are diagnostics; what they matched is the secret.
    expect(body.redaction.firedRuleIds.length).toBeGreaterThan(0);
    expect(JSON.stringify(body.redaction)).not.toContain('AKIA');
  });

  it('the EXPORTED FILE carries the same redaction as the page it came from', async () => {
    // Rendered through the service so the assertion needs no object store — the
    // point is that BOTH presentations come from one redacted draft, not that
    // S3 accepted an upload (which `artifacts.integration-spec.ts` already
    // covers for every artifact, including this one).
    const rendered = await stack.app.get(ScribeService).renderRecord(slug, incidentId);
    expect(rendered.contentType).toBe('text/markdown');
    for (const planted of CORPUS) {
      expect(rendered.content).not.toContain(planted.mustNotAppear);
    }
    expect(rendered.content).toContain(REDACTION_MARKER);
    // It is a real record, not an empty shell that trivially contains no secret.
    expect(rendered.content).toContain('## Timeline');
    expect(rendered.content).toContain('## Decisions');
    expect(rendered.content).toContain('## Ruled out');
  });

  it('names the record by the incident’s DISPLAY ID, never by the raw uuid', async () => {
    // Against a REAL incident, so `incidentId` here is an actual Postgres
    // primary key rather than a friendly test stub — which is exactly why the
    // unit-level version of this assertion used to pass while the export
    // rendered `# Post-incident record — <uuid>` and shipped the file as
    // `postmortem-<uuid>.md`. `incident-display-id.ts` states the rule: the raw
    // uuid is never part of the id and never shown to a user (feature 031), and
    // the exported file is the surface that travels furthest outside the org.
    // Taken from the war-room header's own source of truth rather than
    // hardcoded, so this asserts the two surfaces AGREE about what this incident
    // is called — not merely that the export says something id-shaped.
    const state = await request(server)
      .get(`/o/${slug}/incidents/${incidentId}/state`)
      .set(auth())
      .expect(200);
    const displayId = state.body.state.displayId as string;
    expect(displayId).toMatch(/^PM Redaction Org \d+$/);

    const rendered = await stack.app.get(ScribeService).renderRecord(slug, incidentId);
    expect(rendered.content.split('\n')[0]).toBe(`# Post-incident record — ${displayId}`);
    expect(rendered.filename).toMatch(/^postmortem-pm-redaction-org-\d+\.md$/);
    expect(`${rendered.filename}\n${rendered.content}`).not.toContain(incidentId);
    // Shape-based as well, so a future change that renders some OTHER raw key
    // into the file is caught by the same test.
    expect(`${rendered.filename}\n${rendered.content}`).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
    // The LIVE VIEW still carries the raw key for machine consumers, beside the
    // display id — the same contract `approvedByActorId` has beside `approvedBy`.
    const body = await record();
    expect(body.incidentId).toBe(incidentId);
    expect(body.displayId).toBe(displayId);
  });

  it('the voice digest passes the SAME chokepoint — no exempt path (T188(a))', async () => {
    const body = await record();
    expect(body.voice.digest.join('\n')).not.toContain(CORPUS[0].mustNotAppear);
    expect(body.voice.digest.join('\n')).toContain(REDACTION_MARKER);
  });

  it('ONE RULESET: adding a detector to libs/edge-redaction changes the record with no second edit', async () => {
    // The mechanism assertion. `INTERNAL-CUSTOMER-4417` is not a secret shape
    // any shipped detector recognizes — it stands in for FR-009's "configured
    // customer identifiers" class — so it survives the record today.
    const marker = 'INTERNAL-CUSTOMER-4417';
    const existing = await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200);
    const nextSeq = (existing.body as Array<{ seq: number }>).reduce((m, e) => Math.max(m, e.seq + 1), 0);
    await request(server)
      .post(`/o/${slug}/incidents/${incidentId}/events`)
      .set(auth())
      .send({ type: 'agent.finding', expectedSeq: nextSeq, payload: { text: `the affected tenant is ${marker}` } })
      .expect(201);

    expect(JSON.stringify(await record())).toContain(marker);

    // Add the rule to the SHARED detector list — the one the Edge daemon runs at
    // capture time on a responder's laptop. Nothing server-side is touched.
    const added: Redactor = {
      id: 'test.configured-customer-identifier',
      pattern: /INTERNAL-CUSTOMER-\d{4}/g,
      replacement: REDACTION_MARKER,
    };
    (ALL_REDACTORS as Redactor[]).push(added);
    try {
      const after = JSON.stringify(await record());
      expect(after).not.toContain(marker);
      const rendered = await stack.app.get(ScribeService).renderRecord(slug, incidentId);
      // Both presentations move together, because there is one ruleset and one
      // redaction — not two enforcement points that agree today.
      expect(rendered.content).not.toContain(marker);
    } finally {
      const at = (ALL_REDACTORS as Redactor[]).indexOf(added);
      if (at !== -1) (ALL_REDACTORS as Redactor[]).splice(at, 1);
    }

    // And it comes back once the rule is gone, which proves the previous
    // assertion measured the RULE rather than some unrelated filtering.
    expect(JSON.stringify(await record())).toContain(marker);
  });

  it('a VOTE-OUT REASON carrying a secret is redacted in the mainContext section of the live record AND of the export (T072, FR-026)', async () => {
    const body = await record();
    expect(body.mainContext).toBeDefined();
    const entry = body.mainContext.entries.find((e: { statement: string }) => e.statement === GOVERNED_STATEMENT);
    // The item really did enter and really was removed — a record that never
    // carried the reason would trivially contain no secret.
    expect(entry).toBeDefined();
    expect(entry.finalState).toBe('removed');
    expect(entry.removals).toHaveLength(1);
    const reasons = entry.removals[0].votedOutBy.map((v: { reason?: string }) => v.reason ?? '').join('\n');
    expect(reasons).toContain(REDACTION_MARKER);
    expect(reasons).toContain('wrong region; I re-checked with');
    expect(reasons).not.toContain(CORPUS[2].mustNotAppear);

    const rendered = await stack.app.get(ScribeService).renderRecord(slug, incidentId);
    expect(rendered.content).toContain('## Shared context');
    const section = rendered.content.slice(rendered.content.indexOf('## Shared context'));
    expect(section).toContain(GOVERNED_STATEMENT);
    expect(section).toContain('wrong region; I re-checked with');
    expect(section).toContain(REDACTION_MARKER);
    expect(section).not.toContain(CORPUS[2].mustNotAppear);
  });

  // -------------------------------------------------------------------------
  // The STORED event, not the view of it (FR-009 on the decision surface)
  // -------------------------------------------------------------------------
  //
  // ⚠️ EVERY TEST ABOVE PLANTS ITS CORPUS WITH `POST …/events` AND READS THE
  // RECORD, so all of them are satisfied by view-time redaction alone. That is
  // the right test for FR-051 and the wrong one for FR-009, and the difference
  // is not academic: a proposal statement, a vote reason and a rule-out
  // statement are each up to 400 characters a responder typed under pressure,
  // and an append on the decision surface is BROADCAST LIVE to every current
  // participant through `EdgeRoutingService.routeAppended` — the rule-out is
  // pushed at them, as one of FR-019's four interrupt triggers. A credential
  // stored raw and hidden only in the postmortem has already reached the whole
  // room, and an append-only timeline cannot take it back.
  //
  // So this block goes through the REAL decision ROUTES — the ones a browser
  // calls — and reads the RAW STORED TIMELINE back. `apps/edge`'s daemon
  // redacts these same fields before they touch its spool
  // (`ipc/write-verbs.ts` rule 4, asserted in `us4-write-verbs.spec.ts`); this
  // is the server half, and it is the half that covers every caller that is not
  // Landfall Edge.
  describe('the decision surface redacts the STORED event, not just the record (FR-009)', () => {
    /** What each route is asked to store, and the substring that must not come
     * back out of the timeline. Distinct from `CORPUS` above so a failure names
     * which ROUTE leaked rather than which detector. */
    const AWS_KEY = 'AKIAI44QH8DHBEXAMPLE';
    const PG_PASSWORD = 'hunter7StoredEventHorse';
    const PG_URL = `postgres://svc:${PG_PASSWORD}@db.internal:5432/carts`;
    const GH_PAT = 'ghp_zR2bWc7YtJd4MsE6HgAa1BcDqFVn0Xk3Lp8Z';
    const ASSIGNMENT_SECRET = '4b7e2f9a1c6d3085';

    interface StoredEvent {
      seq: number;
      type: string;
      payload: Record<string, unknown>;
    }

    /** The raw stored timeline, straight out of the event store — NOT the
     * postmortem projection, which redacts on read and would hide the defect
     * this whole block exists to catch. */
    const storedEvents = async (): Promise<StoredEvent[]> =>
      (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(auth()).expect(200))
        .body as StoredEvent[];

    /**
     * Only what the DECISION ROUTES wrote.
     *
     * ⚠️ SCOPED, AND THE SCOPE IS THE ASSERTION'S MEANING. The outer `beforeAll`
     * deliberately plants its corpus with `POST …/events` — the generic
     * append route, which is not a decision surface and is not redacted at
     * write time (FR-051's view-time pass is what covers it, and the cases
     * above prove that). Scanning the whole timeline would therefore mix two
     * different guarantees and fail on the wrong one.
     */
    const decisionEvents = async (): Promise<StoredEvent[]> =>
      (await storedEvents()).filter((e) => e.seq > baselineSeq);

    const lastOfType = async (type: string): Promise<Record<string, unknown>> => {
      const matching = (await decisionEvents()).filter((e) => e.type === type);
      expect(matching.length).toBeGreaterThan(0);
      return matching[matching.length - 1]!.payload;
    };

    let claimId: string;
    let baselineSeq: number;

    beforeAll(async () => {
      baselineSeq = (await storedEvents()).reduce((m, e) => Math.max(m, e.seq), -1);

      const proposal = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/edge/proposals`)
        .set(auth())
        .send({
          statement: `the cart worker reads api_secret=${ASSIGNMENT_SECRET} from its env and 500s`,
          subject: 'carts-api',
          idempotencyKey: 'stored-evt-proposal-1',
        })
        .expect(201);

      await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/edge/proposals/${proposal.body.proposalId}/vote`)
        .set(auth())
        .send({
          position: 'oppose',
          reason: `the replica is fine — I checked ${PG_URL}`,
          idempotencyKey: 'stored-evt-vote-1',
        })
        .expect(201);

      const claim = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/edge/lines`)
        .set(auth())
        .send({
          lineKey: 'carts/replica',
          label: `replica lag, repo token ${GH_PAT}`,
          idempotencyKey: 'stored-evt-claim-1',
        })
        .expect(201);
      claimId = claim.body.claimId as string;

      await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/edge/lines/${claimId}/ruled-out`)
        .set(auth())
        .send({
          statement: `not the replica — the role used ${AWS_KEY} and lag is 0`,
          idempotencyKey: 'stored-evt-ruleout-1',
        })
        .expect(201);
    }, 120_000);

    it('stores a redacted PROPOSAL STATEMENT, VOTE REASON, LINE LABEL and RULE-OUT STATEMENT', async () => {
      const stored = JSON.stringify(await decisionEvents());
      // Each planted value is asserted on its own so a failure names the route
      // that leaked, not merely that something leaked.
      expect(stored).not.toContain(ASSIGNMENT_SECRET);
      expect(stored).not.toContain(PG_PASSWORD);
      expect(stored).not.toContain(GH_PAT);
      expect(stored).not.toContain(AWS_KEY);

      // And the entries are still entries — a store that dropped the writes
      // outright would satisfy every assertion above and be useless.
      expect(String((await lastOfType('proposal.opened')).statement)).toContain(REDACTION_MARKER);
      expect(String((await lastOfType('proposal.voted')).reason)).toContain(REDACTION_MARKER);
      expect(String((await lastOfType('line.claimed')).label)).toContain(REDACTION_MARKER);
      expect(String((await lastOfType('line.ruled_out')).statement)).toContain(REDACTION_MARKER);
    });

    it('carries the redaction into the DERIVED verdict and its rule-out', async () => {
      // ⚠️ THE HALF A PER-ROUTE FIX WOULD MISS. `proposal.decided` and the
      // `line.ruled_out` a rejection produces are appended by the SERVICE, not
      // by a request — they materialize the proposal's own statement so
      // `buildPostmortem` stays a pure fold (T108/T109). They inherit the
      // removal because it happened on the way IN, at the write; a fix that
      // sanitized only the controller's request body would leave these two
      // events carrying the raw text with nothing in the request to blame.
      const decided = (await decisionEvents()).filter((e) => e.type === 'proposal.decided');
      expect(decided.length).toBeGreaterThan(0);
      expect(JSON.stringify(decided)).not.toContain(ASSIGNMENT_SECRET);
      expect(String(decided[decided.length - 1]!.payload.statement)).toContain(REDACTION_MARKER);

      const derived = (await decisionEvents()).filter(
        (e) => e.type === 'line.ruled_out' && e.payload.basis === 'proposal-rejected',
      );
      expect(derived.length).toBeGreaterThan(0);
      expect(JSON.stringify(derived)).not.toContain(ASSIGNMENT_SECRET);
    });

    it('leaves the ADDRESSING fields exactly as written', async () => {
      // ⚠️ NOT A COSMETIC DETAIL. FR-029's exclusivity and FR-031's targeting
      // match `lineKey` and a proposal's `subject` by EXACT EQUALITY after
      // normalization (`line-claims.service.ts`'s `isSameLine`), so a
      // `[redacted]` marker written into one would silently stop a rejected
      // proposal from ever reaching whoever holds the line it contradicts —
      // an over-broad redaction breaking the interrupt path rather than a leak.
      expect((await lastOfType('proposal.opened')).subject).toBe('carts-api');
      expect((await lastOfType('line.claimed')).lineKey).toBe('carts/replica');
      expect((await lastOfType('line.claimed')).claimId).toBe(claimId);
      // The surrounding prose survives too — the room still reads what was said.
      expect(String((await lastOfType('proposal.voted')).reason)).toContain('the replica is fine');
    });

    it('REFUSES a decision write whose text still carries credential material', async () => {
      // Fail closed, as `contribute()` already does for a capture: a silent
      // second-pass repair would leave the defect in place for the next field.
      // The refusal names the CLASS and never the value — an error string is a
      // log line, and logging what we just refused to publish would defeat
      // refusing it.
      const survivingJwt = 'eyJhbGciOiJIUzI1NiJ9.ZmFrZS1wYXlsb2Fk.c2lnbmF0dXJl';
      const before = (await storedEvents()).length;
      // (Unscoped on purpose here: the claim is that NOTHING was appended.)

      const refused = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/edge/lines/${claimId}/ruled-out`)
        .set(auth())
        .send({ statement: `settled, see ${survivingJwt}`, idempotencyKey: 'stored-evt-refused-1' })
        .expect(400);

      expect(JSON.stringify(refused.body)).toContain('JWT-shaped string');
      expect(JSON.stringify(refused.body)).not.toContain(survivingJwt);
      expect((await storedEvents()).length).toBe(before);
    });
  });
});
