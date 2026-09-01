// Feature 031 US3 — wires the connected-user icon to the profile settings modal.
// Rendered into the top bar (as the header's `userSlot`). Hides itself when the
// current user cannot be resolved (FR-018).
import React, { useState } from 'react';
import { UserIcon } from '@landfall/warroom-ui';
import { useCurrentUser } from '../../app/useCurrentUser';
import { ProfileSettings } from './ProfileSettings';

export function UserMenu(): React.ReactElement | null {
  const me = useCurrentUser();
  const [open, setOpen] = useState(false);
  if (!me.available || !me.initials) return null;
  return (
    <>
      <UserIcon initials={me.initials} name={me.name} onClick={() => setOpen(true)} />
      {open && <ProfileSettings onClose={() => setOpen(false)} />}
    </>
  );
}
