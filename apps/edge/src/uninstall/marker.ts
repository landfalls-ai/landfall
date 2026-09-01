// marker.ts — the executable half of `contracts/registration-marker.md`
// (Landfall Edge T135, used by T131's journal and T133's reversal).
//
// FR-044 asks for two different guarantees and it is worth keeping them apart,
// because they fail in different ways and only one of them can be delivered by a
// file on disk:
//
//   IDENTIFIABLE  — anyone looking at a harness's config, with no Landfall
//                   installed and no journal to read, can tell which entries
//                   Landfall wrote and which tool wrote them. That is THIS file.
//   REVERSIBLE    — the exact bytes written can be removed and nothing else.
//                   That is the change journal (`daemon/harness/change-journal.ts`).
//
// The journal makes a change reversible *exactly*; the marker makes it
// identifiable *at all*, which is what survives a lost, truncated or
// version-skewed journal. Neither substitutes for the other.
//
// ⚠️ TWO TOOLS, TWO IMPLEMENTATIONS, ONE FORMAT — AND THAT IS THE HAZARD THIS
// FILE EXISTS FOR. `landfall-cli` (Go) and Landfall Edge (TypeScript) can both
// register with the same harness, and each has its own uninstall. Two
// independent answers to "is this entry ours?" can drift, and a divergent answer
// means one tool's uninstall strands or clobbers the other's entry — in a
// developer's own configuration file, discovered weeks later. The format is
// therefore written down in `contracts/registration-marker.md` and versioned, so
// a change to it is a contract change rather than an edit.
//
// ⚠️ AND THE SHIPPED CLI WRITES NO MARKER AT ALL. It derives ownership from a
// compiled-in command constant (`{"command":"landfall","args":["serve"]}`, and
// Claude Code's `{"type":"stdio",…}` superset). Recognizing only *marked* entries
// would classify every real CLI registration as "not Landfall's", and Edge's
// uninstall report would then say `not-installed` for a file that plainly holds
// a Landfall entry. So the legacy unmarked shape is recognized explicitly, as
// data, and is never removed — see `reverse.ts`.
import type { JsonObject, JsonValue } from './json-merge';

/** The marker format version. Bumping it is a change to
 * `contracts/registration-marker.md` and needs the CLI side to be told. */
export const MARKER_VERSION = 'lf1' as const;

/** Which Landfall tool wrote a registration. */
export type MarkerTool = 'edge' | 'cli';

/**
 * The argv flag Edge appends to a command-shaped registration.
 *
 * A STANDALONE ARGUMENT RATHER THAN A NEW OBJECT KEY, because argv is the one
 * place in a harness's hook/MCP schema where an extra element is guaranteed
 * schema-legal: every host that accepts `args` accepts an arbitrary string in
 * it. A sibling key would be an unknown property in a schema Landfall does not
 * own, and a host that validates strictly would reject the whole entry — turning
 * "Landfall marked its change" into "the harness refuses to load its config".
 */
export const MARKER_FLAG = '--landfall-marker';

/**
 * The reserved key used when a registration has no argv to carry the flag.
 *
 * `x-` prefixed on purpose: it is the conventional extension-namespace shape and
 * the least likely to collide with a key a harness later defines itself.
 */
export const MARKER_KEY = 'x-landfall-marker';

/** The CLI's compiled-in command constant, recognized so an entry it owns is
 * never mistaken for Edge's — and never removed by Edge. */
export const CLI_COMMAND = 'landfall';

/** Edge's own command. Distinct from {@link CLI_COMMAND} by more than a prefix:
 * recognition below is exact string equality, so `landfall-edge` can never be
 * read as `landfall`. */
export const EDGE_COMMAND = 'landfall-edge';

/** `lf1:<tool>:<changeId>` — the whole token, as it appears on disk. */
export function markerToken(tool: MarkerTool, changeId: string): string {
  return `${MARKER_VERSION}:${tool}:${changeId}`;
}

/** The `lf1:<tool>:` prefix, for recognition without a changeId in hand. */
function markerPrefix(tool: MarkerTool): string {
  return `${MARKER_VERSION}:${tool}:`;
}

/** Every string leaf reachable from a decoded-JSON value.
 *
 * Recognition scans STRING LEAVES rather than `JSON.stringify(element)`. The
 * difference is not cosmetic: a stringify match would also fire on a marker
 * that appears in a key name, or inside a longer user-authored string that
 * merely quotes one, and "is this entry ours?" answering yes for somebody
 * else's entry is the one error whose consequence is deleting it. */
function stringLeaves(value: JsonValue, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringLeaves(v, out);
  else if (value !== null && typeof value === 'object') for (const v of Object.values(value)) stringLeaves(v, out);
  return out;
}

/**
 * Stamp a marker onto the value Edge is about to write.
 *
 * Command-shaped (`{command, args?}`) gets the argv flag; anything else gets the
 * reserved key. Returns a NEW value — the caller's template is never mutated,
 * because a shared mutable template handed to several harness adapters is one
 * accidental write away from marking every one of them with the same changeId.
 */
export function withMarker(entry: JsonValue, changeId: string): JsonValue {
  const token = markerToken('edge', changeId);
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    // A scalar registration cannot carry a marker at all. Edge never writes one
    // (every tier registers a command), and refusing loudly here is better than
    // writing an unmarkable, unidentifiable value into somebody's config.
    throw new Error(
      `Landfall Edge refuses to write an unmarkable registration (${typeof entry}): ` +
        'every value Edge writes into another tool\'s configuration must carry a marker (FR-044).',
    );
  }
  const obj = { ...(entry as JsonObject) };
  if (typeof obj.command === 'string') {
    const args = Array.isArray(obj.args) ? [...obj.args] : [];
    obj.args = [...args, `${MARKER_FLAG}=${token}`];
    return obj;
  }
  obj[MARKER_KEY] = token;
  return obj;
}

/** The marker token carried by `entry`, if any. */
export function markerOf(entry: JsonValue): string | undefined {
  for (const leaf of stringLeaves(entry)) {
    const at = leaf.indexOf(`${MARKER_VERSION}:`);
    if (at < 0) continue;
    const rest = leaf.slice(at);
    if (rest.startsWith(markerPrefix('edge')) || rest.startsWith(markerPrefix('cli'))) {
      // Stop at the first whitespace so a marker embedded in a longer command
      // line still yields the token and not the remainder of the line.
      return rest.split(/\s/, 1)[0];
    }
  }
  return undefined;
}

/**
 * Which Landfall tool owns this registration, or `undefined` for an entry that
 * is not Landfall's at all.
 *
 * ⚠️ `undefined` MEANS INVISIBLE, NOT SAFE-TO-DELETE. Every removal decision in
 * `reverse.ts` is gated on byte-equality with a journaled value; this function
 * only decides whether an entry is *reported* and whether it can be classified
 * `conflict`. An entry nobody recognizes is left exactly where it is.
 */
export function landfallOwnerOf(entry: JsonValue): MarkerTool | undefined {
  const token = markerOf(entry);
  if (token?.startsWith(markerPrefix('edge'))) return 'edge';
  if (token?.startsWith(markerPrefix('cli'))) return 'cli';
  // The legacy, unmarked CLI shape — see this file's header. Exact equality, so
  // `landfall-edge` is never read as `landfall`.
  if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
    const command = (entry as JsonObject).command;
    if (command === CLI_COMMAND) return 'cli';
    if (command === EDGE_COMMAND) return 'edge';
  }
  return undefined;
}

/** True for any registration either Landfall tool wrote. This is the `isOurs`
 * seam feature 049's model takes: it separates "our entry, edited by a human"
 * (untouchable, reported) from "somebody else's hook" (invisible). */
export function isLandfallAuthored(entry: JsonValue): boolean {
  return landfallOwnerOf(entry) !== undefined;
}
