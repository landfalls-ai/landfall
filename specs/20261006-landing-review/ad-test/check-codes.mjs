#!/usr/bin/env node
// Checks the ad test's campaign codes before anyone builds a campaign with them.
//
// Run from anywhere: node specs/20261006-landing-review/ad-test/check-codes.mjs
//
// It reads every landfalls.ai URL in utm-codebook.md and fails (exit 1) when:
//   - a URL carries a query key other than the five utm_* keys;
//   - a value breaks the site rule (^[a-z0-9._-]{1,64}$, decision M2) or the stricter
//     authoring rule (^[a-z0-9][a-z0-9_-]{0,39}$);
//   - a campaign is not one of the eight paid codes, the six org1 codes or the test code,
//     or its source and medium do not match what the codebook says that code is;
//   - a paid or org1 code is missing from the URL lists, or listed twice;
//   - an org1 URL in apps/marketing/social/x-post-queue.md differs from the codebook's;
//   - any file in this kit, or the post queue, contains an em or en dash.
// No dependencies; plain Node.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const codebook = readFileSync(join(here, 'utm-codebook.md'), 'utf8');
const queuePath = join(repoRoot, 'apps', 'marketing', 'social', 'x-post-queue.md');
const queue = readFileSync(queuePath, 'utf8');

const SITE_RULE = /^[a-z0-9._-]{1,64}$/;
const AUTHOR_RULE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const ALLOWED_KEYS = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']);

const PAID = {
  'poc1-rd-sre-a': ['reddit', 'a'],
  'poc1-rd-sre-b': ['reddit', 'b'],
  'poc1-rd-sre-c': ['reddit', 'c'],
  'poc1-rd-sys-a': ['reddit', 'a'],
  'poc1-rd-sys-c': ['reddit', 'c'],
  'poc1-li-il-a': ['linkedin', 'a'],
  'poc1-li-il-b': ['linkedin', 'b'],
  'poc1-li-il-c': ['linkedin', 'c'],
};
const ORGANIC = {
  'org1-x-a': ['x', 'a'],
  'org1-x-b': ['x', 'b'],
  'org1-x-c': ['x', 'c'],
  'org1-li-a': ['linkedin', 'a'],
  'org1-li-b': ['linkedin', 'b'],
  'org1-li-c': ['linkedin', 'c'],
};

const errors = [];
const seen = new Map();
const urlPattern = /https:\/\/landfalls\.ai\/\?[^\s`)]+/g;

for (const raw of codebook.match(urlPattern) ?? []) {
  const url = new URL(raw);
  if (url.hash) errors.push(`${raw}: carries a fragment`);
  const p = url.searchParams;
  for (const key of p.keys()) {
    if (!ALLOWED_KEYS.has(key)) errors.push(`${raw}: key ${key} is not one of the five utm_* keys`);
  }
  for (const [key, value] of p.entries()) {
    if (!SITE_RULE.test(value)) errors.push(`${raw}: ${key}=${value} breaks the site rule`);
    if (!AUTHOR_RULE.test(value)) errors.push(`${raw}: ${key}=${value} breaks the authoring rule`);
  }
  const campaign = p.get('utm_campaign') ?? '';
  const source = p.get('utm_source');
  const medium = p.get('utm_medium');
  const content = p.get('utm_content');
  if (PAID[campaign]) {
    const [src, angle] = PAID[campaign];
    if (source !== src || medium !== 'paid_social' || content !== `${angle}-img1`) {
      errors.push(`${raw}: ${campaign} must be ${src} / paid_social / ${angle}-img1`);
    }
  } else if (ORGANIC[campaign]) {
    const [src, angle] = ORGANIC[campaign];
    if (source !== src || medium !== 'organic_social' || content !== `${angle}-img1`) {
      errors.push(`${raw}: ${campaign} must be ${src} / organic_social / ${angle}-img1`);
    }
  } else if (campaign === 'poc1-test') {
    if (source !== 'test' || medium !== 'test') errors.push(`${raw}: poc1-test must be test / test`);
  } else {
    errors.push(`${raw}: campaign ${campaign || '(none)'} is not in the codebook`);
  }
  if (p.get('utm_term')) errors.push(`${raw}: utm_term is not used in this test`);
  seen.set(campaign, (seen.get(campaign) ?? 0) + 1);
}

for (const code of [...Object.keys(PAID), ...Object.keys(ORGANIC), 'poc1-test']) {
  const n = seen.get(code) ?? 0;
  if (n !== 1) errors.push(`${code}: listed ${n} times in the URL blocks, expected exactly once`);
}

const codebookUrls = new Set(codebook.match(urlPattern) ?? []);
const queueUrls = queue.match(urlPattern) ?? [];
for (const raw of queueUrls) {
  if (!codebookUrls.has(raw)) errors.push(`x-post-queue.md: ${raw} is not a codebook URL`);
}
for (const code of Object.keys(ORGANIC)) {
  if (!queueUrls.some((u) => u.includes(`utm_campaign=${code}&`))) {
    errors.push(`x-post-queue.md: no post carries ${code}`);
  }
}

const dashFiles = [
  ...readdirSync(here).filter((f) => f.endsWith('.md')).map((f) => join(here, f)),
  queuePath,
];
for (const file of dashFiles) {
  const text = readFileSync(file, 'utf8');
  const at = text.search(/[\u2013\u2014]/); // en dash, em dash
  if (at !== -1) errors.push(`${file}: em or en dash near ${JSON.stringify(text.slice(Math.max(0, at - 40), at + 10))}`);
}

if (errors.length) {
  for (const e of errors) console.error(`check-codes: ${e}`);
  process.exit(1);
}
console.log(
  `check-codes: ${codebookUrls.size} URLs valid (8 paid, 6 org1, 1 test); ` +
    `${queueUrls.length} queue URLs match; no dashes in ${dashFiles.length} files.`,
);
