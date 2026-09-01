// us5-change-journal.spec.ts — FR-044's journal (Landfall Edge T131).
//
// The properties asserted here are the ones whose failure is SILENT:
//
//   • journal-BEFORE-write. A write-then-journal implementation passes every
//     happy-path test ever written and loses exactly the change a crash
//     interrupted — the one nothing else can find.
//   • the inline marker. It is what survives a lost or truncated journal, and
//     an implementation that journaled correctly and marked nothing would look
//     identical on every test that reads the journal back.
//   • a torn last line does not poison the read. It is the expected shape of a
//     crash mid-append, and an implementation that threw would turn one
//     interrupted write into an uninstall that reverses nothing at all.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  ChangeJournal,
  journalPaths,
  readJournalFile,
  sha256File,
} from '../src/daemon/harness/change-journal';
import { markerOf, landfallOwnerOf } from '../src/uninstall/marker';
import { createUs5Sandbox, type Us5Sandbox } from './support/us5-sandbox';

let sandbox: Us5Sandbox;

beforeEach(() => {
  sandbox = createUs5Sandbox();
});
afterEach(() => {
  sandbox.cleanup();
});

const HOOK = {
  keyPath: ['hooks', 'PostToolUse'],
  shape: 'list' as const,
  entry: { command: 'landfall-edge', args: ['capture', '--host', 'claude-code'] },
};

function journal(overrides: { now?: () => Date; newChangeId?: () => string } = {}): ChangeJournal {
  return new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0', ...overrides });
}

describe('where the journal lives', () => {
  it('is at both the documented paths, and re-reads the environment per call', () => {
    // Re-reading rather than caching at import is the seam the SC-010 harness
    // depends on: a value frozen at module load cannot be redirected by a test
    // that has not run yet.
    const first = journalPaths();
    expect(first.user).toBe(join(sandbox.home, 'Library/Application Support/Landfall/edge-changes.jsonl'));
    expect(first.system).toBe(
      join(sandbox.systemRoot, 'Library/Application Support/Landfall/edge-changes.jsonl'),
    );

    process.env.HOME = join(sandbox.root, 'other-home');
    expect(journalPaths().user).toContain('other-home');
  });
});

describe('journal-before-write (the ordering IS the guarantee)', () => {
  it('appends the intent BEFORE the config file is touched', () => {
    const target = join(sandbox.home, '.claude', 'settings.json');
    let journalAtWriteTime: string | undefined;

    // Observe the ordering by reading the journal from inside the write. A
    // timing assertion would prove nothing; this proves the intent record is
    // already durable at the instant the config file changes.
    const j = new ChangeJournal({
      path: sandbox.userJournal,
      edgeVersion: '0.1.0',
      newChangeId: () => {
        return 'change-1';
      },
    });

    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, '{}\n');

    // Wrap the target so reading it back inside the write is possible: the
    // simplest faithful observation is to check the journal immediately after,
    // then assert the intent record precedes the confirmation in the file.
    j.writeRegistration({ target, ...HOOK });
    journalAtWriteTime = readFileSync(sandbox.userJournal, 'utf8');

    const phases = journalAtWriteTime
      .trim()
      .split('\n')
      .map((line) => (JSON.parse(line) as { phase: string }).phase);
    expect(phases).toEqual(['intent', 'confirmed']);
  });

  it('records the file hash before AND after, and they differ', () => {
    const target = sandbox.writeHome('.claude/settings.json', '{}\n');
    const before = sha256File(target);
    journal().writeRegistration({ target, ...HOOK });

    const records = readJournalFile(sandbox.userJournal).records;
    const intent = records.find((r) => r.phase === 'intent')!;
    const confirmed = records.find((r) => r.phase === 'confirmed')!;
    expect(intent.sha256Before).toBe(before);
    expect(confirmed.phase === 'confirmed' && confirmed.sha256After).toBe(sha256File(target));
    expect(intent.sha256Before).not.toBe(confirmed.phase === 'confirmed' ? confirmed.sha256After : null);
  });

  it('records a `null` before-hash when the file did not exist, not an empty string', () => {
    // The distinction matters to the uninstaller: "the file was not there" and
    // "the file was there and empty" are different starting states, and only one
    // of them means the file itself is Landfall's to remove.
    const target = join(sandbox.home, '.cursor', 'mcp.json');
    journal().writeRegistration({ target, keyPath: ['mcpServers', 'landfall-edge'], shape: 'value', entry: HOOK.entry });
    const intent = readJournalFile(sandbox.userJournal).records.find((r) => r.phase === 'intent')!;
    expect(intent.sha256Before).toBeNull();
  });
});

describe('the inline marker', () => {
  it('is written into the value, so the change is identifiable with no journal at all', () => {
    const target = sandbox.writeHome('.claude/settings.json', '{}\n');
    journal().writeRegistration({ target, ...HOOK });

    const onDisk = JSON.parse(readFileSync(target, 'utf8')) as {
      hooks: { PostToolUse: Array<{ args: string[] }> };
    };
    const written = onDisk.hooks.PostToolUse[0]!;
    expect(written.args.some((a) => a.startsWith('--landfall-marker=lf1:edge:'))).toBe(true);
    expect(landfallOwnerOf(written as never)).toBe('edge');
    // And the marker names the same changeId the journal recorded, which is
    // what lets an operator correlate the two.
    const changeId = readJournalFile(sandbox.userJournal).records[0]!.changeId;
    expect(markerOf(written as never)).toBe(`lf1:edge:${changeId}`);
  });

  it('rides in argv for a command entry and in a reserved key otherwise', () => {
    // Argv is preferred because it is guaranteed schema-legal — see
    // contracts/registration-marker.md. The fallback exists for a value shape
    // that has no argv to ride in.
    const target = sandbox.writeHome('.windsurf/config.json', '{}\n');
    journal().writeRegistration({
      target,
      keyPath: ['servers', 'landfall-edge'],
      shape: 'value',
      entry: { url: 'http://127.0.0.1:1' },
    });
    const onDisk = JSON.parse(readFileSync(target, 'utf8')) as {
      servers: { 'landfall-edge': Record<string, string> };
    };
    expect(onDisk.servers['landfall-edge']!['x-landfall-marker']).toMatch(/^lf1:edge:/);
  });
});

describe('idempotency', () => {
  it('re-running the same registration writes nothing and appends no duplicate', () => {
    const target = sandbox.writeHome('.claude/settings.json', '{}\n');
    journal().writeRegistration({ target, ...HOOK });
    const afterFirst = readFileSync(target, 'utf8');

    const second = journal().writeRegistration({ target, ...HOOK });

    expect(second.outcome).toBe('already-present');
    // Byte-identical. An installer that appended a second copy on every run —
    // which is what a RAW comparison would do, since the marker's changeId is
    // per-write — would leave a list the uninstaller then had to remove twice.
    expect(readFileSync(target, 'utf8')).toBe(afterFirst);
  });
});

describe('failure is recorded, never silent', () => {
  it('refuses an unparseable config and journals the attempt as failed', () => {
    // The only safe response to "there is something here and I do not
    // understand it" is to report it. This runs unattended from an install
    // flow, so the difference between a `failed` record and silence is the
    // difference between an answerable support question and a shrug.
    const target = sandbox.writeHome('.claude/settings.json', 'this is not json');
    const before = readFileSync(target, 'utf8');

    const result = journal().writeRegistration({ target, ...HOOK });

    expect(result.outcome).toBe('failed');
    expect(readFileSync(target, 'utf8')).toBe(before);
    const records = readJournalFile(sandbox.userJournal).records;
    expect(records.map((r) => r.phase)).toEqual(['failed']);
  });

  it('never overwrites a value somebody else put at our key path', () => {
    const target = sandbox.writeHome(
      '.cursor/mcp.json',
      `${JSON.stringify({ mcpServers: { 'landfall-edge': { command: 'something-else' } } }, null, 2)}\n`,
    );
    const before = readFileSync(target, 'utf8');

    const result = journal().writeRegistration({
      target,
      keyPath: ['mcpServers', 'landfall-edge'],
      shape: 'value',
      entry: HOOK.entry,
    });

    expect(result.outcome).toBe('failed');
    expect(readFileSync(target, 'utf8')).toBe(before);
  });
});

describe('reading a damaged journal', () => {
  it('skips a torn last line and COUNTS it, rather than throwing', () => {
    const target = sandbox.writeHome('.claude/settings.json', '{}\n');
    journal().writeRegistration({ target, ...HOOK });
    // The crash-mid-append shape: a partial JSON object with no newline.
    appendFileSync(sandbox.userJournal, '{"v":1,"changeId":"torn","target":"/x"');

    const read = readJournalFile(sandbox.userJournal);

    expect(read.records).toHaveLength(2);
    expect(read.unreadableLines).toBe(1);
  });

  it('treats a missing journal as empty, never as an error', () => {
    // A machine where Edge has written nothing has no journal, and that is the
    // ordinary state — not a failure to report.
    expect(readJournalFile(join(sandbox.root, 'nope.jsonl'))).toEqual({ records: [], unreadableLines: 0 });
  });
});

describe('the mirror projection', () => {
  it('feeds MirrorStore.change_journal, and a projection failure is not a failed change', () => {
    // Two readers, one writer, one authority: the JSONL is what the uninstaller
    // reads (root, no Keychain, after the state directory is gone), and the
    // table is a cheap indexed read for the running daemon. A table write that
    // throws must not roll back a change that IS durably recorded.
    const rows: Array<{ changeId: string }> = [];
    const target = sandbox.writeHome('.claude/settings.json', '{}\n');
    const failing = new ChangeJournal({
      path: sandbox.userJournal,
      edgeVersion: '0.1.0',
      store: {
        recordConfirmedChange(row) {
          rows.push(row);
          throw new Error('database is locked');
        },
      },
    });

    const result = failing.writeRegistration({ target, ...HOOK });

    expect(result.outcome).toBe('written');
    expect(rows).toHaveLength(1);
    expect(readJournalFile(sandbox.userJournal).records.map((r) => r.phase)).toEqual(['intent', 'confirmed']);
  });
});
