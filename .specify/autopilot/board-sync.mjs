#!/usr/bin/env node
// board-sync.mjs — reconcile GitHub issue LABELS onto the Projects v2 board.
//
// Why this exists: the remote stage-1/stage-2 agents run in a cloud sandbox whose
// GitHub token carries repo scope but NOT Projects v2 scope, so they cannot write
// board fields. They express their decisions as labels instead. This script runs
// locally (where `gh` does have `project` scope) and projects those labels onto
// the board. No PAT, no repo secret, one source of truth.
//
// Mapping:
//   priority:p0|p1|p2   -> board Priority field
//   validated:accepted  -> board Status: Backlog -> Ready   (queued for build)
//   needs-human         -> board Status: * -> Needs Human   (unconditional override)
//   (label removed)     -> board Status: Needs Human -> Ready, IF still open
//                          and no native GitHub workflow already moved it on
//                          (see the fallback section below for why this one
//                          rule exists and why it stops there)
//
// Idempotent: only issues an edit when the board value actually differs.
// Usage: node board-sync.mjs [--dry-run]

import { execFileSync } from 'node:child_process';

const OWNER = 'pickjonathan';
const REPO = 'landfalls-ai/landfall';
const PROJECT = '2';
const DRY = process.argv.includes('--dry-run');

const gh = (args) =>
  execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const ghJson = (args) => JSON.parse(gh(args));

// --- board schema: field ids + single-select option ids ----------------------
const { fields } = ghJson([
  'project', 'field-list', PROJECT, '--owner', OWNER, '--format', 'json',
]);
const field = (name) => {
  const f = fields.find((x) => x.name === name);
  if (!f) throw new Error(`board field '${name}' not found`);
  return f;
};
const optionId = (f, name) => {
  const o = (f.options ?? []).find((x) => x.name === name);
  if (!o) throw new Error(`option '${name}' not found on field '${f.name}'`);
  return o.id;
};

const priorityField = field('Priority');
const statusField = field('Status');

// --- current board state -----------------------------------------------------
const { items } = ghJson([
  'project', 'item-list', PROJECT, '--owner', OWNER, '--format', 'json',
  '--limit', '500',
]);
const byIssue = new Map();
for (const it of items) {
  const n = it.content?.number;
  if (n != null) byIssue.set(n, it);
}

// --- desired state, from labels ---------------------------------------------
const issues = ghJson([
  'issue', 'list', '--repo', REPO, '--state', 'open',
  '--label', 'validated:accepted', '--limit', '200',
  '--json', 'number,labels',
]);

const projectId = ghJson([
  'project', 'view', PROJECT, '--owner', OWNER, '--format', 'json',
]).id;

let edits = 0;
let skipped = 0;

const setField = (issueNumber, itemId, f, optName, current, label) => {
  if (current === optName) return false;
  console.log(`#${issueNumber}: ${label} ${current ?? '(unset)'} -> ${optName}`);
  if (!DRY) {
    gh([
      'project', 'item-edit', '--project-id', projectId, '--id', itemId,
      '--field-id', f.id, '--single-select-option-id', optionId(f, optName),
    ]);
  }
  return true;
};

for (const issue of issues) {
  const names = issue.labels.map((l) => l.name);
  const pri = ['p0', 'p1', 'p2']
    .map((p) => (names.includes(`priority:${p}`) ? p.toUpperCase() : null))
    .find(Boolean);

  const item = byIssue.get(issue.number);
  if (!item) {
    // The board's own Auto-add workflow places items asynchronously; a very
    // recently filed issue may not have landed yet. Next run picks it up.
    console.log(`#${issue.number}: not on board yet — skipping`);
    skipped++;
    continue;
  }

  if (pri && setField(issue.number, item.id, priorityField, pri, item.priority, 'Priority')) edits++;

  // Only promote Backlog -> Ready. Never drag an item backwards out of
  // 'In progress'/'In review' — the build loop owns those transitions, and
  // stomping them would re-queue work that is already being built.
  if (!item.status || item.status === 'Backlog') {
    if (setField(issue.number, item.id, statusField, 'Ready', item.status, 'Status')) edits++;
  }
}

// --- needs-human: state:open label:"needs-human" -> Status: Needs Human -----
// Unlike validated:accepted above, this DOES override any current status
// (including 'In progress'/'In review') — the label only ever gets applied
// after a circuit breaker gives up on autonomous progress (see
// pipeline-review-stall in memory), so wherever the item was, a human now
// owns it.
const needsHumanIssues = ghJson([
  'issue', 'list', '--repo', REPO, '--state', 'open',
  '--label', 'needs-human', '--limit', '200',
  '--json', 'number',
]);

for (const issue of needsHumanIssues) {
  const item = byIssue.get(issue.number);
  if (!item) {
    console.log(`#${issue.number}: not on board yet — skipping`);
    skipped++;
    continue;
  }
  if (setField(issue.number, item.id, statusField, 'Needs Human', item.status, 'Status')) edits++;
}

// --- fallback: needs-human resolved but nothing native picked it up ---------
// GitHub's own project Workflows ("Pull request linked to issue" -> In
// Progress, "Pull request merged"/"Item closed" -> Done) already overwrite
// Status the moment either fires, so most needs-human resolutions self-
// correct with no help from this script. The one case nothing covers: a
// purely informational resolution (a decision recorded in a comment, ticket-
// implementer/pr-shepherd left "Understood — proceeding with: ..." and
// removed the label) that produces no new PR link and no close — the card
// would sit at Needs Human forever otherwise. Demote it back to Ready, and
// stop there: don't touch anything a native workflow has already moved past
// Ready (In Progress/In Review/Done), and don't touch closed issues (their
// own "Item closed" workflow already set Done).
const openNumbers = new Set(
  ghJson([
    'issue', 'list', '--repo', REPO, '--state', 'open', '--limit', '500',
    '--json', 'number',
  ]).map((i) => i.number),
);

let demoted = 0;
for (const it of items) {
  const n = it.content?.number;
  if (n == null) continue;
  if (it.status !== 'Needs Human') continue;
  if ((it.labels ?? []).includes('needs-human')) continue; // still flagged — leave it
  if (!openNumbers.has(n)) continue; // closed — native workflow already set Done
  if (setField(n, it.id, statusField, 'Ready', it.status, 'Status')) {
    edits++;
    demoted++;
  }
}

console.log(
  `board-sync: ${edits} edit(s)${DRY ? ' (dry run)' : ''} (${demoted} needs-human ` +
  `fallback demotion(s)), ${skipped} not-yet-on-board, ${issues.length} accepted ` +
  `issue(s) + ${needsHumanIssues.length} needs-human issue(s) examined`,
);
