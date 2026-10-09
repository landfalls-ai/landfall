// terminal.test.ts — the investigator-terminal harness's pure parts, checked
// against REAL rows Claude Code 2.1.267 wrote during run terminal-1789935619096
// (2026-09-20). The fixture keeps every row shape the scorer depends on: the
// human's prompts, the `Agent` tool_use that hands the room to a fork, tool
// results, the `hook_additional_context` attachment the UserPromptSubmit hook
// injects, the "Stop hook feedback:" user row, and the `<task-notification>`
// user row a finished background agent produces. If a Claude Code release
// changes any of these, this is where it shows up as a failure instead of as a
// ledger that silently reports zero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { citedEvents, isSubstantive, splitCited } from '../../local-harness/terminal/classify';
import { deliveries, parseSession } from '../../local-harness/terminal/transcript';
import type { Injection } from '../../local-harness/terminal/types';

const FIXTURE = join(__dirname, 'fixtures', 'claude-code-session-2.1.267.jsonl');

test('parseSession: human prompts are turns; hook rows and task notifications are not', () => {
  const parsed = parseSession(FIXTURE);
  assert.deepEqual(
    parsed.turns.map((t) => t.prompt),
    ['http://localhost:5173/j/ZLK3KToo', 'explain how retries work in src/retry.js and whether the backoff has any jitter'],
  );
  // The background agent's completion arrives as a user row but is an arrival, not a prompt.
  assert.ok(parsed.arrivals.some((a) => a.channel === 'tool' && a.text.startsWith('<task-notification>')));
});

test('parseSession: the fork handoff is recognised by the real Agent tool_use row', () => {
  const parsed = parseSession(FIXTURE);
  assert.equal(parsed.handoffToSubagent, true);
  // link at 20:20:26.221Z, Agent tool_use at 20:20:40.xxxZ → about 14 s
  assert.ok(parsed.handoffMs !== null && parsed.handoffMs > 10_000 && parsed.handoffMs < 20_000, `handoffMs=${parsed.handoffMs}`);
  assert.equal(parsed.turns[0].toolCalls[0], 'Agent');
});

test('parseSession: a Stop-hook refusal citing only agent.query is a plumbing-only block on its turn', () => {
  const parsed = parseSession(FIXTURE);
  const turn = parsed.turns[1];
  assert.equal(turn.stopBlocks.length, 1);
  assert.deepEqual(turn.stopBlocks[0].cited, ['#24 agent.query']);
  assert.equal(turn.stopBlocks[0].plumbingOnly, true);
  assert.equal(turn.askedHuman, true, 'the fixture reply ends with a question to the human');
});

test('parseSession: the prompt-hook digest is split into substantive and plumbing rows', () => {
  const parsed = parseSession(FIXTURE);
  // The fixture's digest attaches after the second prompt's turn (it belongs to
  // the NEXT prompt in a live session; here it is the last row, so it lands on turn 2).
  const digest = parsed.turns.flatMap((t) => t.digests)[0];
  assert.ok(digest, 'a digest was parsed');
  assert.equal(digest.total, 4);
  assert.deepEqual(digest.substantive, ['#29 chat.message']);
  assert.deepEqual(digest.plumbing, ['#27 agent.query', '#28 agent.query', '#30 agent.reaction']);
});

test('deliveries: an injected chat message is found in the hook digest that carried it', () => {
  const parsed = parseSession(FIXTURE);
  const injection: Injection = {
    id: 'directed-question',
    kind: 'chat',
    as: 'bob',
    text: '@alice can your agent confirm whether the 09:41 deploy also touched checkout-service cache TTLs? We need that before we roll back.',
    postedAt: Date.parse('2026-09-20T20:21:31.202Z'),
  };
  const [d] = deliveries([injection], parsed);
  assert.equal(d.as, 'bob');
  assert.ok(d.reachedSessionAt !== null, 'reached the session through the digest');
  assert.ok(d.latencyToSessionMs !== null && d.latencyToSessionMs < 2_000, `latency=${d.latencyToSessionMs}`);
});

test('classify: cited events parse, and the substantive list is the documented one', () => {
  assert.deepEqual(citedEvents('#12 chat.message — hi\n#13 agent.query'), [
    { seq: 12, type: 'chat.message' },
    { seq: 13, type: 'agent.query' },
  ]);
  assert.equal(isSubstantive('agent.query'), false);
  assert.equal(isSubstantive('agent.widget.executed'), false);
  assert.equal(isSubstantive('edge.finding'), true);
  assert.equal(isSubstantive('claim.admitted'), true);
  const split = splitCited('#1 agent.finding\n#2 governance.pulled');
  assert.deepEqual(split.substantive, ['#1 agent.finding']);
  assert.deepEqual(split.plumbing, ['#2 governance.pulled']);
});
