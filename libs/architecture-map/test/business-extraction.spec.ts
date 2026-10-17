import { checkArchitectureUploadPolicy } from '../src/policy';
import { isStatedIn, planBusinessExtraction } from '../src/business-extraction';
import type { ArchitectureElement } from '../src/types';

const redact = (s: string) => s.replace(/AKIA[A-Z0-9]{16}/g, '[REDACTED]');
const existing = (id: string, title: string, elementType: ArchitectureElement['elementType'] = 'service') => ({ id, elementKey: title.toLowerCase(), title, status: 'active' as const, elementType });
const DOC = 'Checkout lets customers pay. It depends on payments-api and on the Fraud review process. Fraud review depends on risk-engine.';

describe('planBusinessExtraction', () => {
  it('plans processes and resolves links to existing elements and to processes in the same document', () => {
    const plan = planBusinessExtraction(
      {
        processes: [
          { title: 'Checkout', summary: 'Customers pay', criticalityTier: 1, rtoMinutes: 30, dependsOn: ['payments-api', 'Fraud review'] },
          { title: 'Fraud review', dependsOn: ['risk-engine'] },
        ],
      },
      { documentText: DOC, existing: [existing('e1', 'payments-api'), existing('e2', 'risk-engine')], redact },
    );
    expect(plan.processes.map((p) => p.title)).toEqual(['Checkout', 'Fraud review']);
    expect(plan.processes[0].profile).toMatchObject({ criticalityTier: 1, rtoMinutes: 30 });
    expect(plan.links).toEqual([
      { processKey: 'checkout', target: { kind: 'element', elementId: 'e1' }, targetTitle: 'payments-api' },
      { processKey: 'checkout', target: { kind: 'process', processKey: 'fraud review' }, targetTitle: 'Fraud review' },
      { processKey: 'fraud review', target: { kind: 'element', elementId: 'e2' }, targetTitle: 'risk-engine' },
    ]);
    expect(plan.dropped).toEqual({ processes: [], links: [] });
  });

  it('drops a process the document never mentions (a fabricated or injected one)', () => {
    const plan = planBusinessExtraction({ processes: [{ title: 'Checkout' }, { title: 'Wire transfer approval' }] }, { documentText: DOC, existing: [], redact });
    expect(plan.processes.map((p) => p.title)).toEqual(['Checkout']);
    expect(plan.dropped.processes).toEqual(['Wire transfer approval']);
  });

  it('drops a dependency the document never states and one that resolves to nothing, without creating anything', () => {
    const plan = planBusinessExtraction(
      { processes: [{ title: 'Checkout', dependsOn: ['ledger-db', 'payments-api'] }] },
      { documentText: DOC, existing: [], redact },
    );
    expect(plan.links).toEqual([]);
    expect(plan.dropped.links).toEqual(['Checkout > ledger-db', 'Checkout > payments-api']);
  });

  it('does not check the text for an image (no text to check)', () => {
    const plan = planBusinessExtraction({ processes: [{ title: 'Checkout', dependsOn: ['payments-api'] }] }, { documentText: '', existing: [existing('e1', 'payments-api')], redact });
    expect(plan.processes).toHaveLength(1);
    expect(plan.links).toHaveLength(1);
  });

  it('keeps a process whose tier or target is out of range, with text fields only', () => {
    const plan = planBusinessExtraction({ processes: [{ title: 'Checkout', criticalityTier: 9, rtoMinutes: -1, owner: 'Payments' }] }, { documentText: DOC, existing: [], redact });
    expect(plan.processes[0].profile).toEqual({ owner: 'Payments', criticalityTier: null, rtoMinutes: null, workaround: null, affectedWho: null });
  });

  it('redacts secrets in titles, summaries and profile text', () => {
    const plan = planBusinessExtraction(
      { processes: [{ title: 'Checkout', summary: 'key AKIAABCDEFGHIJKLMNOP', workaround: 'use AKIAABCDEFGHIJKLMNOP' }] },
      { documentText: DOC, existing: [], redact },
    );
    expect(plan.processes[0].summary).toBe('key [REDACTED]');
    expect(plan.processes[0].profile.workaround).toBe('use [REDACTED]');
  });

  it('merges duplicates, ignores deleted elements, never links a process to itself, and bounds its input', () => {
    const plan = planBusinessExtraction(
      { processes: [{ title: 'Checkout', dependsOn: ['Checkout', 'payments-api', 'payments-api'] }, { title: 'checkout' }] },
      { documentText: DOC, existing: [{ ...existing('e1', 'payments-api'), status: 'deleted' as never }], redact },
    );
    expect(plan.processes).toHaveLength(1);
    expect(plan.links).toEqual([]);
    const many = Array.from({ length: 150 }, (_, i) => ({ title: `Checkout ${i}` }));
    expect(planBusinessExtraction({ processes: many }, { documentText: '', existing: [], redact }).processes).toHaveLength(100);
  });

  it('tolerates a malformed extraction', () => {
    expect(planBusinessExtraction(undefined as never, { documentText: DOC, existing: [], redact }).processes).toEqual([]);
    expect(planBusinessExtraction({ processes: [{ title: '   ' }, { title: 42 as never }] }, { documentText: '', existing: [], redact }).processes).toEqual([]);
  });
});

describe('isStatedIn', () => {
  it('is case, spacing and Unicode-form insensitive', () => {
    expect(isStatedIn('The  CHECKOUT flow', 'checkout flow')).toBe(true);
    expect(isStatedIn('The checkout flow', 'refunds')).toBe(false);
  });
});

describe('checkArchitectureUploadPolicy: business domain', () => {
  const base = { contentType: 'text/markdown', size: 100, supersedesSourceIdExists: true };
  it('rejects business while the feature is off, with the original message', () => {
    const r = checkArchitectureUploadPolicy({ ...base, domain: 'business' });
    expect(r).toEqual({ ok: false, code: 'missing_domain', reason: 'domain must be one of code, infrastructure, security' });
  });
  it('accepts business when allowed, and still accepts the other three', () => {
    expect(checkArchitectureUploadPolicy({ ...base, domain: 'business', allowBusinessDomain: true }).ok).toBe(true);
    expect(checkArchitectureUploadPolicy({ ...base, domain: 'security' }).ok).toBe(true);
  });
  it('still rejects an unknown domain when allowed', () => {
    expect(checkArchitectureUploadPolicy({ ...base, domain: 'finance', allowBusinessDomain: true }).ok).toBe(false);
  });
});
