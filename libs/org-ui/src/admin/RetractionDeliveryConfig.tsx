// RetractionDeliveryConfig — the org admin choice for HOW an agent is told that
// a main-context item it had pulled was voted out (Main-Context Governance,
// feature 20260903-101046, FR-021). Three closed modes; the server refuses
// anything else. Optimistic update with revert on failure, the
// `GuestJoinConfig` pattern.
import React, { useCallback, useEffect, useState } from 'react';
import { getGovernanceSettings, setGovernanceSettings, type RetractionDeliveryMode } from '../api';
import { humanizeApiError } from '../features/org/apiErrors';

interface RetractionDeliveryConfigProps {
  slug: string;
}

export const RETRACTION_DELIVERY_OPTIONS: Array<{ id: RetractionDeliveryMode; label: string; help: string }> = [
  {
    id: 'urgency-routing',
    label: 'Urgency routing (default)',
    help: 'Interrupt only the investigator whose held line or own contribution depends on the retracted item; everyone else who pulled it hears on their next turn.',
  },
  {
    id: 'always-interrupt',
    label: 'Always interrupt',
    help: 'Every agent that pulled the item is interrupted immediately. Loud, and still bounded by the per-participant interrupt budget.',
  },
  {
    id: 'next-interaction',
    label: 'Next interaction only',
    help: 'Nobody is interrupted; agents learn of the retraction the next time they read the room.',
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
    <div className="card" data-testid="retraction-delivery-config">
      <h1>Retraction delivery</h1>
      <p className="muted">
        When an item is voted out of the shared context, agents that had already pulled it are told
        it was retracted and why. This decides how loudly.
      </p>
      {loading ? (
        <p className="muted small">Loading…</p>
      ) : (
        <div role="radiogroup" aria-label="Retraction delivery mode" style={{ display: 'grid', gap: 10 }}>
          {RETRACTION_DELIVERY_OPTIONS.map((o) => (
            <label key={o.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: saving ? 'wait' : 'pointer' }}>
              <input
                type="radio"
                name="retraction-delivery-mode"
                value={o.id}
                checked={mode === o.id}
                disabled={saving}
                onChange={() => void onSelect(o.id)}
              />
              <span>
                <strong>{o.label}</strong>
                <br />
                <span className="muted small">{o.help}</span>
              </span>
            </label>
          ))}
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
