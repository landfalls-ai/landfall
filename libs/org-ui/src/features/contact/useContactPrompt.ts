// useContactPrompt — the one server-side fact behind the reminder
// (specs/20261017-oncall-contact-details, M7): has this member given contact
// details or said "not now" before. One request per organization per session:
// the query is shared under ['contact', slug], stays fresh for a minute and
// does not refetch on focus. A 403 (not a member) or any failure shows nothing.
import { useQuery } from '@tanstack/react-query';
import { getMyContact, type MyContact } from '../../api/contact';
import { useCurrentUser } from '../../hooks/useCurrentUser';

export const contactQueryKey = (slug: string): readonly [string, string] => ['contact', slug];

/**
 * Browser-session scoped: a reload keeps "Not now", a new session brings the
 * reminder back until details are saved. Keyed per organization slug; falls
 * back to memory when sessionStorage is unavailable.
 */
const dismissed = new Set<string>();
const STORAGE_PREFIX = 'landfall.contact-reminder-dismissed.';

export interface DismissStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): DismissStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function dismissContactReminder(slug: string, storage: DismissStorage | null = defaultStorage()): void {
  dismissed.add(slug);
  try {
    storage?.setItem(STORAGE_PREFIX + slug, '1');
  } catch {
    /* memory fallback already set */
  }
}
export function isContactReminderDismissed(slug: string, storage: DismissStorage | null = defaultStorage()): boolean {
  if (dismissed.has(slug)) return true;
  try {
    return storage?.getItem(STORAGE_PREFIX + slug) === '1';
  } catch {
    return false;
  }
}
export function resetContactReminderDismissals(storage: DismissStorage | null = defaultStorage()): void {
  for (const slug of dismissed) {
    try {
      storage?.removeItem(STORAGE_PREFIX + slug);
    } catch {
      /* ignore */
    }
  }
  dismissed.clear();
}

/** Route kinds that are a live room: the reminder never shows over them. */
// `status` stays for one release: an old link or a stored route may still name the retired Status tab (T044).
const LIVE_ROOM_ROUTE_KINDS: ReadonlySet<string> = new Set(['warroom', 'context', 'postmortem', 'comms', 'status', 'incident']);
export function contactReminderAllowedOnRoute(kind: string): boolean {
  return !LIVE_ROOM_ROUTE_KINDS.has(kind);
}

/** Pure: should the reminder show for this answer. */
export function shouldRemind(data: MyContact | undefined, isDismissed: boolean): boolean {
  return Boolean(data) && !data!.configured && !data!.skipped && !isDismissed;
}

export function useContactPrompt(slug: string, enabled: boolean): MyContact | undefined {
  const me = useCurrentUser();
  const q = useQuery({
    queryKey: contactQueryKey(slug),
    queryFn: () => getMyContact(slug),
    enabled: enabled && me.available,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return q.isError ? undefined : q.data;
}
