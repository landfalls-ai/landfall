// ProfilePanel — the member's own profile (display name, email, theme).
// Feature 031 shipped it as a modal opened from the rail; feature
// 20260904-091743 makes it the Profile tab of the Your settings page and
// retires the modal, so a member's personal settings have one home.
import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { updateProfile } from '../../api';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { Button } from '@landfall/warroom-ui';
import { effectiveTheme, toggleTheme } from '../../theme/theme';

export function ProfilePanel(): React.ReactElement {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<string>(me.displayName ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(effectiveTheme());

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
    <section className="card" data-testid="profile-panel">
      <h2>Your profile</h2>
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

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 16,
          paddingTop: 12,
          borderTop: '1px solid var(--hair)',
        }}
      >
        <span className="muted small" style={{ margin: 0 }}>
          Appearance
        </span>
        <Button variant="outline" small aria-label="Toggle light/dark theme" onClick={() => setTheme(toggleTheme())}>
          {theme === 'dark' ? '☀︎ Light' : '☾ Dark'}
        </Button>
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
        <Button variant="primary" onClick={() => void onSave()} disabled={value.trim().length === 0} busy={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </section>
  );
}
