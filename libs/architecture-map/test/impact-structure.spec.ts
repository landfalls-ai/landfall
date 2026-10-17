// impact-structure.spec.ts — specs/20261017-business-process-impact, T035/T036.
// The traversal is pure and bounded; these pin that as properties, not as intentions.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeBusinessImpact } from '../src/impact';
import type { ArchitectureElement, ArchitectureRelationship } from '../src/types';

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

describe('structure', () => {
  it('impact.ts imports only its own types: no model, clock, I/O or randomness', () => {
    const src = read('src/impact.ts');
    const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
    // impact-reports is pure too (next test). `new Date(ms)` only formats a given time; reading the clock
    // (`Date.now`, a bare `new Date()`) stays forbidden: the current time arrives only as the `asOf` input.
    expect(imports.sort()).toEqual(['./impact-reports', './types']);
    expect(src).not.toMatch(/Date\.now|new Date\(\)|Math\.random|process\.env|fetch\(|await /);
  });

  it('impact-reports.ts and business-extraction.ts do no I/O either', () => {
    for (const f of ['src/impact-reports.ts', 'src/slo-evidence.ts', 'src/catalog-checks.ts', 'src/incident-inputs.ts', 'src/business-updates.ts', 'src/business-extraction.ts', 'src/profile.ts']) {
      expect(read(f)).not.toMatch(/Date\.now|new Date\(|Math\.random|process\.env|fetch\(|await |node:/);
    }
  });

  it('the brief takes no new @landfall dependency: brief.ts has none, types.ts only its one existing type import', () => {
    const importsOf = (src: string) => [...new Set([...src.matchAll(/from '(@landfall\/[^']+)'/g)].map((m) => m[1]))];
    expect(importsOf(readFileSync(join(__dirname, '../../mcp-gateway/src/brief.ts'), 'utf8'))).toEqual([]);
    expect(importsOf(readFileSync(join(__dirname, '../../mcp-gateway/src/types.ts'), 'utf8'))).toEqual(['@landfall/edge-consolidation']);
  });
});

describe('performance (SC-002)', () => {
  const T = '2026-01-01T00:00:00Z';
  const el = (id: string, title: string, elementType: ArchitectureElement['elementType']): ArchitectureElement => ({
    id, tenantId: 't', elementType, externalKind: null, elementKey: id, title, summary: '', confidence: 'established', status: 'active', revision: 1,
    sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
  });
  const rel = (from: string, to: string): ArchitectureRelationship => ({
    id: `${from}>${to}`, tenantId: 't', fromElementId: from, toElementId: to, relationshipType: 'depends_on', relationshipKey: `${from}::${to}`,
    confidence: 'established', status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
  });

  it('200 processes, 1000 technical elements and 3000 links with 20 affected elements stay well under 50 ms', () => {
    const tech = Array.from({ length: 1000 }, (_, i) => el(`t${i}`, `svc-${i}`, 'service'));
    const procs = Array.from({ length: 200 }, (_, i) => el(`p${i}`, `Process ${i}`, 'business_process'));
    const rels: ArchitectureRelationship[] = [];
    for (let i = 1; i < 1000; i++) rels.push(rel(`t${i}`, `t${(i * 7) % i}`)); // a dense-ish technical web
    for (let i = 0; i < 200; i++) for (const k of [3, 17, 41]) rels.push(rel(`p${i}`, `t${(i * k) % 1000}`));
    while (rels.length < 3000) rels.push(rel(`t${rels.length % 1000}`, `t${(rels.length * 13) % 1000}`));
    const input = { elements: [...tech, ...procs], relationships: rels, affectedElementIds: Array.from({ length: 20 }, (_, i) => `t${i * 37}`), reports: [], claims: [], profiles: {} };

    computeBusinessImpact(input); // warm up
    const start = process.hrtime.bigint();
    const out = computeBusinessImpact(input);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    expect(out.entries.length).toBeLessThanOrEqual(25);
    expect(ms).toBeLessThan(50);
  });
});
