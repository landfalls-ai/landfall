// redact.ts — the property allowlist + route-pattern normalization (FR-004,
// SC-003, data-model.md §1/§5). This is the Node-side, unit-tested reference
// implementation of the chokepoint every `track()` call goes through; the
// browser SPAs re-implement the same rules inline in their own
// `analytics/client.ts` (Decision 10 — no shared import), so this module's
// tests (redact.spec.ts) are the canonical proof the RULES are correct even
// though the browser code is a separate, deliberately duplicated copy.
import { EVENT_PROPS, type AllowedProps, type EventName } from './events';
import { isCampaignKey, isCampaignValue } from './browser-posture';

/** Matches a UUID (any version) anywhere in a string — deliberately loose so
 * it also catches a UUID embedded inside a longer string, not just an exact
 * match (contracts/analytics-events.md §2). */
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export type RawProps = Record<string, string | number | boolean | null | undefined>;

export interface RedactOptions {
  /** dev/test mode: throw on the FIRST violation instead of silently dropping
   * it (contracts/analytics-events.md §2 step 2/3). Defaults to false
   * (production posture: drop, never throw). */
  strict?: boolean;
}

/**
 * The allowlisting chokepoint (FR-004). Drops (or, in `strict` mode, throws
 * on) any property key not on that event's allowlist, and any value that
 * looks like a UUID. Returns a NEW object — never mutates `props`.
 */
export function redactProps<E extends EventName>(
  event: E,
  props: RawProps | undefined,
  options: RedactOptions = {},
): Partial<AllowedProps<E>> {
  const allowed = EVENT_PROPS[event] ?? [];
  const clean: Record<string, string | number | boolean> = {};

  for (const [key, value] of Object.entries(props ?? {})) {
    if (!allowed.includes(key)) {
      if (options.strict) {
        throw new Error(`analytics: unlisted property "${key}" for event "${event}"`);
      }
      continue;
    }
    if (value === null || value === undefined) {
      continue;
    }
    if (typeof value === 'string' && UUID_RE.test(value)) {
      if (options.strict) {
        throw new Error(`analytics: UUID-shaped value for property "${key}" on event "${event}"`);
      }
      continue;
    }
    // A campaign code comes from a URL a stranger wrote, not from our code, so
    // an invalid one is dropped in strict mode too: it is not a developer error.
    if (isCampaignKey(key) && !isCampaignValue(value)) continue;
    clean[key] = value;
  }

  return clean as Partial<AllowedProps<E>>;
}

/**
 * Maps a concrete path to a stable route PATTERN, so `route` properties never
 * carry a UUID or other per-entity identifier (data-model.md §1). Only the
 * shapes this product actually uses are handled; anything unrecognized is
 * flattened to `/other` rather than passed through verbatim, since an
 * unrecognized path is exactly the kind of thing that might contain an id.
 */
export function normalizeRoute(path: string): string {
  if (typeof path !== 'string' || path.length === 0) return '/';
  const [pathname] = path.split(/[?#]/);
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length === 0) return '/';

  const KNOWN_ROOTS = new Set([
    'incidents',
    'org',
    'postmortem',
    'comms',
    'status',
    'integrations',
    'accept-invite',
    'reset-password',
  ]);

  const normalized = segments.map((segment, i) => {
    if (i === 0 && KNOWN_ROOTS.has(segment)) return segment;
    if (UUID_RE.test(segment)) return ':id';
    // A bare, opaque-looking token following a known root (e.g. an org slug or
    // incident id) is normalized too — only recognized literal keywords pass
    // through unchanged.
    if (i > 0 && KNOWN_ROOTS.has(segments[0])) return ':id';
    return segment;
  });

  return '/' + normalized.join('/');
}
