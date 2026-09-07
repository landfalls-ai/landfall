// no-execute-members.spec.ts — a source scan guarding Principle V at the code
// level (pluggable-core T110, research R20). Walks every .ts file under
// libs/remediation/src and apps/core-api/src/remediation, strips comments and
// string literals, and fails — naming the file and line — if any class or
// interface body declares a member named `execute`, `apply`, `applyRemediation`,
// `rollback` or `run`. `dryRun` is not `run`: the match is on the whole
// identifier.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const FORBIDDEN = new Set(['execute', 'apply', 'applyRemediation', 'rollback', 'run']);
const ROOTS = [resolve(__dirname, '../src'), resolve(__dirname, '../../../apps/core-api/src/remediation')];

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...tsFiles(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

/** Blank out comments and string/template literals, preserving line breaks. */
export function stripCommentsAndStrings(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  const keepNewlines = (s: string) => s.replace(/[^\n]/g, ' ');
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      i = end === -1 ? n : end;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += keepNewlines(source.slice(i, stop));
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && source[j] !== c) {
        if (source[j] === '\\') j++;
        j++;
      }
      out += keepNewlines(source.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

interface Violation {
  file: string;
  line: number;
  member: string;
}

const DECL = /\b(?:class|interface)\s+[A-Za-z_$][\w$]*[^{;]*\{/g;
const MEMBER =
  /^\s*(?:(?:public|private|protected|readonly|static|async|abstract|override|declare|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:\?|!)?\s*[(<:=]/;

/** Members declared at depth 1 of every class/interface body in `source`. */
export function findForbiddenMembers(source: string, file: string): Violation[] {
  const clean = stripCommentsAndStrings(source);
  const violations: Violation[] = [];
  let m: RegExpExecArray | null;
  while ((m = DECL.exec(clean)) !== null) {
    const bodyStart = m.index + m[0].length;
    let depth = 1;
    let j = bodyStart;
    let lineStart = bodyStart;
    let lineDepth = 1;
    for (; j < clean.length && depth > 0; j++) {
      const ch = clean[j];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '\n') {
        if (lineDepth === 1) check(clean.slice(lineStart, j), lineStart);
        lineStart = j + 1;
        lineDepth = depth;
      }
    }
    DECL.lastIndex = j;
  }
  return violations;

  function check(line: string, offset: number): void {
    const hit = MEMBER.exec(line);
    if (hit && FORBIDDEN.has(hit[1])) {
      const lineNo = clean.slice(0, offset).split('\n').length;
      violations.push({ file, line: lineNo, member: hit[1] });
    }
  }
}

describe('no execute-shaped member in the remediation sources (T110, Principle V)', () => {
  const files = ROOTS.flatMap((root) => tsFiles(root));

  it('scans both roots', () => {
    expect(files.some((f) => f.endsWith('adapter.ts'))).toBe(true);
    expect(files.some((f) => f.includes('resolve-remediation-adapter'))).toBe(true);
  });

  it('no class or interface declares execute / apply / applyRemediation / rollback / run', () => {
    const violations = files.flatMap((file) =>
      findForbiddenMembers(readFileSync(file, 'utf8'), relative(resolve(__dirname, '../../..'), file)),
    );
    const report = violations.map((v) => `${v.file}:${v.line} declares member "${v.member}"`).join('\n');
    expect(report).toBe('');
  });

  it('the scanner itself catches a forbidden member and ignores comments, strings and dryRun', () => {
    const sample = [
      '// execute() in a comment is fine',
      'const s = "apply: nothing";',
      'export interface Good { dryRun(p: X): Promise<Y>; }',
      'export class Bad implements Good {',
      '  async dryRun(p: X): Promise<Y> { return { run: 1 } as Y; }',
      '  /* rollback in a block comment */',
      '  private async rollback(): Promise<void> {}',
      '  execute = () => undefined;',
      '}',
    ].join('\n');
    const found = findForbiddenMembers(sample, 'sample.ts');
    expect(found).toEqual([
      { file: 'sample.ts', line: 7, member: 'rollback' },
      { file: 'sample.ts', line: 8, member: 'execute' },
    ]);
  });
});
