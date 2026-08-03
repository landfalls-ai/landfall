# CLI Contract: `landfall install` / `landfall uninstall`

This feature's only external interface is the `landfall` CLI's argv surface (there is no HTTP
endpoint or event schema). This doc is the authoritative contract for that surface, in the same
spirit as an OpenAPI doc for an HTTP feature (Principle VII).

## `landfall install`

```
landfall install [--yes] [--only <harness-id>[,<harness-id>...]] [--dry-run]
```

**Preconditions**: none required to start; the command itself drives sign-in if needed (FR-001).

**Behavior**:
1. If not signed in (no cached token from `landfall login`), runs the existing OAuth login flow
   before proceeding. Aborts with a non-zero exit code if login does not complete.
2. Detects all six supported harnesses (order: Claude Code, Cursor, VS Code, Codex CLI, Claude
   Desktop, Windsurf — matches the spec's listing order).
3. Prints the detected set. If `--only` is given, restricts consideration to the named harness
   id(s); an id that doesn't match a known harness is a usage error (exit 2), not a silent no-op.
4. Unless `--yes` is passed, prompts the user to select which *detected* harnesses to configure
   (multi-select checklist, all detected pre-checked; FR-003). `--yes` configures every detected
   harness without prompting — for scripted/onboarding use, not the default.
5. For each selected harness, runs that harness's `install()` adapter (data-model.md) and collects
   an `AdapterOutcome`.
6. `--dry-run` runs detection and the conflict/already-installed check but performs no writes and
   no shell-outs to another CLI; every outcome that would have been `configured` is instead
   reported as `would-configure`.
7. Prints the Installation Report (one line per harness: id, status, config path if touched) and
   exits.

**Exit code**: `0` if every processed harness ended in a non-`failed` status (including
`not-detected` and `conflict`); `1` if at least one selected harness ended in `failed`; `2` on a
usage error (bad `--only` value, login aborted).

**Output contract**: one line per harness on stdout, in the fixed harness order above, of the
form:

```
<display-name>: <status>[ — <detail>][ (<config-path>)]
```

This is a stable enough shape for a human to read directly (SC-004) and for a test to assert on
by simple line-matching; it is not a documented machine-parseable format (no `--json` in this
increment — out of scope, add later if a scripted consumer needs it).

## `landfall uninstall`

```
landfall uninstall [--yes] [--only <harness-id>[,<harness-id>...]]
```

**Behavior**: does **not** require sign-in (removing a local file registration is not an
authenticated action). Detects the same six harnesses, but selection defaults to "every harness
where landfall has an entry" rather than "every detected harness" — a harness the installer never
touched is never offered for uninstall. Runs each selected harness's `uninstall()` adapter and
prints the same report shape, with statuses `removed` / `not-installed` / `left-in-place` /
`failed` (data-model.md's uninstall transitions).

**Exit code**: same convention as `install` (`0` unless something `failed`, `2` on usage error).

## Non-goals for this contract (explicitly out of scope)

- No `--json` output mode.
- No config-file format for *this* installer's own state — idempotency and uninstall are computed
  by re-reading each harness's file and comparing (research.md R2), not by landfall keeping a
  separate manifest. This is deliberate: a separate manifest could drift from reality (e.g. the
  user hand-deletes the entry) and would then lie about what's actually installed.
