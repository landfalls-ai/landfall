// terminal/tmux.ts — the investigator's terminal, driven and recorded.
//
// A real TUI needs a real pty. tmux provides one we can type into and read
// back; asciinema, running INSIDE the pane as the command that launches the
// agent, records exactly what a person would have seen, keystroke by
// keystroke. Nothing here knows about Landfall: it types, waits, looks.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TypistEvent } from './types';

export interface TerminalOptions {
  session: string;
  cwd: string;
  /** The command asciinema runs — the agent binary and its flags, as argv.
   * Quoted per token when it is flattened: asciinema's `-c` hands its argument
   * to a shell of its own, so a value with a space, `;` or `$()` in it must
   * arrive as one shell word there too. */
  argv: string[];
  castPath: string;
  cols?: number;
  rows?: number;
  runDir: string;
  log: (line: string) => void;
  /** How often the background snapshot is taken; 5 s when absent. The
   * passive-channel timings in the ledger are only as fine as this. */
  snapMs?: number;
  /** How long a permission prompt stays on screen before the typist accepts
   * it, as a person reading it would; 0 when absent. */
  approveDelayMs?: number;
}

/** A line Landfall painted without being asked: the status line ("🔴 Landfall
 * 166 · 2 new", "🔴 landfall: <title>"), the Claude Code mod's band above the
 * prompt ("Landfall · Landfall 166 · 2 new"), or the line the mod pins under
 * it ("⚠ landfall: 🔴 <title> · 2 new"). The status line has named rooms by
 * display id since CLI v0.8.13, which the old lowercase-only match missed. */
const PASSIVE_LINE = /🔴 (landfall|Landfall)|^\s*Landfall · |landfall: 🔴/;

export function which(bin: string): string | null {
  const r = spawnSync('which', [bin], { stdio: 'pipe' });
  return r.status === 0 ? r.stdout.toString().trim() : null;
}

/** Idle = the input prompt is showing and nothing is spinning. Judged from the
 * BOTTOM of the pane only: an earlier turn's "Waiting for 1 background agent"
 * status line stays in the scrollback long after that turn ended, and a person
 * with a background agent running can type — that session is idle for them.
 * Claude Code's busy indicators are the only host-specific strings in this file. */
const BUSY_MARKERS = ['esc to interrupt', 'to interrupt)'];
/** Claude Code 2.1.29x dropped "esc to interrupt" from its spinner: a working
 * turn shows a spinner word with an ellipsis (`✢ Mulling…`, `✶ Flowing… (4s ·
 * ↓ 197 tokens)`) or a tool in flight (`Calling landfall…`, `Running 1 shell
 * command…`). A finished turn's line has no ellipsis (`✻ Worked for 9s · done`). */
const BUSY_LINE = /^\s*(\S\s+[A-Z][a-z]+…|(Calling|Running|Reading|Searching|Writing|Fetching|Listing)\b.*…)/;
function isBusy(bottom: string): boolean {
  return BUSY_MARKERS.some((m) => bottom.includes(m)) || bottom.split('\n').some((l) => BUSY_LINE.test(l));
}
// 14, not 8: the Claude Code mod's band adds four rows above the prompt and
// would push the spinner line out of an 8-line tail.
const TAIL_LINES = 14;

function tail(pane: string): string {
  return pane
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .slice(-TAIL_LINES)
    .join('\n');
}
const TRUST_MARKER = 'Yes, I trust this folder';
/** A classic permission prompt (default mode). */
// A permission prompt asks "Do you want to <verb> ...?" with "1. Yes" selected:
// proceed, allow, make this edit to <file>, create <file>. Missing "make this
// edit" once made the typist press Escape on a file edit, which declines it; a
// person approving their own agent's edit presses Enter.
const PERMISSION_MARKERS = ['Do you want to proceed', 'Do you want to allow', 'Do you want to make this edit', 'Do you want to create', 'Do you want to overwrite', 'Allow this tool', 'Yes, and don\'t ask again'];
/** Any "Do you want to ...?" question with "1. Yes" offered is a permission
 * prompt, whatever the verb; the list above only names the ones seen so far. */
function isPermissionPrompt(pane: string): boolean {
  return PERMISSION_MARKERS.some((m) => pane.includes(m)) || (/Do you want to /.test(pane) && /1\. Yes/.test(pane));
}
/** Host onboarding dialogs that swallow keystrokes until dismissed. These are
 * Claude Code's, not Landfall's; a person dismisses them once, so does the
 * typist, and the ledger notes it without counting it against the room. */
const HOST_DIALOGS: Array<{ marker: string; keys: string[]; note: string }> = [
  { marker: 'Teach auto mode about your environment?', keys: ['Escape'], note: "dismissed Claude Code's auto-mode onboarding" },
];
const GENERIC_DIALOG_MARKER = 'Esc to cancel';

export class Terminal {
  readonly events: TypistEvent[] = [];
  private readonly eventsPath: string;
  private readonly snapsDir: string;
  private watcher: NodeJS.Timeout | null = null;
  permissionPromptsSeen = 0;
  /** A prompt still on screen at the next poll is the same prompt, not a new one. */
  private permissionPromptOnScreen = false;
  private permissionSignature = '';
  private permissionAnsweredAt = 0;
  private lastTypedAt = 0;
  private lastKeysAt = 0;

  constructor(private readonly opts: TerminalOptions) {
    this.eventsPath = join(opts.runDir, 'typist.events.jsonl');
    this.snapsDir = join(opts.runDir, 'snaps');
    mkdirSync(this.snapsDir, { recursive: true });
    writeFileSync(this.eventsPath, '', 'utf8');
  }

  private record(kind: TypistEvent['kind'], text: string): void {
    const evt: TypistEvent = { t: Date.now(), kind, text };
    this.events.push(evt);
    appendFileSync(this.eventsPath, `${JSON.stringify(evt)}\n`, 'utf8');
  }

  private tmux(...args: string[]): string {
    return execFileSync('tmux', args, { stdio: 'pipe' }).toString('utf8');
  }

  start(): void {
    const { session, cwd, argv, castPath } = this.opts;
    try {
      this.tmux('kill-session', '-t', session);
    } catch {
      /* no stale session */
    }
    // Two shells see this: tmux's (the whole `inner` line) and asciinema's own
    // (the `-c` argument). Every argv token is quoted for the inner one, then
    // the whole inner command is quoted once more for the outer one.
    const command = argv.map(shellQuote).join(' ');
    const inner = `asciinema rec --overwrite -c ${shellQuote(command)} ${shellQuote(castPath)}; echo RECORDING_ENDED; sleep 600`;
    this.tmux('new-session', '-d', '-s', session, '-x', String(this.opts.cols ?? 150), '-y', String(this.opts.rows ?? 45), '-c', cwd, inner);
    this.record('note', `started: ${argv.join(' ')}`);
    // Background snapshots: the cast is the record, these are the index into it.
    this.watcher = setInterval(() => {
      try {
        writeFileSync(join(this.snapsDir, `${Date.now()}.txt`), this.capture());
      } catch {
        /* pane gone */
      }
    }, this.opts.snapMs ?? 5_000);
  }

  capture(scrollback = 0): string {
    const args = ['capture-pane', '-p', '-J', '-t', this.opts.session];
    if (scrollback > 0) args.push('-S', `-${scrollback}`);
    return this.tmux(...args);
  }

  /** The screen with its colors and attributes (`capture-pane -e`), for reading which element holds the focus ring. */
  captureAnsi(): string {
    return this.tmux('capture-pane', '-p', '-e', '-t', this.opts.session);
  }

  alive(): boolean {
    return spawnSync('tmux', ['has-session', '-t', this.opts.session], { stdio: 'ignore' }).status === 0;
  }

  /** Types the way a person does, a few characters at a time, then Enter.
   * Async, so a second terminal keeps being watched while this one types. */
  async typeLikeAPerson(text: string, msPerChunk = 40): Promise<void> {
    for (let i = 0; i < 3 && this.dismissHostDialog(this.capture()); i += 1) await sleep(800);
    // A terminal reads Escape followed at once by a letter as Alt+letter, and
    // the letter is lost ("pply that..."). A person never types that fast after
    // a key; nor does the typist.
    const sinceKeys = Date.now() - this.lastKeysAt;
    if (sinceKeys < 700) await sleep(700 - sinceKeys);
    this.record('typed', text);
    for (let i = 0; i < text.length; i += 3) {
      this.tmux('send-keys', '-t', this.opts.session, '-l', '--', text.slice(i, i + 3));
      await sleep(msPerChunk);
    }
    await sleep(700);
    this.tmux('send-keys', '-t', this.opts.session, 'Enter');
    this.lastTypedAt = Date.now();
  }

  type(text: string): void {
    // A dialog on screen would take these keystrokes as its own answer.
    for (let i = 0; i < 3 && this.dismissHostDialog(this.capture()); i += 1) sleepSync(800);
    this.record('typed', text);
    this.tmux('send-keys', '-t', this.opts.session, '-l', '--', text);
    sleepSync(600);
    this.tmux('send-keys', '-t', this.opts.session, 'Enter');
    this.lastTypedAt = Date.now();
  }

  /** What Landfall painted on its own in each background snapshot (the status
   * line, or the mod's band), in time order, collapsed to changes. The passive
   * channel an idle terminal has. */
  statusLineHistory(): Array<{ t: number; text: string }> {
    const out: Array<{ t: number; text: string }> = [];
    for (const f of readdirSync(this.snapsDir).sort()) {
      const stamp = Number(f.split(/[-.]/)[0]);
      if (!Number.isFinite(stamp)) continue;
      const line = readFileSync(join(this.snapsDir, f), 'utf8')
        .split('\n')
        .find((l) => PASSIVE_LINE.test(l));
      const text = line ? line.trim() : '';
      if (!out.length || out[out.length - 1].text !== text) out.push({ t: stamp, text });
    }
    return out;
  }

  keys(...keys: string[]): void {
    this.lastKeysAt = Date.now();
    this.record('keys', keys.join(' '));
    this.tmux('send-keys', '-t', this.opts.session, ...keys);
  }

  snap(note: string): string {
    this.record('snapshot', note);
    const text = this.capture();
    writeFileSync(join(this.snapsDir, `${Date.now()}-${note.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.txt`), text);
    return text;
  }

  note(text: string): void {
    this.record('note', text);
  }

  /** Get past the first-run folder trust dialog, if it appears. */
  async acceptTrustDialog(timeoutMs = 20_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const pane = this.capture();
      if (pane.includes(TRUST_MARKER)) {
        // Enter only once the cursor is on "Yes": pressed while the dialog
        // was still drawing, Down was lost and Enter chose "No, exit" (a
        // three-person run lost one person's session that way).
        for (let i = 0; i < 6; i += 1) {
          const cursor = this.capture().split('\n').find((l) => l.includes('❯')) ?? '';
          if (cursor.includes(TRUST_MARKER)) {
            this.keys('Enter');
            this.record('note', 'accepted folder trust dialog');
            return true;
          }
          this.keys('Down');
          await sleep(600);
        }
        throw new Error('the folder trust dialog never put its cursor on "Yes, I trust this folder"');
      }
      if (tail(pane).includes('❯') && !pane.includes('Accessing workspace')) return false;
      await sleep(500);
    }
    return false;
  }

  /**
   * Wait for the agent's turn to end. Also the place a permission prompt is
   * noticed: the harness never answers one silently — it records it as an
   * interruption, then accepts the default so the run can continue.
   */
  /** Dismiss a host dialog if one is on screen. Returns true when it did. */
  private dismissHostDialog(pane: string): boolean {
    if (pane.includes(TRUST_MARKER) || isPermissionPrompt(pane)) return false;
    const known = HOST_DIALOGS.find((d) => pane.includes(d.marker));
    if (known) {
      this.keys(...known.keys);
      this.record('note', known.note);
      this.opts.log(`terminal: ${known.note}`);
      return true;
    }
    if (pane.includes(GENERIC_DIALOG_MARKER) && !pane.includes('esc to interrupt')) {
      // A permission prompt draws its "Esc to cancel" footer before its question
      // when a long diff is above it; Escape there declines the edit. Look again
      // once the screen has settled, and leave a permission prompt alone.
      sleepSync(1200);
      const settled = this.capture();
      if (!settled.includes(GENERIC_DIALOG_MARKER) || isPermissionPrompt(settled)) return false;
      this.keys('Escape');
      this.record('note', 'dismissed an unrecognised host dialog with Escape');
      this.opts.log('terminal: dismissed an unrecognised host dialog with Escape');
      return true;
    }
    return false;
  }

  /** Called right before typing: a dialog must not eat the keystrokes. */
  async clearDialogs(): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      if (!this.dismissHostDialog(this.capture())) return;
      await sleep(800);
    }
  }

  async waitIdle(timeoutMs = 240_000): Promise<'idle' | 'timeout' | 'gone'> {
    const deadline = Date.now() + timeoutMs;
    // Right after a submit the prompt is still drawn and the spinner has not
    // appeared yet, so an immediate poll reads as idle. Give the host a moment
    // to start the turn: wait for a busy marker for up to 12 s, then for calm.
    const sinceType = Date.now() - this.lastTypedAt;
    if (sinceType < 12_000) {
      const graceEnd = this.lastTypedAt + 12_000;
      while (Date.now() < graceEnd) {
        const bottom = tail(this.capture());
        if (isBusy(bottom)) break;
        await sleep(500);
      }
    }
    let calm = 0;
    while (Date.now() < deadline) {
      if (!this.alive()) return 'gone';
      const pane = this.capture();
      // The agent exited (asciinema prints this once its command ends): the
      // shell prompt left behind is not the agent's prompt.
      if (pane.includes('RECORDING_ENDED')) return 'gone';
      if (this.dismissHostDialog(pane)) {
        calm = 0;
        await sleep(1_000);
        continue;
      }
      if (isPermissionPrompt(pane)) {
        // A prompt still on screen at the next poll is usually the same one,
        // still closing. But two tool calls made together raise two prompts
        // back to back, and the second looks the same from a distance: answer
        // again when the prompt's text changed, or when it has outlived the
        // answer by six seconds. Only a new text counts as a new prompt.
        const signature = pane.split('\n').filter((l) => l.trim()).slice(-14).join('\n');
        const changed = signature !== this.permissionSignature;
        const lingering = Date.now() - this.permissionAnsweredAt > 6_000;
        if (!this.permissionPromptOnScreen || changed || lingering) {
          if (!this.permissionPromptOnScreen || changed) this.permissionPromptsSeen += 1;
          this.permissionPromptOnScreen = true;
          this.permissionSignature = signature;
          this.permissionAnsweredAt = Date.now();
          this.record('prompt-answered', pane.split('\n').filter((l) => l.trim()).slice(-8).join(' | '));
          this.opts.log('permission prompt on screen — recorded as an interruption, accepting the default');
          if (this.opts.approveDelayMs) await sleep(this.opts.approveDelayMs);
          this.keys('Enter');
        }
        await sleep(1_500);
        continue;
      }
      this.permissionPromptOnScreen = false;
      const bottom = tail(pane);
      const busy = isBusy(bottom);
      if (!busy && bottom.includes('❯')) {
        calm += 1;
        if (calm >= 3) return 'idle';
      } else {
        calm = 0;
      }
      await sleep(2_000);
    }
    return 'timeout';
  }

  /** Wait for the pane to say the recording finished after `/exit`. */
  async waitRecordingEnded(timeoutMs = 60_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!this.alive()) return false;
      if (this.capture().includes('RECORDING_ENDED')) return true;
      await sleep(1_000);
    }
    return false;
  }

  stop(): void {
    if (this.watcher) clearInterval(this.watcher);
    this.watcher = null;
    try {
      this.tmux('kill-session', '-t', this.opts.session);
    } catch {
      /* already gone */
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function sleepSync(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* the typist pauses between the text and Enter, as paste detection expects */
  }
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
