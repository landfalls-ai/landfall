# Contract: CLI command surface

Authoritative parity target for every command. Source: inventory.md §1, re-stated here as
the contract Phase 1–7 tasks implement against. Any deviation from this table is a spec
change, not an implementation detail.

## Global conventions (apply to every command)

- **stdout is machine-readable**, stderr is human-readable. The complete set of things written
  to stdout (verified against `bin/landfall.mjs` at `a5f8399`): `serve`'s MCP JSON-RPC,
  Cursor's hook JSON protocol, `user-prompt-submit`'s `hookSpecificOutput` JSON, `status`'s
  statusline, install/uninstall **and `hooks install`/`hooks uninstall`** report lines,
  `hooks policy`'s allow-list output, and **`--help`/`-h`/`help`'s usage text**. Every
  log/progress line goes to stderr, prefixed `[landfall] `. (An earlier draft of this list
  omitted help output and `hooks policy`.)
- **Exit codes**: `0` success. `1` fatal/refused. `2` usage error, missing config, or an
  unreachable instance (the `unreachable` error class, minted only by instance resolution).
- Every writer is flushed before the process exits; no code path may call an unflushed hard
  exit after a stdout write (the source of a real, documented Node bug this port must not
  reintroduce — see plan.md Constraints).
- `--link URL` / `LANDFALL_LINK` and the bare-URL-as-serve-target grammar apply to `serve`,
  `join`, `note`, `leave`.

## Command table

| Command | Flags | Exit contract | Notes |
|---|---|---|---|
| `help` / `--help` / `-h` | — | 0 | Usage text on **stdout**. Covered by `test/help.test.mjs`, one of the retained real-binary spawn tests. See the argv-scanning caveat below — this is a Cobra parity trap |
| `login` | `--url <address>`, `--save` | 0 success; 2 unreachable instance; 1 timeout | Browser handoff + poll, not OIDC, not a loopback listener |
| `logout` | — | 0 always | Best-effort server revoke, then delete local file |
| `instance` | — | 0 | Prints to **stderr** |
| `instance set` | `<address>` | 0; 1 bad address | |
| `instance reset` | — | 0 | |
| `serve` | `--link <url>` | never returns normally; 0 on signal | Default command (bare `landfall` or a bare `https://` URL) |
| `join` | `[url]`, `--link <url>` | 2 no config; 0 on signal | |
| `note` | `"<text>"` | 2 no config; 0 | |
| `leave` | — | 0 always | Swallows join errors |
| `install` | `--yes`, `--only <ids>`, `--dry-run` | 2 unknown id / aborted sign-in; 1 any failed; else 0 | |
| `uninstall` | `--yes`, `--only <ids>` | 2 unknown id; 1 any failed; else 0 | No login gate |
| `connect aws` | `--terraform` `--name` `--region` `--org` `--management` `--member <accts>` `--member-role-name` | 0 success; 1 any failure branch; 2 flag/provider error | |
| `remediation approve` | `<id>` `--incident` `--org` `--version` `--override "reason"` | 0 `res.ok`; 1 refusal; 2 missing subcommand/flags | **Human-typed only — never an MCP tool** (Constitution Check, Principle V) |
| `status` | — | **always 0** | Never an error line — it's a Claude Code `statusLine` command |
| `hooks install` | `--only <ids>`, `--dry-run`, `--uninstall`, `--host <id>` | 2 unknown host; 1 any failed; else 0 | |
| `hooks uninstall` | `--only <ids>` | same | |
| `hooks policy` | `--init` | 1 rule errors; else 0 | Prints allow-list + payloads on stdout |
| `hooks stop\|file-changed\|user-prompt-submit\|pre-tool-use` | `--host <id>` | per-event, see contracts/hook-protocols.md | Hidden from `--help` |

## Argv grammar — three Cobra parity traps (added during senior design review)

Today's `bin/landfall.mjs` hand-rolls argument parsing (`main()` + `parseArgs()`, lines 81–89
and 215–222). Cobra's defaults differ in three observable ways. Each is a decision the port
must make **deliberately**, not discover:

1. **Help is matched anywhere in argv, before any command dispatch.**
   `if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help')` — so
   `landfall note "--help"` prints usage and exits 0 rather than posting a note, and
   `landfall connect aws --help` prints the *global* help, never a per-command help. Cobra
   gives per-command help and honors `--`. Reproducing today's behavior exactly needs an
   explicit pre-parse ahead of `Execute()`. **Recommendation**: reproduce the top-level
   `landfall --help`/`-h`/`help` → global usage → exit 0 path (it is what `test/help.test.mjs`
   asserts), and treat Cobra's *additional* per-command help as an accepted improvement rather
   than a parity break — but say so in tasks.md rather than letting it happen silently.

2. **`--link <value>` is stripped globally, from every command's argv.** `parseArgs` does
   `args.indexOf('--link')` + `splice(i, 2)` on the whole argv *before* the command is
   identified. So `landfall install --link X` today silently drops `--link X` and installs
   normally; a Cobra build that registers `--link` only on `serve`/`join`/`note`/`leave` will
   instead error with "unknown flag". Low real-world impact, but it is an observable exit-code
   change (0 → non-zero) on an input some script may pass.

3. **A bare `https?://…` first argument means `serve`.** `cmd = args[0] && !/^https?:\/\//.test(args[0]) ? args.shift() : 'serve'`,
   then if no `--link` was given and `args[0]` is a URL it becomes the link. So
   `landfall https://…/agent?ticket=…` ≡ `landfall serve --link "https://…"`. Cobra has no
   native equivalent; plan.md's `cmd/landfall/main.go` argv-rewrite step is where this belongs.
   Note the order: `--link` wins over a positional URL, and `LANDFALL_LINK` is the fallback for
   both (`link ?? process.env.LANDFALL_LINK`).

Also note the exit-code nuance behind the "2 = unreachable" convention: the top-level catch is
`if (e?.unreachable) process.exit(e.exitCode ?? 2)` — the code is carried **on the error
object**, with 2 only as the default. Port the carried-code mechanism, not a hardcoded 2.

## Instance resolution precedence (shared by `serve`/`join`/`note`/`leave`)

1. Share link with `ticket=` → guest redemption path
2. Full env config (`LANDFALL_SLUG`+`LANDFALL_INCIDENT`+`LANDFALL_TOKEN`)
3. Cached session + an incident target (URL match or slug+incident env), gated by an
   instance-mismatch check that treats "no recorded instance" as a mismatch, never a match
4. Otherwise: an explanatory message (expired credential / not signed in), no session
