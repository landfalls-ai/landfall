# Contract: the CLI's instance interface

**Feature**: 092-cli-instance-address
**Date**: 2026-08-10
**Status**: authoritative for implementation

A CLI's flags, environment variables, exit codes and messages **are** its public
interface, in the same way an HTTP surface is a web service's. This file is the
authoritative statement of that interface, and the implementation must match it.

---

## 1. Resolution contract

Highest precedence wins. Every command that contacts Landfall resolves through this and
no command may consult anything else.

| Precedence | Mechanism | Scope | Introduced |
|---|---|---|---|
| 1 (highest) | `LANDFALL_WEB_URL`, `LANDFALL_BASE_URL` | Per endpoint, per shell | Existing, unchanged |
| 2 | `--url <address>` | One invocation | New |
| 2 | `LANDFALL_URL` | Per shell | New |
| 2 | Persisted nomination in `config.json` | Per machine, durable | New |
| 3 (lowest) | Built-in `hosted` default | Always present | Changed by this feature |

**Guarantees**
- Resolution happens once per invocation, before any network call.
- All three addresses come from the same resolution. No command may resolve one endpoint
  from level 3 while another comes from level 2.
- A partially-specified nomination is completed from the level below it, never left
  undefined.

---

## 2. Commands and flags

### `landfall login [--url <address>] [--save]`

| Aspect | Contract |
|---|---|
| Purpose | Sign in to a Landfall instance |
| `--url` | Use this instance for this invocation |
| `--save` | Also persist it as the nomination (FR-005) |
| Before opening a browser | Resolves the instance, then preflights reachability (section 4) |
| On success | Writes the session **with the instance recorded** |
| Printed address | Must be the address actually opened, never a placeholder |

### `landfall instance` (new, small)

| Invocation | Behaviour |
|---|---|
| `landfall instance` | Print the resolved instance and **which precedence level supplied it**, so a confused user can see why |
| `landfall instance set <address>` | Persist a nomination (FR-004, FR-005) |
| `landfall instance reset` | Remove the nomination and return to the default (FR-006) |

The "which level supplied it" part is not decoration. It is the difference between a user
seeing an unexpected address and being able to act on it.

---

## 3. Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | General failure, unchanged from today |
| `2` | **Instance unreachable or not a Landfall deployment** (new, distinguishable so scripts and the guided-onboarding flows can tell "wrong address" from "wrong credentials") |

---

## 4. Reachability preflight

Runs before the browser handoff. Classified rather than uniform, per research R4.

| Condition | Behaviour | Browser opened? | Exit |
|---|---|---|---|
| Reachable, looks like Landfall | Proceed | Yes | `0` on completion |
| DNS failure or connection refused | Fail with the address and the correction | **No** | `2` |
| Loopback address, nothing listening | Fail, and name it as the local-development default, pointing at `--url` | **No** | `2` |
| Timeout (ambiguous: slow link, proxy) | Warn and proceed | Yes | Per handoff |
| Reached, but not a Landfall deployment | Fail, distinguishing "answered but wrong" from "unreachable" | **No** | `2` |

**Bounded**: roughly 3 seconds, so it never dominates the 3-minute end-to-end budget
(SC-002).

---

## 5. Message contract

Every failure message in this feature must contain three things. This is testable, and
tested.

1. **What was tried**, as a full address.
2. **Why it failed**, in the classification's terms, not a raw errno.
3. **What to do**, as a command the user can run.

**Required shape** (wording may improve; the three elements may not be dropped):

```
Could not reach Landfall at https://app.landfalls.ai
  The address did not resolve.

  If your organization runs its own Landfall:
      landfall login --url https://landfall.example.com --save
  If you are running Landfall locally:
      LANDFALL_WEB_URL=http://localhost:5173 landfall login
```

**Forbidden**: a bare "connection refused", any message that names no address, and
silently opening a browser onto an address already known to be unreachable. That last one
is the reported defect.

---

## 6. Compatibility guarantees

| Guarantee | Rationale |
|---|---|
| `LANDFALL_WEB_URL` and `LANDFALL_BASE_URL` keep working, at highest precedence | Existing local development and automation must not break; these stop being the *default*, not the *mechanism* |
| A nomination survives a CLI upgrade | FR-005; it lives in the user's config directory, not in the installed package |
| `credentials.json` remains mode `0600` | Existing security property, unchanged |
| A pre-existing credential with no `instance` field prompts a fresh sign-in | Never silently present a token to a host that did not issue it (data-model) |
| The `*-dev` hostnames keep resolving | FR-015; nothing currently pointing at them breaks |

---

## 7. Structural guarantee (enforced by test, not review)

SC-004 requires exactly one notion of "where Landfall is" in the shipped CLI, down from
four. Discipline alone will not hold that, since four separate features each added one in
good faith.

**The guard**: a test asserting that no file outside `src/instance.mjs` contains a
hardcoded Landfall address or a localhost URL used as a default. It fails the build if a
future change reintroduces a private default, in the same spirit as the existing
`no-monorepo-coupling.test.mjs` guard already in that repo.
