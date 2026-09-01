// AdmissionPolicyConfig — the org admin surface for the admission gate
// (feature 034, US4). Admin-gated server-side; this is layer 2 of three
// (product defaults → THIS → per-engagement tightening, stricter only).
//
// The design rule here is that the PRODUCT FLOOR is rendered as a hard LIMIT,
// not offered as a value the server will then reject. A checkbox the floor
// forces on is shown checked and DISABLED with the reason stated, and a
// corroborator input's `min` is the floor's own minimum. An admin should never
// be able to construct a policy, submit it, and be told no — the one thing worse
// than a safety limit is a safety limit you discover by tripping over it.
//
// The server still validates (422 + an audited rejection), because a UI is not a
// security boundary — and `clampToFloor` runs a third time inside the decision
// itself. Three layers, deliberately.
import React, { useCallback, useEffect, useState } from 'react';
import { getAdmissionPolicy, setAdmissionPolicy, type AdmissionPolicyView, type ClaimClass, type EngagementKind } from '../api';
import { Toggle } from '@landfall/warroom-ui';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../features/org/apiErrors';

const CLASSES: ClaimClass[] = ['observation', 'correlation', 'causal', 'directive'];
const KIND: EngagementKind = 'incident'; // the only kind reachable in 034

export function AdmissionPolicyConfig({ slug }: { slug: string }): React.ReactElement {
  const [view, setView] = useState<AdmissionPolicyView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      setView(await getAdmissionPolicy(slug));
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the admission policy.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(patch: { enabled?: boolean; bars?: Partial<Record<ClaimClass, { corroborators?: number }>> }): Promise<void> {
    if (!view) return;
    setSaving(true);
    setError(null);
    try {
      const kinds = patch.bars
        ? { [KIND]: { ...(view.kinds[KIND] ?? {}), bars: { ...(view.kinds[KIND]?.bars ?? {}), ...patch.bars } } }
        : view.kinds;
      setView(await setAdmissionPolicy(slug, { ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}), kinds: kinds as never }));
    } catch (err) {
      setError(humanizeApiError(err, 'Could not change the admission policy.'));
      await load(); // resync — the server is the authority on what was stored
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="card"><h1>Admission gate</h1><p className="muted small">Loading…</p></div>;
  if (!view) return <div className="card"><h1>Admission gate</h1>{error && <p className="error">{error}</p>}</div>;

  const defaults = view.defaults[KIND];
  const effective = (cls: ClaimClass): number => view.kinds[KIND]?.bars?.[cls]?.corroborators ?? defaults.bars[cls].corroborators;
  const floorFor = (cls: ClaimClass) => view.floor.bars[cls] ?? {};

  return (
    <div className="card">
      <h1>Admission gate</h1>
      <p className="muted">
        When on, <b>claims</b> — findings, hypotheses, causal claims and directives, never ordinary chat — are staged
        by default and enter the shared context only once they have earned admission. Claims made before you switch
        this on stay where they are; nothing disappears.
      </p>

      {!view.productEnabled && (
        <p className="muted small">
          <b>Note:</b> the admission gate is disabled at the product level for this deployment
          (<code>ADMISSION_GATE_ENABLED=false</code>), so it stays off regardless of the setting below.
        </p>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Toggle checked={view.enabled} onChange={(next) => void save({ enabled: next })} disabled={saving} label="Admission gate" />
        <span className="muted small">
          {view.enabled ? (view.productEnabled ? 'Claims must earn admission' : 'On for this org, off product-wide') : 'Off — every claim is shared context'}
        </span>
      </div>

      <h2 style={{ marginTop: 16, fontSize: 14 }}>Bars per claim class</h2>
      <p className="muted small">
        Higher-blast-radius claims carry higher bars. Some values are fixed by a product floor no organization can
        cross — those are shown locked, with the reason.
      </p>

      <table className="ds-table" style={{ width: '100%', fontSize: 13 }}>
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>Class</th>
            <th style={{ textAlign: 'left' }}>Corroborators</th>
            <th style={{ textAlign: 'left' }}>Human in the chain</th>
            <th style={{ textAlign: 'left' }}>Member corroborator</th>
          </tr>
        </thead>
        <tbody>
          {CLASSES.map((cls) => {
            const floor = floorFor(cls);
            const min = floor.corroborators ?? 0;
            return (
              <tr key={cls}>
                <td>{cls}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <input
                    type="number"
                    className="ds-input"
                    style={{ width: 70 }}
                    // The floor is the input's own minimum — an admin cannot type
                    // a value the server is going to reject.
                    min={min}
                    max={10}
                    value={effective(cls)}
                    disabled={saving}
                    onChange={(e) => {
                      const n = Math.max(min, Math.min(10, Number(e.target.value) || min));
                      void save({ bars: { [cls]: { corroborators: n } } });
                    }}
                  />
                  {min > 0 && (
                    <span className="muted small" style={{ whiteSpace: 'nowrap' }}>
                      {' '}
                      min {min}
                    </span>
                  )}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked disabled title="Fixed by the product floor: agents alone can never admit a claim." />
                  <span className="muted small"> locked</span>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {floor.requireMemberCorroborator ? (
                    <>
                      <input type="checkbox" checked disabled title={`Fixed by the product floor for ${cls} claims.`} />
                      <span className="muted small"> locked</span>
                    </>
                  ) : (
                    <span className="muted small">{defaults.bars[cls].requireMemberCorroborator ? 'required' : 'not required'}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="muted small" style={{ marginTop: 10 }}>
        A war room can tighten these further for a single incident, but never loosen them — and no setting anywhere
        can permit an admission with no human in the chain.
      </p>

      {error && <p className="error">{error}</p>}
    </div>
  );
}
