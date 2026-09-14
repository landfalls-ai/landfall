import { useQuery } from '@tanstack/react-query';
import { getMe } from '@landfall/warroom-ui/src/api/me';
import { orgHost } from '../host';

export function useOrgName(slug: string): string | undefined {
  const { data } = useQuery({
    queryKey: ['me'],
    queryFn: getMe,
    retry: false,
    staleTime: 60_000,
    enabled: orgHost().sessionAvailable(),
  });
  const pinned = data?.sessionOrganization;
  return pinned && pinned.slug === slug ? pinned.name : undefined;
}
