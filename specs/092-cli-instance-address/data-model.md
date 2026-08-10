# Phase 1 Data Model: One coherent Landfall address for the shipped CLI

**Feature**: 092-cli-instance-address
**Date**: 2026-08-10

This feature stores no server-side data and adds no database table, column, or migration.
The only durable state is two small files on the user's own machine. Both live in the
directory the CLI already uses, honouring `XDG_CONFIG_HOME` and falling back to
`~/.config/landfall/`.

---

## Entity: Instance

The single answer to "where is Landfall". Held in memory, resolved once per command
invocation, and never partially resolved: a command either knows all three addresses or
fails before doing anything.

| Field | Meaning | Notes |
|---|---|---|
| `name` | Human label for the instance | `hosted` for the built-in default; `custom` for a nomination; `local` when per-endpoint overrides are in play |
| `web` | Where a browser is sent to sign in | The address printed by the sign-in command |
| `api` | The service the CLI talks to | Used by every authenticated command |
| `docs` | Where failure messages point people | Falls back to the hosted docs for a custom instance (research R2) |

**Built-in default** (per Q1 option A; the values name no environment):

| Field | Value |
|---|---|
| `name` | `hosted` |
| `web` | `https://app.landfalls.ai` |
| `api` | `https://api.landfalls.ai` |
| `docs` | `https://docs.landfalls.ai` |

### Resolution rules

Highest precedence wins. This ordering is the contract, and it is what keeps existing
local development working unchanged.

1. **Per-endpoint environment variable**: `LANDFALL_WEB_URL`, `LANDFALL_BASE_URL`.
   Existing behaviour, unchanged, highest precedence. A monorepo developer's current
   environment keeps working exactly as it does today.
2. **Nominated instance**: `--url` for one invocation, `LANDFALL_URL` for a shell, or the
   persisted nomination from `config.json`.
3. **Built-in default**: the `hosted` record above.

**Validation**
- An address must parse as an absolute URL with an `http` or `https` scheme.
- A non-loopback address using plain `http` is refused unless explicitly acknowledged; a
  loopback address using plain `http` is normal and accepted silently, because that is
  what local development is.
- A trailing slash is stripped on the way in, so that every consumer can concatenate
  paths without each one re-deciding.

---

## Entity: Nomination (`config.json`, new)

A user's explicit choice of instance. **Not a secret.** Survives sign-out, which is the
reason it cannot live in the credential file (research R3).

```json
{
  "instance": {
    "name": "custom",
    "web": "https://landfall.acme.internal",
    "api": "https://landfall.acme.internal",
    "docs": "https://docs.landfalls.ai"
  }
}
```

**Lifecycle**
- Written when a user nominates an instance and asks for it to persist.
- Read on every command that contacts Landfall.
- Removed when the user returns to the default (FR-006), which must be possible without
  uninstalling or hand-editing the file.
- A malformed or unreadable file is treated as absent, and says so, rather than failing
  every command until someone finds and deletes it.

---

## Entity: Session (`credentials.json`, existing, one field added)

Already exists and already carries `access_token`, `expires_at`, `org_slug` and `iss` at
mode `0600`. This feature adds exactly one field.

| Field | Status | Meaning |
|---|---|---|
| `access_token` | existing | Short-lived, deliberately not refreshable |
| `expires_at` | existing | Epoch milliseconds |
| `org_slug` | existing | The organization the session is pinned to |
| `iss` | existing | Issuer marker |
| `instance` | **new** | Which instance minted this session |

**Why the new field earns its place**: it makes FR-014 answerable. A stored session whose
`instance` no longer matches the resolved one is a detectable state, so the CLI can say
"this session was for X, you are now pointed at Y, sign in again" instead of presenting a
credential to a service that never issued it and failing opaquely.

**Compatibility**: a credential file written before this change has no `instance` field.
That is read as "unknown", which is treated as a mismatch and prompts a fresh sign-in
rather than being assumed to match. Assuming it matches would silently send an existing
token to a different host, which is precisely what the field exists to prevent.

---

## State transitions

```text
                    ┌──────────────────────────────────────────┐
                    │  no config, no credentials (fresh install)│
                    └────────────────────┬─────────────────────┘
                                         │  resolve → hosted default
                                         ▼
                            ┌────────────────────────┐
                            │  instance resolved     │
                            └───┬────────────────┬───┘
                 unreachable    │                │  reachable
              (DNS fail/refused)│                │
                                ▼                ▼
                  ┌─────────────────────┐  ┌──────────────────────┐
                  │ actionable failure: │  │ browser handoff      │
                  │ address + fix, no   │  │ → session written    │
                  │ browser opened      │  │   with instance      │
                  └─────────────────────┘  └──────────┬───────────┘
                                                      │
                                      instance changes│
                                                      ▼
                                        ┌──────────────────────────┐
                                        │ session/instance mismatch│
                                        │ → explicit re-sign-in    │
                                        └──────────────────────────┘
```

---

## What is deliberately not stored

- **No refresh token.** The existing model is short-lived and non-refreshable by design;
  this feature does not change it.
- **No list of known instances.** One nomination at a time. A profile system is a
  plausible future want, but building it now would add surface to a fix whose purpose is
  removing configuration from the first-run path, not adding more.
- **No cached reachability result.** A stale "unreachable" cached from a moment of bad
  network would be worse than the check it replaces.
