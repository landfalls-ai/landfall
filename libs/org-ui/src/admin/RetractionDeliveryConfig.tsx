// RetractionDeliveryConfig — the org admin choice for HOW an agent is told that
// a main-context item it had pulled was voted out (Main-Context Governance,
// feature 20260903-101046, FR-021). Three closed modes; the server refuses
// anything else. Optimistic update with revert on failure, the
// `GuestJoinConfig` pattern.
//
// specs/20261018-ui-overhaul (T064, FR-019): one compact row, title, InfoTip and a select. What
// each mode does is a line apiece inside the InfoTip; the paragraph that restated the title is gone.
import React, { useCallback, useEffect, useState } from 'react';
import { InfoTip, Notice } from '@landfall/warroom-ui';
import { getGovernanceSettings, setGovernanceSettings, type RetractionDeliveryMode } from '../api';
import { humanizeApiError } from '../features/org/apiErrors';
import { SectionHeader } from '../features/shared/SectionHeader';
import '../features/shared/settings-sections.css';

interface RetractionDeliveryConfigProps {
  slug: string;
}

/** `help` is one line of the InfoTip beside the title. */
export const RETRACTION_DELIVERY_OPTIONS: Array<{ id: RetractionDeliveryMode; label: string; help: string }> = [
  {
    id: 'urgency-routing',
    label: 'Urgency routing (default)',
    help: 'Only the agent that depends on it.',
  },
  {
    id: 'always-interrupt',
    label: 'Always interrupt',
    help: 'Every agent that pulled it is interrupted.',
  },
  {
    id: 'next-interaction',
    label: 'Next interaction only',
    help: 'Agents hear on their next read.',
  },
];

export function RetractionDeliveryConfig({ slug }: RetractionDeliveryConfigProps): React.ReactElement {
  const [mode, setMode] = useState<RetractionDeliveryMode | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const r = await getGovernanceSettings(slug);
      setMode(r.retractionDeliveryMode);
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the retraction delivery setting.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSelect(next: RetractionDeliveryMode): Promise<void> {
    if (next === mode) return;
    setSaving(true);
    setError(null);
    const prev = mode;
    setMode(next); // optimistic
    try {
      const r = await setGovernanceSettings(slug, { retractionDeliveryMode: next });
      setMode(r.retractionDeliveryMode);
    } catch (err) {
      setMode(prev); // revert on failure
      setError(humanizeApiError(err, 'Could not change the retraction delivery setting.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card ss-card ss-card--row" data-testid="retraction-delivery-config">
      <SectionHeader
        title="Retraction delivery"
        info={
          <InfoTip label="About retraction delivery">
            <>
              Agents that pulled a voted-out item are told.
              {RETRACTION_DELIVERY_OPTIONS.map((o) => (
                <React.Fragment key={o.id}>
                  {' '}
                  <b>{o.label.replace(' (default)', '')}:</b> {o.help}
                </React.Fragment>
              ))}
            </>
          </InfoTip>
        }
        action={
          loading ? (
            <span className="ss-state">Loading…</span>
          ) : (
            <select
              className="ds-input ss-select"
              aria-label="Retraction delivery mode"
              value={mode ?? ''}
              disabled={saving}
              onChange={(e) => void onSelect(e.target.value as RetractionDeliveryMode)}
            >
              {mode === null && <option value="" disabled />}
              {RETRACTION_DELIVERY_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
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
