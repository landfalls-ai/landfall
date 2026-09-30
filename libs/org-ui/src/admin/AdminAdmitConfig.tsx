// AdminAdmitConfig — the org admin toggle "Admins may admit items directly"
// (feature 20260904-095747, D2 / FR-009 / FR-010; `contracts/admin-admit.md`).
// Default ON. When on, an org admin sees "Admit" on a waiting item in the
// Context tab and can admit it with a required reason; when off, the control
// is hidden and the server refuses a direct admission with a message naming
// this setting. A change is audited as `governance.settings.changed`
// (`setting: 'adminAdmit'`, before/after), the same row a gate-mode change
// writes. Optimistic update with revert on failure, the `GuestJoinConfig`
// pattern; the read/write is the same governance-settings route
// `RetractionDeliveryConfig` uses.
import React, { useCallback, useEffect, useState } from 'react';
import { getGovernanceSettings, setGovernanceSettings } from '../api';
import { Toggle } from '@landfall/warroom-ui';
import { humanizeApiError } from '../features/org/apiErrors';

interface AdminAdmitConfigProps {
  slug: string;
}

export const ADMIN_ADMIT_LABEL = 'Admins may admit items directly';

export function AdminAdmitConfig({ slug }: AdminAdmitConfigProps): React.ReactElement {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const r = await getGovernanceSettings(slug);
      setEnabled(r.adminAdmitEnabled);
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the admin-admit setting.'));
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
      const r = await setGovernanceSettings(slug, { adminAdmitEnabled: next });
      setEnabled(r.adminAdmitEnabled);
    } catch (err) {
      setEnabled(prev ?? true); // revert on failure; the default is on
      setError(humanizeApiError(err, 'Could not change the admin-admit setting.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card" data-testid="admin-admit-config">
      <h1>Direct admission by admins</h1>
      <p className="muted">
        When on, an organization admin can admit a waiting item into the shared context from the
        Context tab, with a reason that is recorded as &ldquo;admitted by&rdquo; in the item&rsquo;s
        history and in the postmortem. When off, the control is hidden and a direct admission is
        refused. Members never see it either way. Each change is audited.
      </p>
      {loading ? (
        <p className="muted small">Loading…</p>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Toggle checked={enabled === true} onChange={(next) => void onToggle(next)} disabled={saving} label={ADMIN_ADMIT_LABEL} />
          <span className="muted small">
            {enabled ? 'On — admins can admit a waiting item with a reason' : 'Off — items enter only by the room’s vote'}
          </span>
        </div>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
