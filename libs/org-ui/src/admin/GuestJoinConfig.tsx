// GuestJoinConfig: the org admin switch for guest access (feature 024, US3).
// When on, people without a Landfall account can join a war room as named guests
// by share link; when off, only signed-in members can. Admin-gated server-side (a
// non-admin gets a friendly message); the switch itself is the gate.
//
// specs/20261018-ui-overhaul (T062): this was the whole of the "General" tab, a
// card with its own heading and a paragraph that said what the status line says.
// It is one row of Sign-in and SSO now: the switch, its live status, and the
// explanation as an InfoTip. The switch saves the moment it flips. The status line carries the
// consequence in plain words: people without an account can join by share link. If the setting
// cannot be read, no switch is drawn (it would read "Off" for a setting that may be on), and the
// reason shows beside a Retry.
import React, { useCallback, useEffect, useState } from 'react';
import { Button, InfoTip, Notice } from '@landfall/warroom-ui';
import { getGuestJoin, setGuestJoin } from '../api';
// Feature 048 (task 8): no raw API error code (e.g. `authentication_failed`)
// ever reaches this screen.
import { humanizeApiError } from '../features/org/apiErrors';
import { SwitchField } from '../features/settings/SwitchField';
import '../features/settings/settings.css';

interface GuestJoinConfigProps {
  slug: string;
  /** Render with this value and skip the first read. For string-render tests. */
  initialEnabled?: boolean;
}

/** The live status line under the switch. */
export function guestJoinStatus(enabled: boolean): string {
  return enabled ? 'On. People without an account can join by share link.' : 'Off. Only signed-in members can join.';
}

export function GuestJoinConfig({ slug, initialEnabled }: GuestJoinConfigProps): React.ReactElement {
  const seeded = initialEnabled !== undefined;
  const [enabled, setEnabled] = useState<boolean | null>(initialEnabled ?? null);
  const [loading, setLoading] = useState(!seeded);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const r = await getGuestJoin(slug);
      setEnabled(r.guestJoinEnabled);
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the guest access setting.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    if (!seeded) void load();
  }, [load, seeded]);

  async function onToggle(next: boolean): Promise<void> {
    setSaving(true);
    setError(null);
    const prev = enabled;
    setEnabled(next); // optimistic
    try {
      const r = await setGuestJoin(slug, next);
      setEnabled(r.guestJoinEnabled);
    } catch (err) {
      setEnabled(prev ?? false); // revert on failure
      setError(humanizeApiError(err, 'Could not change the guest access setting.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="st-block" data-testid="guest-access">
      {loading ? (
        <p className="st-note">Loading guest access…</p>
      ) : enabled === null ? null : (
        <SwitchField
          label="Guest access"
          info={<InfoTip label="About guest access">A guest picks a name and joins a war room through a share link, with no Landfall account.</InfoTip>}
          checked={enabled}
          onChange={(next) => void onToggle(next)}
          disabled={saving}
          status={guestJoinStatus(enabled)}
        />
      )}
      {error && (
        <Notice tone="danger">
          {error}
          {!loading && enabled === null && (
            <>
              {' '}
              <Button variant="outline" small onClick={() => void load()}>
                Retry
              </Button>
            </>
          )}
        </Notice>
      )}
    </div>
  );
}
