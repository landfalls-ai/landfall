// Per-org "guest join" admin setting (feature 024, US3).
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export interface GuestJoin {
  guestJoinEnabled: boolean;
}

function guestJoinError(status: number, message: string): string {
  return status === 403 && message.startsWith('Request failed')
    ? 'You must be an organization admin to change guest join.'
    : message;
}

export async function getGuestJoin(slug: string): Promise<GuestJoin> {
  return fetchJson(`${orgPath(slug)}/guest-join`, { mapError: guestJoinError });
}

export async function setGuestJoin(slug: string, guestJoinEnabled: boolean): Promise<GuestJoin> {
  return fetchJson(`${orgPath(slug)}/guest-join`, {
    method: 'PUT',
    body: { guestJoinEnabled },
    mapError: guestJoinError,
  });
}
