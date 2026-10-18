// ProfilePanel — the member's own profile (display name, email, theme).
// Feature 031 shipped it as a modal opened from the rail; feature
// 20260904-091743 makes it the Profile tab of the Your settings page and
// retires the modal, so a member's personal settings have one home.
//
// specs/20261018-ui-overhaul (T069): the tab names the page, so the card has no
// title. The display name looks editable (a normal input, labelled), the email is
// a plain locked row rather than a greyed input, and Appearance is a segmented
// Light, Dark, System that applies at once: it is a preference on this device,
// not part of the Save form, and it shows the state in effect, where the old
// button showed the action. Save is on only when the name changed.
import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, InfoTip, Notice, Tabs, type TabItem } from '@landfall/warroom-ui';
import { updateProfile } from '../../api';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { getStoredChoice, setTheme, type ThemeChoice } from '../../theme/theme';
import './yourSettings.css';

/** The three appearance choices, in the order they are shown. */
export const APPEARANCE_ITEMS: TabItem[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

/** Narrow an id from the segmented control to a theme choice; anything else is "system". */
export function themeChoiceOf(id: string): ThemeChoice {
  return id === 'light' || id === 'dark' ? id : 'system';
}

/** Whether Save should be on: a non-empty name that differs from the saved one (spaces do not count). */
export function canSaveName(value: string, saved: string | null): boolean {
  const next = value.trim();
  return next.length > 0 && next !== (saved ?? '').trim();
}

const LockIcon = (): React.ReactElement => (
  <svg className="ys-locked-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
    <rect x="3" y="7" width="10" height="7" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M5.2 7V5.4a2.8 2.8 0 0 1 5.6 0V7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

export function ProfilePanel(): React.ReactElement {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<string>(me.displayName ?? '');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [theme, setThemeState] = useState<ThemeChoice>(getStoredChoice());

  // The profile can arrive after the panel mounts; show it unless the person already started typing.
  useEffect(() => {
    if (!touched) setValue(me.displayName ?? '');
  }, [me.displayName, touched]);

  async function onSave(): Promise<void> {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateProfile({ displayName: value.trim() });
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      setTouched(false);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card ys-card" data-testid="profile-panel">
      <div className="ys-form">
        <Field label="Display name" info={<InfoTip label="About your display name">Shown to everyone in the war room.</InfoTip>}>
          <input
            id="profile-display-name"
            className="ds-input"
            type="text"
            value={value}
            maxLength={200}
            placeholder={me.name || 'Your name'}
            onChange={(e) => {
              setValue(e.target.value);
              setTouched(true);
              setSaved(false);
            }}
          />
        </Field>

        {me.email && (
          <div className="ys-locked" data-testid="profile-email">
            <span className="ys-locked-label" id="profile-email-label">
              Email
            </span>
            <span className="ys-locked-value" aria-labelledby="profile-email-label">
              <LockIcon />
              {me.email}
            </span>
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </div>

      <div className="ys-actions">
        {saved && !error && (
          <span className="ys-saved" role="status">
            Saved.
          </span>
        )}
        <Button variant="primary" onClick={() => void onSave()} disabled={!canSaveName(value, me.displayName)} busy={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>

      <div className="ys-appearance" data-testid="profile-appearance">
        <span className="ys-locked-label">Appearance</span>
        <Tabs
          variant="segmented"
          aria-label="Appearance"
          items={APPEARANCE_ITEMS}
          value={theme}
          onChange={(id) => {
            const next = themeChoiceOf(id);
            setTheme(next);
            setThemeState(next);
          }}
        />
      </div>
    </section>
  );
}
