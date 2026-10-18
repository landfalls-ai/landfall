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
//
// specs/20261018-ui-overhaul (T064, FR-019): one compact row. The title, an InfoTip that
// carries the explanation, and the switch with a short state beside it; the paragraph that
// restated the title is gone.
import React, { useCallback, useEffect, useState } from 'react';
import { getGovernanceSettings, setGovernanceSettings } from '../api';
import { InfoTip, Notice, Toggle } from '@landfall/warroom-ui';
import { humanizeApiError } from '../features/org/apiErrors';
import { SectionHeader } from '../features/shared/SectionHeader';
import '../features/shared/settings-sections.css';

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
    <div className="card ss-card ss-card--row" data-testid="admin-admit-config">
      <SectionHeader
        title={ADMIN_ADMIT_LABEL}
        info={
          <InfoTip label="About direct admission">
            When on, an admin can admit a waiting item from the Context tab, with a reason recorded in its history and the postmortem. Members never see it. Each change is audited.
          </InfoTip>
        }
        action={
          loading ? (
            <span className="ss-state">Loading…</span>
          ) : (
            <>
              <span className="ss-state">{enabled ? 'On: admins can admit a waiting item with a reason' : 'Off: items enter only by the room’s vote'}</span>
              <Toggle checked={enabled === true} onChange={(next) => void onToggle(next)} disabled={saving} label={ADMIN_ADMIT_LABEL} />
            </>
          )
        }
      />
      {error && (
        <div className="ss-notices">
          <Notice tone="danger">{error}</Notice>
        </div>
      )}
    </div>
  );
}
