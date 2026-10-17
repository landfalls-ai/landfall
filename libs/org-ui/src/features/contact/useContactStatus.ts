// useContactStatus — the admin's states-only view of who has given contact
// details (specs/20261017-oncall-contact-details, M5). Admin only: for anyone
// else the query is never made. Values are not here; revealing one person is a
// separate, audited call (RevealContact).
import { useQuery } from '@tanstack/react-query';
import { listContactStatus, type ContactStatusItem } from '../../api/contact';
import { statusByUser } from './model';

export function useContactStatus(slug: string, isAdmin: boolean): Map<string, ContactStatusItem> {
  const q = useQuery({
    queryKey: ['contact-status', slug],
    queryFn: () => listContactStatus(slug),
    enabled: isAdmin,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return statusByUser(q.isError ? undefined : q.data);
}
