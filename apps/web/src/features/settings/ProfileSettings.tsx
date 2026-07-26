// Feature 031 US3 — the profile settings surface. Opened from the user icon as a
// modal. Mirrors the GuestJoinConfig card pattern (load → edit → save with
// error/revert). Lets the user view their email (read-only) and edit their
// display name; on save the current-user query is invalidated so the icon +
// attribution update. Invalid input is rejected with the prior value kept
// (FR-016 is enforced server-side; the form surfaces the error).
import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { updateProfile } from '../../api';
import { useCurrentUser } from '../../app/useCurrentUser';
import { Button, Modal } from '../../ds';

interface ProfileSettingsProps {
  onClose: () => void;
}

export function ProfileSettings({ onClose }: ProfileSettingsProps): React.ReactElement {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<string>(me.displayName ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSave(): Promise<void> {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateProfile({ displayName: value });
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Your profile" onClose={onClose} width={440}>
      <div className="card" style={{ boxShadow: 'none', padding: 0 }}>
        <label htmlFor="profile-display-name">Display name</label>
        <input
          id="profile-display-name"
          type="text"
          value={value}
          maxLength={200}
          placeholder={me.name || 'Your name'}
          onChange={(e) => {
            setValue(e.target.value);
            setSaved(false);
          }}
        />
        <p className="muted small">This is how your name appears to everyone in the war room.</p>

        {me.email && (
          <>
            <label htmlFor="profile-email">Email</label>
            <input id="profile-email" type="text" value={me.email} readOnly disabled />
          </>
        )}

        {error && <p className="error">{error}</p>}
        {saved && !error && <p className="muted small">Saved.</p>}

        <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            onClick={() => void onSave()}
            disabled={saving || value.trim().length === 0}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
