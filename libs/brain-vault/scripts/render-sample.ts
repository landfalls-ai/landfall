// render-sample.ts: one real export, end to end, outside any test runner
// (specs/20261002-second-brain-vault, task B5).
//
// It renders a realistic brain (two incidents, one lesson both support with
// three quoted findings, a contested pair, a retired lesson, two resources
// and a dependency assumed from incidents, one known resource, two
// improvements), zips it the way the download route does, unzips the archive
// into a temporary folder, and checks THE FILES ON DISK: every wiki link
// names a file that exists, every block link names a block that exists, the
// canvas points at pages that exist, and the properties, views and canvas
// parse. Then it copies the unzipped vault to
// `specs/20261002-second-brain-vault/verification/sample-vault/`, so a person
// can open that folder in Obsidian.
//
// Run from the repository root:
//
//   pnpm exec ts-node --project libs/brain-vault/tsconfig.spec.json \
//     libs/brain-vault/scripts/render-sample.ts
//
// Exits 1 and says why when anything does not hold.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { parse as parseYaml } from 'yaml';
import { hasUuid, renderVault, wikiLinksIn } from '../src';
import { sampleInput } from '../test/fixture';

const ROOT = join(__dirname, '..', '..', '..');

const TOP = 'acme-incident-memory';
const failures: string[] = [];
const fail = (message: string): void => {
  failures.push(message);
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// 1. Render, with ids (the download) and without (the connector).
const input = sampleInput();
const files = renderVault(input, { ids: 'include' });
const again = renderVault(sampleInput(), { ids: 'include' });
if (JSON.stringify(files) !== JSON.stringify(again)) fail('two renders of the same input differ');
for (const file of renderVault(sampleInput(), { ids: 'omit' })) {
  if (hasUuid(file.content) || hasUuid(file.path)) fail(`ids omitted, yet ${file.path} carries a UUID`);
}

// 2. Zip under one top folder, as GET /o/:slug/memory/vault/archive does.
const entries: Record<string, Uint8Array> = {};
for (const file of files) entries[`${TOP}/${file.path}`] = strToU8(file.content);
const archive = zipSync(entries, { level: 6, mtime: new Date(input.generatedAt) });

// 3. Unzip into a temporary folder: real files, real names.
const temp = mkdtempSync(join(tmpdir(), 'incident-memory-'));
const unzipped = unzipSync(archive);
for (const [name, bytes] of Object.entries(unzipped)) {
  if (name.endsWith('/')) continue;
  if (!name.startsWith(`${TOP}/`)) fail(`${name} is not under ${TOP}/`);
  const target = join(temp, ...name.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}
const vaultDir = join(temp, TOP);
const onDisk = walk(vaultDir).map((full) => relative(vaultDir, full).split(sep).join('/'));
if (onDisk.length !== files.length) fail(`${files.length} files rendered, ${onDisk.length} on disk`);

// 4. Check the files on disk.
const read = (path: string): string => readFileSync(join(vaultDir, ...path.split('/')), 'utf8');
const exists = (path: string): boolean => existsSync(join(vaultDir, ...path.split('/')));
let links = 0;
let blockLinks = 0;
let pagesWithProperties = 0;
for (const path of onDisk.filter((p) => p.endsWith('.md'))) {
  const content = read(path);
  for (const link of wikiLinksIn(content)) {
    const target = link.target === '' ? path : exists(`${link.target}.md`) ? `${link.target}.md` : exists(link.target) ? link.target : null;
    if (!target) {
      fail(`${path}: [[${link.target}]] names no file`);
      continue;
    }
    links += 1;
    if (link.anchor?.startsWith('^')) {
      blockLinks += 1;
      if (!read(target).split('\n').includes(link.anchor)) fail(`${path}: block ${link.anchor} is not on ${target}`);
    }
  }
  if (content.startsWith('---\n')) {
    pagesWithProperties += 1;
    try {
      const properties = parseYaml(content.slice(4, content.indexOf('\n---\n', 3))) as Record<string, unknown>;
      for (const [name, value] of Object.entries(properties)) {
        const flat = Array.isArray(value) ? value.every((v) => typeof v === 'string') : ['string', 'number', 'boolean'].includes(typeof value);
        if (!flat) fail(`${path}: property ${name} is not flat`);
      }
    } catch (e) {
      fail(`${path}: properties do not parse as YAML: ${(e as Error).message}`);
    }
  }
}
for (const path of onDisk.filter((p) => p.endsWith('.base'))) {
  try {
    const base = parseYaml(read(path)) as { views?: unknown[] };
    if (!Array.isArray(base.views) || base.views.length === 0) fail(`${path}: no views`);
  } catch (e) {
    fail(`${path}: does not parse as YAML: ${(e as Error).message}`);
  }
}
const canvas = JSON.parse(read('maps/Architecture.canvas')) as { nodes: Array<{ id: string; file: string; subpath?: string }>; edges: Array<{ fromNode: string; toNode: string }> };
const nodeIds = new Set(canvas.nodes.map((n) => n.id));
for (const node of canvas.nodes) {
  if (!exists(node.file)) fail(`canvas: ${node.file} names no file`);
  const block = node.subpath?.startsWith('#^') ? node.subpath.slice(2) : null;
  if (block && !new RegExp(` \\^${block}$`, 'm').test(read(node.file))) fail(`canvas: ${node.file} has no block ^${block}`);
}
for (const edge of canvas.edges) if (!nodeIds.has(edge.fromNode) || !nodeIds.has(edge.toNode)) fail('canvas: an edge names a node that is not there');
JSON.parse(read('.obsidian/types.json'));
for (const required of ['Start here.md', 'AGENTS.md', 'index.md', 'log.md', 'health.md', 'notes/README.md', 'views/Lessons.base', 'maps/Architecture.canvas', 'skills/brain-query/SKILL.md', '.obsidian/types.json']) {
  if (!exists(required)) fail(`missing ${required}`);
}

// 5. Keep the unzipped vault in the feature's folder, for a person to open.
const sample = join(ROOT, 'specs', '20261002-second-brain-vault', 'verification', 'sample-vault');
if (failures.length === 0) {
  rmSync(sample, { recursive: true, force: true });
  cpSync(vaultDir, sample, { recursive: true });
}
rmSync(temp, { recursive: true, force: true });

// Counted by what a page IS: a redirect page sits under lessons/ and is not a lesson.
const count = (kind: string): number => files.filter((f) => f.kind === kind && onDisk.includes(f.path)).length;
for (const file of files) {
  const bytes = Math.max(...file.path.split('/').map((segment) => Buffer.byteLength(segment, 'utf8')));
  if (bytes > 255) fail(`${file.path}: a name of ${bytes} bytes does not fit a file system`);
}
process.stdout.write(
  [
    `archive: ${archive.length} bytes, ${files.length} files under ${TOP}/`,
    `pages: ${count('lesson')} lessons, ${count('resource')} resources, ${count('incident')} incidents, ${count('improvement')} improvements, ${count('redirect')} redirect page(s)`,
    `links: ${links} wiki links resolve to files on disk, ${blockLinks} of them to an evidence block`,
    `properties: ${pagesWithProperties} pages parse as flat YAML`,
    `canvas: ${canvas.nodes.length} file nodes, ${canvas.edges.length} labelled edge(s)`,
    failures.length === 0 ? `ok: sample vault written to ${relative(ROOT, sample)}` : `FAILED:\n  ${failures.join('\n  ')}`,
    '',
  ].join('\n'),
);
process.exit(failures.length === 0 ? 0 : 1);
