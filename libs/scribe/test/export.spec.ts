// export.spec.ts — Landfall Edge T190. The record rendered to a file.
//
// TWO PROPERTIES, AND BOTH ARE ABOUT WHAT THE FILE IS *NOT*.
//
//   • It is not a SECOND RECORD. It renders a draft it was handed and derives
//     nothing, so it cannot contain a fact the live view does not show. A
//     renderer that recomputed anything would be a second projection, which is
//     precisely what research.md R4 rejected ("guaranteed drift").
//   • It is not a SECOND REDACTION POINT. It holds no redactor and never will
//     (FR-051's one ruleset, T188). The service redacts; this renders. A test
//     asserts the absence, because an absence is what nothing fails on.
//   • It is not a place a RAW ID may appear. The file is titled and named by the
//     incident's human-readable id (feature 031). This suite used to pass a
//     hand-written `'inc-export-1'` as the incident id and assert it was echoed
//     back — a fake that looked like a display id, which is exactly why it did
//     not notice that the real value in production is a Postgres uuid.
import { buildPostmortem, renderPostmortemMarkdown, type ScribeEvent } from '../src';

/** A REAL-SHAPED incident primary key. The point of the shape is that a test
 * asserting "the uuid never appears" is meaningless against a friendly stub. */
const INC = '3f2a1c94-7b0e-4d55-9a61-8e2c4f0b7d13';
/** What a reader is allowed to see: feature 031's `"{organization} {number}"`. */
const DISPLAY_ID = 'Acme 42';
function ev(type: string, payload: Record<string, unknown>, seq: number): ScribeEvent {
  return { seq, type, occurredAt: new Date(Date.parse('2026-07-23T10:00:00Z') + seq * 1000).toISOString(), payload };
}

function incident(): ScribeEvent[] {
  return [
    ev('edge.finding', { humanActorId: 'u-dana', agentInstanceId: 'a1', displayName: 'Dana Ops', kind: 'member', text: 'origin pool unhealthy' }, 1),
    ev('line.claimed', { claimId: 'lc-1', lineKey: 'cdn/cache', label: 'CDN cache config', humanActorId: 'u-dana', displayName: 'Dana Ops', kind: 'member' }, 2),
    ev('line.ruled_out', { lineKey: 'cdn/cache', claimId: 'lc-1', statement: 'the CDN cache config is not implicated', displayName: 'Dana Ops', basis: 'human' }, 3),
    ev('proposal.opened', { proposalId: 'p-1', statement: 'the origin rollback broke the CDN', subject: 'cloudfront/origin', humanActorId: 'u-dana', displayName: 'Dana Ops', kind: 'member' }, 4),
    ev('proposal.signal', { proposalId: 'p-1', position: 'support', confidence: 0.8, examinedArtifacts: ['cloudwatch/5xx'], agentInstanceId: 'a1', displayName: 'Beacon', kind: 'agent' }, 5),
    ev('proposal.voted', { proposalId: 'p-1', position: 'support', humanActorId: 'u-dana', displayName: 'Dana Ops', kind: 'member', castVia: 'panel' }, 6),
    ev('proposal.decided', { proposalId: 'p-1', verdict: 'accepted', snapshot: { joinedHumanCount: 1, required: 1, humanFor: 1, humanAgainst: 0, voterKeys: ['human:u-dana'] } }, 7),
  ];
}

describe('renderPostmortemMarkdown (T190)', () => {
  const rendered = () => renderPostmortemMarkdown(buildPostmortem(INC, incident(), DISPLAY_ID));

  it('produces an allow-listed artifact type, so it rides the shipped upload path unchanged', () => {
    // `text/markdown` is in `libs/artifacts`' ALLOWED_TYPES, so the export needs
    // no policy change — FR-049 requires it to ride feature 025 rather than a
    // new pipeline, and a type the policy refuses would have forced one.
    const out = rendered();
    expect(out.contentType).toBe('text/markdown');
    expect(out.filename).toBe('postmortem-acme-42.md');
  });

  it('carries every section the live view carries', () => {
    const { content } = rendered();
    for (const heading of ['## Executive summary', '## Participants', '## Timeline', '## Decisions', '## Ruled out', '## Lines of investigation']) {
      expect(content).toContain(heading);
    }
  });

  it('keeps FR-050’s separation in the FILE, not only in the page', () => {
    const { content } = rendered();
    expect(content).toContain('**Human votes** — the people who decided:');
    expect(content).toContain('**Agent signals** — evidence only; never counted toward the verdict:');
    // The two blocks are distinct; a reader of the file cannot mistake the
    // agent's position for a vote.
    expect(content.indexOf('Dana Ops')).toBeLessThan(content.indexOf('Beacon'));
  });

  it('carries FR-006’s windows rather than bare timestamps', () => {
    const { content } = rendered();
    expect(content).toContain('Pursued (FR-006 window)');
    expect(content).toContain('still held at close');
  });

  it('is deterministic and total', () => {
    expect(rendered()).toEqual(rendered());
    expect(() => renderPostmortemMarkdown(buildPostmortem(INC, []))).not.toThrow();
  });

  // ── THE RAW INCIDENT UUID NEVER REACHES A READER ──────────────────────────
  //
  // `incident-display-id.ts` states the rule the whole platform is built on:
  // *"The raw incident UUID is NEVER part of it and never shown to a user"*. The
  // exported file is the single most forwardable thing this feature produces —
  // it gets attached to tickets and mailed outside the org — so it is the worst
  // place for a database key to surface, and it is where it surfaced.
  describe('names the incident the way every other surface does (feature 031)', () => {
    const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

    it('titles the record with the display id, and NOT with the raw uuid', () => {
      const { content } = rendered();
      expect(content.split('\n')[0]).toBe(`# Post-incident record — ${DISPLAY_ID}`);
      expect(content.split('\n')[0]).not.toContain(INC);
    });

    it('names the FILE by the display id, and NOT by the raw uuid', () => {
      const { filename } = rendered();
      expect(filename).toBe('postmortem-acme-42.md');
      expect(filename).not.toContain(INC);
      // Shape-based, not string-based: a different uuid rendered by a future
      // change would still be caught.
      expect(filename).not.toMatch(UUID_RE);
    });

    it('keeps the raw uuid out of the WHOLE file, not just its title', () => {
      // The draft still CARRIES `incidentId` — a machine consumer needs the key,
      // exactly as `approvedByActorId` sits beside `approvedBy` — so the property
      // is about the rendered bytes, which is the thing a human reads.
      const out = rendered();
      expect(out.content).not.toContain(INC);
      expect(out.content).not.toMatch(UUID_RE);
    });

    it('degrades to a NEUTRAL label when no display id was resolved — never to the uuid', () => {
      // A draft built without a display id is the failure mode that made the
      // original defect invisible: the old renderer "fell back" to the id, so
      // there was nothing to notice.
      const out = renderPostmortemMarkdown(buildPostmortem(INC, incident()));
      expect(out.content.split('\n')[0]).toBe('# Post-incident record — Incident');
      expect(out.filename).toBe('postmortem-incident.md');
      expect(out.content).not.toContain(INC);
      expect(out.filename).not.toMatch(UUID_RE);
    });

    it('produces a usable filename from a messy org name', () => {
      const out = renderPostmortemMarkdown(buildPostmortem(INC, incident(), 'Ünïcode & Co. 7'));
      // Accents folded rather than dropped: an org name is not required to be
      // ASCII, and `-n-code-co-7` would be a worse name than `unicode-co-7`.
      expect(out.filename).toBe('postmortem-unicode-co-7.md');
      expect(out.content.split('\n')[0]).toBe('# Post-incident record — Ünïcode & Co. 7');
    });
  });

  it('holds NO redactor — it renders what it is handed, redacted or not', () => {
    // The absence is the property. If this function ever grew a detector list,
    // FR-051's "one policy, never two separately-maintained ones" would be
    // broken by a module nobody thought of as a redaction point.
    const draft = buildPostmortem(INC, [ev('agent.finding', { text: 'token ghp_notARealTokenValue000000' }, 1)]);
    expect(renderPostmortemMarkdown(draft).content).toContain('ghp_notARealTokenValue000000');
  });

  it('escapes table-breaking characters without removing anything', () => {
    const draft = buildPostmortem(INC, [ev('agent.finding', { text: 'a | b | c' }, 1)]);
    const { content } = renderPostmortemMarkdown(draft);
    expect(content).toContain('a \\| b \\| c');
  });
});
