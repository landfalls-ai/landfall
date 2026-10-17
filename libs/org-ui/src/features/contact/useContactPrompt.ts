// useContactPrompt — the one server-side fact behind the reminder
// (specs/20261017-oncall-contact-details, M7): has this member given contact
// details or said "not now" before. One request per organization per session:
// the query is shared under ['contact', slug], stays fresh for a minute and
// does not refetch on focus. A 403 (not a member) or any failure shows nothing.
import { useQuery } from '@tanstack/react-query';
import { getMyContact, type MyContact } from '../../api/contact';
import { useCurrentUser } from '../../hooks/useCurrentUser';

export const contactQueryKey = (slug: string): readonly [string, string] => ['contact', slug];

/** Session-local: a page reload brings the reminder back, a saved form removes it for good. */
const dismissed = new Set<string>();
export function dismissContactReminder(slug: string): void {
  dismissed.add(slug);
}
export function isContactReminderDismissed(slug: string): boolean {
  return dismissed.has(slug);
}
export function resetContactReminderDismissals(): void {
  dismissed.clear();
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
