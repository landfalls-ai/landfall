#!/usr/bin/env node
// Checks the campaign codes before anyone builds a campaign with them.
//
// Run from anywhere: node specs/20261006-landing-review/ad-test/check-codes.mjs
//
// It reads every landfalls.ai URL in utm-codebook.md and fails (exit 1) when:
//   - a URL carries a query key other than the five utm_* keys;
//   - a value breaks the site rule (^[a-z0-9._-]{1,64}$, decision M2) or the stricter
//     authoring rule (^[a-z0-9][a-z0-9_-]{0,39}$);
//   - a campaign is not one of the eight paid codes, the six org1 codes, the twenty org2 codes or
//     the test code, or its source, medium and content do not match what the codebook says that
//     code is;
//   - a paid, org1 or org2 code is missing from the URL lists, or listed twice;
//   - a landfalls.ai URL in apps/marketing/social/x-post-queue.md, x-campaign.md or
//     linkedin-campaign.md differs from the codebook's, or an org1 or org2 code is carried by no post;
//   - a post in the X queue or the X campaign (one blockquote block) runs past 280 characters,
//     with every link counted as 23;
//   - any file in this kit, the three social files or the creatives' sources contains an em or en dash.
// No dependencies; plain Node.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const codebook = readFileSync(join(here, 'utm-codebook.md'), 'utf8');
const social = join(repoRoot, 'apps', 'marketing', 'social');
const queuePath = join(social, 'x-post-queue.md');
const xCampaignPath = join(social, 'x-campaign.md');
const liCampaignPath = join(social, 'linkedin-campaign.md');
const queue = readFileSync(queuePath, 'utf8');
const xCampaign = readFileSync(xCampaignPath, 'utf8');
const liCampaign = readFileSync(liCampaignPath, 'utf8');

const SITE_RULE = /^[a-z0-9._-]{1,64}$/;
const AUTHOR_RULE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const ALLOWED_KEYS = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']);
const X_LIMIT = 280;
const LINK_LENGTH = 23;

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
// Campaign 2: source, then the exact utm_content (the asset), per the codebook's table.
const CAMPAIGN = {
  'org2-x-profile': ['x', 'profile'],
  'org2-x-t1': ['x', 'thread'],
  'org2-x-v01': ['x', 'video-v01'],
  'org2-x-v02': ['x', 'video-v02'],
  'org2-x-v03': ['x', 'video-v03'],
  'org2-x-v08': ['x', 'video-v08'],
  'org2-li-l1': ['linkedin', 'text'],
  'org2-li-l2': ['linkedin', 'doc-agents'],
  'org2-li-l3': ['linkedin', 'text'],
  'org2-li-l4': ['linkedin', 'text'],
  'org2-li-l6': ['linkedin', 'text'],
  'org2-li-l7v': ['linkedin', 'video-v01'],
  'org2-li-l7i': ['linkedin', 'image-a'],
  'org2-li-l8': ['linkedin', 'text'],
  'org2-li-l10': ['linkedin', 'text'],
  'org2-li-l11': ['linkedin', 'text'],
  'org2-li-l12': ['linkedin', 'text'],
  'org2-li-pd2': ['linkedin', 'doc-agents'],
  'org2-li-pv01': ['linkedin', 'video-v01'],
  'org2-li-pv03': ['linkedin', 'video-v03'],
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
  } else if (CAMPAIGN[campaign]) {
    const [src, asset] = CAMPAIGN[campaign];
    if (source !== src || medium !== 'organic_social' || content !== asset) {
      errors.push(`${raw}: ${campaign} must be ${src} / organic_social / ${asset}`);
    }
  } else if (campaign === 'poc1-test') {
    if (source !== 'test' || medium !== 'test') errors.push(`${raw}: poc1-test must be test / test`);
  } else {
    errors.push(`${raw}: campaign ${campaign || '(none)'} is not in the codebook`);
  }
  if (p.get('utm_term')) errors.push(`${raw}: utm_term is not used`);
  seen.set(campaign, (seen.get(campaign) ?? 0) + 1);
}

for (const code of [...Object.keys(PAID), ...Object.keys(ORGANIC), ...Object.keys(CAMPAIGN), 'poc1-test']) {
  const n = seen.get(code) ?? 0;
  if (n !== 1) errors.push(`${code}: listed ${n} times in the URL blocks, expected exactly once`);
}

// Every landfalls.ai URL in a social file is a codebook URL, character for character.
const codebookUrls = new Set(codebook.match(urlPattern) ?? []);
const socialFiles = [
  ['x-post-queue.md', queue],
  ['x-campaign.md', xCampaign],
  ['linkedin-campaign.md', liCampaign],
];
const socialUrls = [];
for (const [label, text] of socialFiles) {
  for (const raw of text.match(urlPattern) ?? []) {
    socialUrls.push(raw);
    if (!codebookUrls.has(raw)) errors.push(`${label}: ${raw} is not a codebook URL`);
  }
}
for (const code of Object.keys(ORGANIC)) {
  if (!(queue.match(urlPattern) ?? []).some((u) => u.includes(`utm_campaign=${code}&`))) {
    errors.push(`x-post-queue.md: no post carries ${code}`);
  }
}
for (const code of Object.keys(CAMPAIGN)) {
  if (!socialUrls.some((u) => u.includes(`utm_campaign=${code}&`))) {
    errors.push(`campaign files: no post carries ${code}`);
  }
}

// Every X post (one blockquote block) fits in 280 characters, a link counted as 23. A block whose
// label line starts with "LinkedIn" (the org1 LinkedIn posts kept in the queue) is not an X post.
function xPosts(text) {
  const posts = [];
  let current = null;
  let label = '';
  let skip = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('>')) {
      if (current === null) skip = label.startsWith('LinkedIn');
      const body = line.replace(/^>\s?/, '');
      current = current ? `${current}\n${body}` : body;
    } else {
      if (current !== null && !skip) posts.push(current);
      current = null;
      if (line.trim()) label = line.trim();
    }
  }
  if (current !== null && !skip) posts.push(current);
  return posts;
}
function xLength(post) {
  return [...post.replace(/https?:\/\/\S+/g, 'x'.repeat(LINK_LENGTH))].length;
}
let xChecked = 0;
for (const [label, text] of [['x-post-queue.md', queue], ['x-campaign.md', xCampaign]]) {
  for (const post of xPosts(text)) {
    xChecked++;
    const n = xLength(post);
    if (n > X_LIMIT) errors.push(`${label}: a post is ${n} characters: ${JSON.stringify(post.slice(0, 60))}`);
  }
}

// No em or en dash anywhere people might copy from.
const creatives = join(social, 'creatives');
const dashFiles = [
  ...readdirSync(here).filter((f) => f.endsWith('.md')).map((f) => join(here, f)),
  queuePath,
  xCampaignPath,
  liCampaignPath,
  ...readdirSync(creatives).filter((f) => f.endsWith('.md') || f.endsWith('.html')).map((f) => join(creatives, f)),
];
for (const file of dashFiles) {
  const text = readFileSync(file, 'utf8');
  const at = text.search(/[–—]/); // en dash, em dash
  if (at !== -1) errors.push(`${file}: em or en dash near ${JSON.stringify(text.slice(Math.max(0, at - 40), at + 10))}`);
}

if (errors.length) {
  for (const e of errors) console.error(`check-codes: ${e}`);
  process.exit(1);
}
console.log(
  `check-codes: ${codebookUrls.size} URLs valid (8 paid, 6 org1, ${Object.keys(CAMPAIGN).length} org2, 1 test); ` +
    `${socialUrls.length} social URLs match; ${xChecked} X posts within ${X_LIMIT}; no dashes in ${dashFiles.length} files.`,
);
