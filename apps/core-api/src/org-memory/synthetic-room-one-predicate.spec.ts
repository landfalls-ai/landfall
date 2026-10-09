// synthetic-room-one-predicate.spec.ts: specs/20261002-second-brain-learning-cycle,
// review round 2026-10-02 (R10). A structural guard, the same mechanism as
// `diagnosis-launcher-only.spec.ts`: three places decide "this is not a real
// incident" (the learning pass, the room-open offer, and Beacon's memory
// query), and they must decide it with ONE predicate. Before the review each
// had its own idea, and two of them recorded uses of beliefs in demo rooms.
//
// The behaviour of the predicate is covered in `libs/org-memory/test/
// synthetic.spec.ts`, and of two of its callers in `org-learning.service.spec.ts`
// and `related-incidents.service.spec.ts`. The third caller sits inside the
// diagnosis run's tool closure, which no unit harness reaches, so its guard is
// asserted on the source.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..');
const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8');
const code = (text: string): string[] => text.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));

describe('one shared predicate for a demo or practice room (R10)', () => {
  const callers = ['org-memory/org-learning.service.ts', 'org-memory/related-incidents.service.ts', 'diagnosis/diagnosis.service.ts'];

  it.each(callers)('%s decides it with isSyntheticRoom from @landfall/org-memory', (rel) => {
    const text = read(rel);
    expect(text).toMatch(/import \{[^}]*\bisSyntheticRoom\b[^}]*\} from '@landfall\/org-memory'/);
    expect(code(text).some((l) => /isSyntheticRoom\(/.test(l))).toBe(true);
  });

  it.each(callers)('%s does not look at the marker events itself', (rel) => {
    const lines = code(read(rel));
    expect(lines.filter((l) => /['"]demo\.marked['"]|['"]practice\.marked['"]/.test(l))).toEqual([]);
  });

  it('the diagnosis run records a citation only when the room is not synthetic', () => {
    const lines = code(read('diagnosis/diagnosis.service.ts'));
    const writes = lines.map((l, i) => (/\.recordCitation\(/.test(l) ? i : -1)).filter((i) => i >= 0);
    expect(writes.length).toBeGreaterThan(0);
    for (const i of writes) {
      // The guard opens within the few lines above the write.
      expect(lines.slice(Math.max(0, i - 6), i).some((l) => /if \(!syntheticRoom\)/.test(l))).toBe(true);
    }
    expect(lines.some((l) => /const syntheticRoom = isSyntheticRoom\(rawTimeline\)/.test(l))).toBe(true);
  });
});
