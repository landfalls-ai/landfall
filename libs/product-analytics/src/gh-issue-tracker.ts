// gh-issue-tracker.ts — the real `IssueTracker`, backed by the operator's own
// already-authenticated `gh` CLI (research.md Decisions 2, 7, 9, 12). No PAT is
// minted, nothing is stored in the repo — the same tool `.specify/autopilot/
// board-sync.mjs` already uses for GitHub automation from a local machine.
//
// Deliberately implements ONLY listAutomated + create (the `IssueTracker`
// interface in ports.ts has no update/comment/close method at all) — FR-008
// and US3 AS3 forbid the watcher touching an issue after creation.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AutomatedIssue, IssueTracker } from './ports';
import { ANALYTICS_REGRESSION_LABEL } from './issue';

const execFileAsync = promisify(execFile);

export interface GhIssueTrackerConfig {
  /** Optional `owner/repo` override. Omit to let `gh` infer it from the
   * current working directory's git remote — the normal case, since the
   * watcher runs from inside the Landfall repo checkout. */
  repo?: string;
}

export class GhIssueTracker implements IssueTracker {
  constructor(private readonly config: GhIssueTrackerConfig = {}) {}

  private repoArgs(): string[] {
    return this.config.repo ? ['--repo', this.config.repo] : [];
  }

  async listAutomated(state: 'open' | 'closed'): Promise<AutomatedIssue[]> {
    const { stdout } = await execFileAsync(
      'gh',
      [
        'issue',
        'list',
        '--label',
        ANALYTICS_REGRESSION_LABEL,
        '--state',
        state,
        '--json',
        'number,body,closedAt',
        '--limit',
        '200',
        ...this.repoArgs(),
      ],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );

    const rows = JSON.parse(stdout) as Array<{
      number: number;
      body: string | null;
      closedAt: string | null;
    }>;
    return rows.map((r) => ({
      number: r.number,
      body: r.body ?? '',
      closedAt: r.closedAt ?? undefined,
    }));
  }

  async create(input: {
    title: string;
    body: string;
    labels: string[];
  }): Promise<{ number: number; url: string }> {
    const { stdout } = await execFileAsync(
      'gh',
      [
        'issue',
        'create',
        '--title',
        input.title,
        '--body',
        input.body,
        ...input.labels.flatMap((l) => ['--label', l]),
        ...this.repoArgs(),
      ],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );

    // `gh issue create` prints the created issue's URL as the last line of stdout.
    const url = stdout.trim().split('\n').filter(Boolean).pop() ?? '';
    const match = /\/issues\/(\d+)/.exec(url);
    const number = match ? Number(match[1]) : NaN;
    return { number, url };
  }
}
