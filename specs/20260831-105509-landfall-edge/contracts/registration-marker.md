# Contract: the Landfall registration marker (v1)

**Feature**: `20260831-105509-landfall-edge` | **Task**: T135 | **Applies to**: FR-036, FR-044,
FR-045, SC-010, and `contracts/minimum-tier-mcp.md`'s coexistence hazard.

**Implementations**: `apps/edge/src/uninstall/marker.ts` (TypeScript, Landfall Edge) and, if and
when the CLI adopts it, `landfalls-ai/landfall-cli` `internal/install/` (Go). **This document
changes nothing in the CLI.** Any CLI-side adoption is a separate PR in that repository,
sequenced after this lands — the two-PR rhythm every CLI-touching feature since 050 has used.

---

## Why a written contract for something this small

Two Landfall tools write into the same third-party configuration files, from two repositories, in
two languages, with two independent uninstallers:

- **`landfall-cli`** registers its stdio-MCP server. It is the Minimum attach tier, and FR-032
  says it stays **unmodified**.
- **Landfall Edge** registers capture hooks (the Default tier) and reverses them on uninstall.

Each answers *"is this registration ours?"* in its own code. **Two implementations of that
question can drift**, and the failure is not a crash — it is one tool's uninstall silently
stranding or deleting the other's entry, in a developer's own config file, discovered weeks
later by somebody who cannot tell which tool did it.

The marker is what makes an entry **identifiable**. The change journal
(`apps/edge/src/daemon/harness/change-journal.ts`) is what makes it **reversible exactly**.
Neither substitutes for the other: a journal can be lost, truncated by a crash, or written by a
version the reader does not understand, and after any of those the marker is all that is left.

---

## The marker

### Token format

```
lf1:<tool>:<changeId>
```

| Field | Values | Notes |
|---|---|---|
| `lf1` | literal | Format version. Bumping it is a change to **this document**, and both implementations must be told. |
| `<tool>` | `edge` \| `cli` | Which Landfall tool wrote the entry. The closed set is the point: an unrecognized tool is not Landfall's. |
| `<changeId>` | opaque, non-empty, no whitespace | Ties the entry to a journal record. A UUID today; treat it as opaque. |

### Placement

**Command-shaped entry** (the value has a `command` string) — a standalone argv element:

```json
{
  "command": "landfall-edge",
  "args": ["capture", "--host", "claude-code", "--landfall-marker=lf1:edge:5f0c…"]
}
```

**Anything else** — a reserved sibling key:

```json
{ "x-landfall-marker": "lf1:edge:5f0c…" }
```

**Argv is preferred and the preference is load-bearing.** `args` is the one place in a harness's
hook/MCP schema where an extra element is guaranteed schema-legal: every host that accepts `args`
accepts an arbitrary string in it. A sibling key is an unknown property in a schema Landfall does
not own, and a host that validates strictly rejects the whole entry — turning "Landfall marked its
change" into "the harness refuses to load its configuration."

---

## Recognition

An implementation MUST classify a decoded-JSON element as Landfall-authored, and name its owner,
by the following rules **in order**:

1. **Marked.** Any *string leaf* reachable from the element contains a substring starting at
   `lf1:` and continuing with `edge:` or `cli:`. The token ends at the first whitespace. Owner is
   the `<tool>` field.
2. **Legacy CLI shape.** The element is an object whose `command` is exactly the string
   `landfall`. Owner is `cli`.
3. **Legacy Edge shape.** The element is an object whose `command` is exactly the string
   `landfall-edge`. Owner is `edge`.
4. Otherwise it is **not Landfall's**, and both tools treat it as invisible.

### Two rules that are not optional

**Scan string LEAVES, never `JSON.stringify(element)`.** A whole-value stringify also matches a
marker that appears in a key name, or inside a longer user-authored string that merely quotes
one. "Is this ours?" answering yes for somebody else's entry is the single error whose consequence
is deleting it.

**Compare `command` by exact equality, never by prefix.** `landfall-edge` starts with `landfall`.
A prefix match makes every Edge entry look CLI-owned and vice versa, which inverts the entire
coexistence rule below.

### Rule 2 exists because the shipped CLI writes no marker

`landfall-cli` at pin `6d8c3ba` derives ownership from a compiled-in command constant —
`{"command":"landfall","args":["serve"]}`, plus Claude Code's `{"type":"stdio", …}` superset — and
writes no marker at all. An implementation that recognized only *marked* entries would classify
every real CLI registration as "not Landfall's". Edge would then report `not-installed` for a file
that plainly holds a Landfall entry, which is a report that reads as a bug.

Rule 2 is therefore permanent, not transitional. Even if the CLI adopts markers tomorrow, entries
written by every already-installed version stay on disk for years.

---

## Coexistence: what each tool may do to the other's entry

**Nothing.**

Concretely, and this is the rule `contracts/minimum-tier-mcp.md` requires:

> A registration owned by the *other* Landfall tool classifies as **`conflict`**, and a conflict
> is reported **`left-in-place`** — never `removed`, never overwritten, never duplicated.

This falls out of feature 049's existing four-state model without a special case, which is why
it is stated this way rather than as a rule about the CLI:

| State | Meaning | Uninstall action |
|---|---|---|
| `present` | byte-equal to a value **this tool's own journal** says it wrote | remove |
| `outdated` | byte-equal to a value an **older version of this tool** wrote | remove |
| `conflict` | Landfall-authored (rules 1–3) but matching no value in this tool's journal | **left-in-place** |
| `absent` | nothing of this tool's | not-installed |

A CLI entry is Landfall-authored, so rule 2 sees it; it appears in no Edge journal, because Edge
never wrote it; therefore `conflict`; therefore `left-in-place`. The same path handles a
hand-edited Edge entry, which is the case 049 originally designed it for. **No code branches on
`tool === 'cli'` to achieve this** — a special case is exactly what would drift.

`conflictOwner` is reported for the operator's benefit, so the report can say *why* something was
left, and is never consulted to decide *whether*.

---

## Removal comparison: raw, not marker-stripped

Two different comparisons, and conflating them breaks one of them:

- **Idempotency on WRITE** compares with the marker **stripped**. A marker is per-write, so two
  runs of the same install produce two different tokens for an otherwise identical entry.
  Comparing raw here would append a duplicate on every run.
- **Removal on UNINSTALL** compares **raw**, against the exact value the journal recorded. The
  exact bytes are the point: an entry that differs by so much as a changed argument is one a human
  edited, and it is untouchable.

---

## Pruning

On removal, a list — or the container holding it — that this tool has just emptied MUST be pruned,
so an install→uninstall round trip leaves the file as it was found rather than littered with
`"Stop": []`. A container still holding somebody else's element is of course kept.

That leftover is precisely what SC-010 measures. Pruning proceeds **deepest-first**: emptying
`hooks.Stop` leaves `hooks` empty only after `hooks.Stop` is gone, so a shallow-first pass finds
`hooks` non-empty and leaves it behind.

## Output shape

Both tools MUST write JSON configuration as **2-space-indented, with a single trailing newline**
(`JSON.stringify(data, null, 2) + "\n"`, matching Go's `SetIndent("", "  ")` + `Encode`). This is
not style: SC-010 is verified by hashing a file before install and after uninstall, and a
one-byte difference in either tool's writer produces a Landfall-caused byte delta that nobody
actually caused.

---

## Versioning

- Adding a `<tool>` value is a **breaking** change for older readers, which will classify the new
  tool's entries as not-Landfall's and leave them alone. That is the safe direction, and it is why
  the tool set is closed rather than open.
- Changing the placement rules, the token grammar, or the recognition order requires bumping `lf1`
  and teaching **both** implementations the old form as a recognized legacy shape — the same way
  rule 2 carries the CLI's unmarked shape forever.
- Never reuse `lf1` for a changed grammar. An entry on disk outlives every assumption about which
  version wrote it.
