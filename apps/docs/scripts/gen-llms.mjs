#!/usr/bin/env node
// Generates dist/llms.txt from the page registry in src/nav.ts, run by the
// docs `build` target after gen-sitemap.mjs (apps/docs/project.json).
//
// llms.txt is the index an AI coding agent reads when it works inside this
// site on someone's behalf (Mintlify measured 0.11 broken retrievals per task
// with it against 2.23 without, see specs/20261019-site-alignment/research.md,
// section 4). Crawlers mostly ignore the file, so it claims nothing about
// search ranking. Like the sitemap, it is GENERATED from nav.ts so a page
// cannot ship without an entry, and like gen-sitemap.mjs it extracts the
// registry with regexes rather than a TypeScript loader (zero dependencies),
// so the failure mode is LOUD: fewer entries than paths, or fewer than
// EXPECTED_MIN, fails the build.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const navSource = readFileSync(join(here, '..', 'src', 'nav.ts'), 'utf8');
const distDir = join(here, '..', 'dist');

const EXPECTED_MIN = 21;
const ORIGIN = 'https://docs.landfalls.ai';

// A JS string literal, single or double quoted, with backslash escapes.
const STR = String.raw`('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")`;
// One registry entry: its fields appear in this order in every entry
// (path, label, section, [group], title, description). Line comments may sit
// between `description:` and its string.
const ENTRY = new RegExp(
  String.raw`^\s*path:\s*${STR},[\s\S]*?label:\s*${STR},[\s\S]*?section:\s*${STR},[\s\S]*?title:\s*(?:\/\/[^\n]*\n\s*)*${STR},[\s\S]*?description:\s*(?:\/\/[^\n]*\n\s*)*${STR},`,
  'gm',
);

/** Unquote a literal, resolving the escapes nav.ts uses. */
function unquote(lit) {
  return lit.slice(1, -1).replace(/\\(['"\\])/g, '$1');
}

const paths = [...navSource.matchAll(/^\s*path:\s*'([^']*)'/gm)].map((m) => m[1]);
const entries = [...navSource.matchAll(ENTRY)].map((m) => ({
  path: unquote(m[1]),
  label: unquote(m[2]),
  section: unquote(m[3]),
  title: unquote(m[4]),
  description: unquote(m[5]),
}));

if (entries.length < EXPECTED_MIN || entries.length !== paths.length) {
  console.error(
    `gen-llms: extracted ${entries.length} entries but ${paths.length} paths from src/nav.ts ` +
      `(expected at least ${EXPECTED_MIN}, and one entry per path). nav.ts's shape probably ` +
      `changed; fix ENTRY here rather than shipping a partial llms.txt.`,
  );
  process.exit(1);
}
if (!existsSync(distDir)) {
  console.error('gen-llms: dist/ does not exist. Run this after `vite build`.');
  process.exit(1);
}
const dash = entries.findIndex((e) => /[\u2013\u2014]/.test(e.title + e.description));
if (dash !== -1) {
  console.error(`gen-llms: an em or en dash in the entry for ${entries[dash].path}.`);
  process.exit(1);
}

const index = entries.find((e) => e.path === '/');
const sections = [];
for (const e of entries) {
  if (e.path === '/') continue;
  let s = sections.find((x) => x.name === e.section);
  if (!s) {
    s = { name: e.section, entries: [] };
    sections.push(s);
  }
  s.entries.push(e);
}

const lines = [
  '# Landfall Docs',
  '',
  `> ${index.description}`,
  '',
  'Landfall is a hosted war room for live incidents. Each responder\'s own coding agent (Claude Code,',
  'Codex CLI, Cursor, VS Code, Claude Desktop, Windsurf) joins it over MCP through the open-source',
  '`landfall` CLI. A finding or hypothesis a coding agent shares is staged until the room admits it.',
  'Landfall suggests fixes and never runs a change. Every page below is served as HTML at the URL',
  'given; the sitemap is at /sitemap.xml.',
  '',
];
for (const s of sections) {
  lines.push(`## ${s.name}`, '');
  for (const e of s.entries) {
    lines.push(`- [${e.label}](${ORIGIN}${e.path}): ${e.description}`);
  }
  lines.push('');
}

writeFileSync(join(distDir, 'llms.txt'), lines.join('\n'));
console.log(`gen-llms: wrote llms.txt with ${entries.length} entries.`);
