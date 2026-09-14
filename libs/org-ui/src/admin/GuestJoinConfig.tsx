// GuestJoinConfig — the org admin toggle for "guest join" (feature 024, US3).
// When on, unauthenticated people can join a war room as named guests via a
// share link; when off, only signed-in members can. Admin-gated server-side
// (a non-admin gets a friendly message); the toggle itself is the gate.
import React, { useCallback, useEffect, useState } from 'react';
import { getGuestJoin, setGuestJoin } from '../api';
import { Toggle } from '@landfall/warroom-ui';
// Feature 048 (task 8): no raw API error code (e.g. `authentication_failed`)
// ever reaches this screen.
import { humanizeApiError } from '../features/org/apiErrors';

interface GuestJoinConfigProps {
  slug: string;
}

export function GuestJoinConfig({ slug }: GuestJoinConfigProps): React.ReactElement {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const r = await getGuestJoin(slug);
      setEnabled(r.guestJoinEnabled);
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the guest-join setting.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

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
      setError(humanizeApiError(err, 'Could not change the guest-join setting.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card">
      <h1>Guest join</h1>
      <p className="muted">
        When on, people without a Landfall account can join a war room as named guests via a
        share link. When off, only signed-in members can join.
      </p>
      {loading ? (
        <p className="muted small">Loading…</p>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Toggle
            checked={enabled === true}
            onChange={(next) => void onToggle(next)}
            disabled={saving}
            label="Guest join"
          />
          <span className="muted small">
            {enabled
              ? 'On — guests can join via share links'
              : 'Off — only signed-in members can join'}
          </span>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
