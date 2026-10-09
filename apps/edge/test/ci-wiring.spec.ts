// T007 — this feature's three new projects join the EXISTING CI pipeline, and
// packaging never does.
//
// Both halves are asserted here rather than described in a comment, because
// both are silent failures:
//
//   * `ci.yml`'s verify job runs `nx affected -t lint typecheck test` on a PR
//     and on a push to dev, and `nx run-many -t lint typecheck test` when there
//     is nothing to compare with (a manual dispatch). A project that does
//     not DECLARE those three targets is simply skipped — no error, no warning,
//     an untested project sitting in a green pipeline. So the wiring is the
//     presence of the targets, and that is what this file checks.
//
//   * Signing, notarization and packaging must NOT join the per-PR verify path.
//     Every current `runs-on:` in this repo is `ubuntu-*`, and macOS bills 10x
//     against a hard-capped Actions budget (plan.md; CLAUDE.md's CI-minutes
//     note). The macOS job is tag-triggered only and is built in T137.
//
// The two libs (libs/warroom-ui T015, libs/edge-redaction T018) do not exist
// yet — they are Phase-2 work. They are checked CONDITIONALLY: silent until the
// directory appears, mandatory the moment it does. That is the only shape that
// enforces the rule without inventing the libs a phase early.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { REPO_ROOT } from './setup/require-cli-submodule';

const VERIFY_TARGETS = ['lint', 'typecheck', 'test'] as const;

/** Every project this feature adds, and where its project.json lives. */
const FEATURE_PROJECTS = [
  { name: 'edge', dir: join(REPO_ROOT, 'apps', 'edge'), task: 'T005' },
  { name: 'warroom-ui', dir: join(REPO_ROOT, 'libs', 'warroom-ui'), task: 'T015' },
  { name: 'edge-redaction', dir: join(REPO_ROOT, 'libs', 'edge-redaction'), task: 'T018' },
] as const;

function readProjectJson(dir: string): { targets?: Record<string, unknown> } {
  return JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
}

/**
 * A workflow file with its whole-line `#` comments removed.
 *
 * Not cosmetic: these workflows carry long prose explaining *why* packaging and
 * macOS runners are excluded, so a substring check over the raw file would fail
 * on the very sentence that documents the rule. The rule is about what the
 * workflow RUNS. (Trailing same-line comments are left alone — nothing this
 * checks for is ever written as one, and stripping them would need a real YAML
 * parse to avoid eating a `#` inside a quoted string.)
 */
function executableYaml(source: string): string {
  return source
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

describe('CI wiring for the Landfall Edge projects (T007)', () => {
  describe('apps/edge is wired into the verify path', () => {
    const project = readProjectJson(join(REPO_ROOT, 'apps', 'edge'));

    it.each(VERIFY_TARGETS)('declares a `%s` target so nx run-many/affected picks it up', (t) => {
      expect(Object.keys(project.targets ?? {})).toContain(t);
    });

    it('is covered by pnpm-workspace.yaml — confirmed, not added', () => {
      // apps/edge is already inside the `apps/*` glob. T005 says confirm
      // rather than add, and a second entry would be a silent duplicate.
      const workspace = readFileSync(join(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8');
      expect(workspace).toContain('"apps/*"');
      expect(workspace).not.toContain('apps/edge');
    });
  });

  describe('the two new libs, once they exist (Phase 2)', () => {
    for (const { name, dir, task } of FEATURE_PROJECTS.filter((p) => p.name !== 'edge')) {
      // The branch below is on "does this phase's work exist yet", not on
      // anything the assertions themselves produce — the test is deterministic
      // for any given tree.
      const exists = existsSync(dir);

      it(`${name} (${task}) either does not exist yet, or declares lint/typecheck/test`, () => {
        if (!exists) {
          // Not a skip: recording the absence is the point, so this test starts
          // enforcing the moment the directory lands.
          expect(existsSync(dir)).toBe(false);
          return;
        }
        expect(existsSync(join(dir, 'project.json'))).toBe(true);
        const targets = Object.keys(readProjectJson(dir).targets ?? {});
        for (const t of VERIFY_TARGETS) expect(targets).toContain(t);
      });
    }
  });

  describe('packaging never joins the per-PR verify path', () => {
    it('apps/edge declares package:mac, and it is not one of the verify targets', () => {
      const targets = Object.keys(readProjectJson(join(REPO_ROOT, 'apps', 'edge')).targets ?? {});
      expect(targets).toContain('package:mac');
      expect(VERIFY_TARGETS as readonly string[]).not.toContain('package:mac');
    });

    it('apps/edge/build/ is tracked by git — it holds packaging SOURCE, not output', () => {
      // The repo-root .gitignore's `build/` rule means "compiler output"
      // everywhere else and silently swallowed this directory. plan.md puts
      // hand-written, reviewable packaging inputs here — make-pkg.sh,
      // component.plist, distribution.xml, the postinstall script, the
      // LaunchAgent plist and both .mobileconfig profiles. A signing or MDM
      // asset that never reaches the repo is not noticed until a release fails,
      // so the carve-out is asserted rather than trusted.
      const status = spawnSync(
        'git',
        ['check-ignore', '-q', 'apps/edge/build/assert-macos-runner.mjs'],
        { cwd: REPO_ROOT },
      ).status;
      // git check-ignore exits 0 when the path IS ignored, 1 when it is not.
      expect(status).toBe(1);
    });

    it('package:mac refuses to run off macOS rather than half-building', () => {
      const gate = readFileSync(
        join(REPO_ROOT, 'apps', 'edge', 'build', 'assert-macos-runner.mjs'),
        'utf8',
      );
      expect(gate).toContain("process.platform !== 'darwin'");
      expect(gate).toContain('process.exit(1)');
    });

    it('ci.yml runs only lint/typecheck/test, and no packaging step', () => {
      const ci = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
      expect(ci).toContain('nx affected -t lint typecheck test');
      expect(ci).toContain('nx run-many -t lint typecheck test');
      // Checked against the EXECUTABLE yaml, not the whole file: these
      // workflows are heavily commented, and this repo's comments explain at
      // length why packaging is excluded — a raw substring check would trip
      // over the explanation and fail for saying the right thing.
      const yaml = executableYaml(ci);
      expect(yaml).not.toMatch(/runs-on:\s*macos/);
      for (const forbidden of ['package:mac', 'notarytool', 'productsign', 'codesign']) {
        expect(yaml).not.toContain(forbidden);
      }
    });

    it('no workflow runs on a feature-branch push: verify-feature.yml stays removed', () => {
      // It was removed on 2026-10-02. On 78% of pushes it checked the commit the
      // pull request workflow was already checking, and cost 9% of the
      // repository's Actions minutes. A branch is verified locally before it is
      // pushed and by ci.yml once it is a pull request.
      expect(existsSync(join(REPO_ROOT, '.github', 'workflows', 'verify-feature.yml'))).toBe(false);
    });

    it('a job runs where the CI_RUNNER variable says, and on a hosted ubuntu runner when it is unset', () => {
      // 2026-10-03: verify and the deploy jobs moved to self-hosted runners on the
      // operator's Mac, chosen by a repository variable. The fallback is what keeps
      // the pipeline usable when that Mac is away: unset the variable and every job
      // is back on a hosted runner. A hard-coded self-hosted label would remove
      // that way back, and a hard-coded hosted macOS label would bill 10x.
      for (const file of ['ci.yml', 'deploy-aws-dev.yml']) {
        const yaml = executableYaml(readFileSync(join(REPO_ROOT, '.github', 'workflows', file), 'utf8'));
        const runners = yaml
          .split('\n')
          .filter((line) => /^\s*runs-on:/.test(line))
          .map((line) => line.replace(/^\s*runs-on:\s*/, '').trim());
        expect(runners.length).toBeGreaterThan(0);
        for (const runner of runners) {
          expect(runner).toMatch(/^(ubuntu-[a-z0-9.-]+|\$\{\{ vars\.CI_RUNNER \|\| 'ubuntu-[a-z0-9.-]+' \}\})$/);
        }
      }
    });

    it('no workflow other than a tag-triggered release-edge.yml may use a macOS runner', () => {
      const workflowDir = join(REPO_ROOT, '.github', 'workflows');
      const offenders = readdirSync(workflowDir)
        .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
        .filter((f) => f !== 'release-edge.yml')
        .filter((f) =>
          /runs-on:\s*macos/.test(executableYaml(readFileSync(join(workflowDir, f), 'utf8'))),
        );
      expect(offenders).toEqual([]);
    });
  });
});
