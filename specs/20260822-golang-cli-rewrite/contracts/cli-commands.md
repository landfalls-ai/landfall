# Contract: CLI command surface

Authoritative parity target for every command. Source: inventory.md §1, re-stated here as
the contract Phase 1–7 tasks implement against. Any deviation from this table is a spec
change, not an implementation detail.

## Global conventions (apply to every command)

- **stdout is machine-readable**, stderr is human-readable. `serve`'s MCP JSON-RPC, Cursor's
  hook JSON protocol, `status`'s statusline, and install/uninstall report lines are the only
  things ever written to stdout. Every log/progress line goes to stderr, prefixed `[landfall] `.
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

## Instance resolution precedence (shared by `serve`/`join`/`note`/`leave`)

1. Share link with `ticket=` → guest redemption path
2. Full env config (`LANDFALL_SLUG`+`LANDFALL_INCIDENT`+`LANDFALL_TOKEN`)
3. Cached session + an incident target (URL match or slug+incident env), gated by an
   instance-mismatch check that treats "no recorded instance" as a mismatch, never a match
4. Otherwise: an explanatory message (expired credential / not signed in), no session
