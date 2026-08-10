// incident-ref.spec.ts — naming an incident the way a human does, and never
// guessing (feature 042, T049/T050; FR-011, FR-030, FR-031, FR-032, FR-034,
// SC-018).
import {
  lifecycleOf,
  parseIncidentReference,
  resolveIncidentReference,
} from '../src/incident-ref';
import { candidate } from './fixtures';

const acme42 = candidate(42, 'Checkout errors for EU customers');
const acme43 = candidate(43, 'Checkout latency in the US');
const acme7 = candidate(7, 'Search outage', 'closed');

describe('parseIncidentReference', () => {
  it.each([
    ['Acme 42', { kind: 'displayId', prefix: 'Acme', number: 42 }],
    ['acme  42', { kind: 'displayId', prefix: 'acme', number: 42 }],
    ['Acme Corp 42', { kind: 'displayId', prefix: 'Acme Corp', number: 42 }],
    ['Acme #42', { kind: 'displayId', prefix: 'Acme', number: 42 }],
    ['42', { kind: 'number', number: 42 }],
    ['#42', { kind: 'number', number: 42 }],
    ['checkout', { kind: 'phrase', phrase: 'checkout' }],
    ['', { kind: 'omitted' }],
  ])('parses %s', (input, expected) => {
    expect(parseIncidentReference(input)).toEqual(expected);
  });

  it('treats an absent reference as omitted', () => {
    expect(parseIncidentReference(undefined)).toEqual({ kind: 'omitted' });
    expect(parseIncidentReference(null)).toEqual({ kind: 'omitted' });
  });

  it('does NOT special-case a raw UUID into an id lookup (FR-030)', () => {
    const parsed = parseIncidentReference('0190b3e1-2c4d-7a8b-9c0d-1e2f3a4b5c6d');
    expect(parsed.kind).toBe('phrase');
    // …and it therefore resolves to the same not-found answer as any nonsense.
    expect(resolveIncidentReference(parsed, [acme42]).kind).toBe('not-found');
  });
});

describe('resolving an explicit reference', () => {
  it('resolves the full human-readable id, case- and whitespace-insensitively', () => {
    for (const input of ['Acme 42', 'acme 42', '  ACME   42 ']) {
      const res = resolveIncidentReference(parseIncidentReference(input), [acme42, acme43]);
      expect(res).toMatchObject({ kind: 'one' });
      if (res.kind !== 'one') return;
      expect(res.incident.ref.displayId).toBe('Acme 42');
    }
  });

  it('resolves a bare number', () => {
    const res = resolveIncidentReference(parseIncidentReference('43'), [acme42, acme43]);
    expect(res).toMatchObject({ kind: 'one' });
    if (res.kind !== 'one') return;
    expect(res.incident.ref.number).toBe(43);
  });

  it('resolves a distinctive title phrase, preferring an ongoing incident', () => {
    const res = resolveIncidentReference(parseIncidentReference('latency'), [acme42, acme43, acme7]);
    expect(res).toMatchObject({ kind: 'one' });
    if (res.kind !== 'one') return;
    expect(res.incident.ref.number).toBe(43);
  });

  it('falls back to the number when the organization prefix is mistyped', () => {
    const res = resolveIncidentReference(parseIncidentReference('Acme Corp 42'), [acme42]);
    expect(res).toMatchObject({ kind: 'one' });
  });
});

describe('AMBIGUITY — a disambiguation list, never a guess (SC-018)', () => {
  it('returns every candidate rather than picking one', () => {
    const res = resolveIncidentReference(parseIncidentReference('checkout'), [acme42, acme43]);
    expect(res.kind).toBe('ambiguous');
    if (res.kind !== 'ambiguous') return;
    expect(res.candidates).toEqual([
      { incident: 'Acme 43', title: 'Checkout latency in the US', lifecycle: 'ongoing' },
      { incident: 'Acme 42', title: 'Checkout errors for EU customers', lifecycle: 'ongoing' },
    ]);
  });

  it('describes candidates by human-readable id and title only — no raw id', () => {
    const res = resolveIncidentReference(parseIncidentReference('checkout'), [acme42, acme43]);
    if (res.kind !== 'ambiguous') throw new Error('expected ambiguous');
    expect(JSON.stringify(res.candidates)).not.toContain('incident-42');
  });
});

describe('NO MATCH — indistinguishable from an incident in another organization (FR-011)', () => {
  it('answers not-found for a reference that matches nothing here', () => {
    // The same query against an empty candidate set (the incident does not
    // exist) and against a populated one (it exists, elsewhere) is identical,
    // because the reader's lookup is tenant-filtered before it gets here.
    expect(resolveIncidentReference(parseIncidentReference('Acme 99'), []).kind).toBe('not-found');
    expect(resolveIncidentReference(parseIncidentReference('Acme 99'), [acme42]).kind).toBe(
      'not-found',
    );
  });
});

describe('an OMITTED reference (FR-032, FR-034)', () => {
  it('uses the one ongoing incident and marks that it assumed (so the caller can say so)', () => {
    const res = resolveIncidentReference({ kind: 'omitted' }, [acme42, acme7]);
    expect(res).toMatchObject({ kind: 'one', assumed: true });
    if (res.kind !== 'one') return;
    expect(res.incident.ref.displayId).toBe('Acme 42');
  });

  it('asks which one when several are ongoing — never chooses', () => {
    const res = resolveIncidentReference({ kind: 'omitted' }, [acme42, acme43, acme7]);
    expect(res.kind).toBe('choose');
    if (res.kind !== 'choose') return;
    expect(res.candidates.map((c) => c.incident)).toEqual(['Acme 43', 'Acme 42']);
    expect(res.candidates.every((c) => c.lifecycle === 'ongoing')).toBe(true);
  });

  it('answers no-ongoing explicitly rather than erroring or fabricating', () => {
    expect(resolveIncidentReference({ kind: 'omitted' }, [acme7]).kind).toBe('no-ongoing');
    expect(resolveIncidentReference({ kind: 'omitted' }, []).kind).toBe('no-ongoing');
  });
});

// ---------------------------------------------------------------------------
// Feature 081 — the archived lifecycle (FR-004) and classifier ripple checks
// ---------------------------------------------------------------------------

describe('feature 081 — lifecycleOf, the ONE classifier', () => {
  it.each([
    ['archived', 'archived'],
    ['ARCHIVED and done', 'archived'],
    ['closed', 'closed'],
    ['resolved — rollback', 'resolved'],
    ['open', 'ongoing'],
    ['investigating', 'ongoing'],
    [null, 'ongoing'],
    ['mitigated', 'ongoing'], // no keyword → honestly ongoing (spec edge case)
  ])('classifies %p as %s', (status, expected) => {
    expect(lifecycleOf(status as string | null)).toBe(expected);
  });

  it('archived checks before closed, so "archived (closed by demo)" is archived', () => {
    expect(lifecycleOf('archived (closed by demo)')).toBe('archived');
  });
});

describe('feature 081 — archived incidents in reference resolution', () => {
  const archived = {
    incidentId: 'incident-1',
    ref: { displayId: 'Acme 1', number: 1, title: 'Guided demo incident' },
    lifecycle: 'archived' as const,
  };

  it('is never auto-assumed as "the only ongoing incident" (the defect fixed)', () => {
    expect(resolveIncidentReference({ kind: 'omitted' }, [archived]).kind).toBe('no-ongoing');
  });

  it('still resolves by exact number, labeled archived', () => {
    const res = resolveIncidentReference({ kind: 'number', number: 1 }, [archived]);
    expect(res.kind).toBe('one');
    if (res.kind !== 'one') return;
    expect(res.incident.lifecycle).toBe('archived');
  });
});
