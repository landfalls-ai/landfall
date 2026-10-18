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
//
// specs/20261018-ui-overhaul (T064, FR-026, FR-027, FR-032): the page leads with ONE sentence
// and the three gate modes as plain radios, each with an InfoTip. The three modes and what they
// do are unchanged. The per-type bars sit under a collapsed "Advanced" disclosure with plain
// column names; the always-locked "human in the chain" column is one visible line, because no
// setting can change it. When the gate is not enforcing, a visible notice says so.
import React, { useCallback, useEffect, useState } from 'react';
import { Choice, InfoTip, Notice } from '@landfall/warroom-ui';
import { getAdmissionPolicy, setAdmissionPolicy, type AdmissionPolicyView, type ClaimClass, type EngagementKind, type GateMode } from '../api';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../features/org/apiErrors';
import { SectionHeader } from '../features/shared/SectionHeader';
import '../features/shared/settings-sections.css';

const CLASSES: ClaimClass[] = ['observation', 'correlation', 'causal', 'directive'];
const KIND: EngagementKind = 'incident'; // the only kind reachable in 034

/** The three-state gate (#253), written from the UI since Main-Context
 * Governance (feature 20260903-101046, FR-027). Enforcing is the shipped
 * default for every organization; the other two are an administrator's
 * deliberate step back, named as such. `help` is the text of each option's
 * InfoTip (specs/20261018-ui-overhaul, T064): the mode names stay visible
 * (FR-011), what they do is one tap away. */
export const GATE_MODE_OPTIONS: Array<{ id: GateMode; label: string; help: string }> = [
  { id: 'on', label: 'Enforcing', help: 'Findings wait until enough people agree. This is the default.' },
  { id: 'shadow', label: 'Report-only', help: 'Nothing is held. You see what would have been.' },
  { id: 'off', label: 'Off', help: 'Everything enters at once, marked gate off.' },
];

/** The classes' names as a person reads them. */
const CLASS_LABEL: Record<ClaimClass, string> = {
  observation: 'Observation',
  correlation: 'Correlation',
  causal: 'Causal',
  directive: 'Directive',
};

export const GATE_SENTENCE = "Findings wait for a person's check before agents share them.";
export const HUMAN_REQUIRED_LINE = 'A person is always required. No setting changes that.';
export const NOT_HELD_NOTICE = 'Findings are not being held.';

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

  async function save(patch: { mode?: GateMode; bars?: Partial<Record<ClaimClass, { corroborators?: number }>> }): Promise<void> {
    if (!view) return;
    setSaving(true);
    setError(null);
    try {
      const kinds = patch.bars
        ? { [KIND]: { ...(view.kinds[KIND] ?? {}), bars: { ...(view.kinds[KIND]?.bars ?? {}), ...patch.bars } } }
        : view.kinds;
      setView(await setAdmissionPolicy(slug, { ...(patch.mode !== undefined ? { mode: patch.mode } : {}), kinds: kinds as never }));
    } catch (err) {
      setError(humanizeApiError(err, 'Could not change the admission policy.'));
      await load(); // resync — the server is the authority on what was stored
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="card ss-card"><SectionHeader title="Admission gate" /><p className="ss-form-line">Loading…</p></div>;
  if (!view) return <div className="card ss-card"><SectionHeader title="Admission gate" />{error && <Notice tone="danger">{error}</Notice>}</div>;

  return <AdmissionPolicyBody view={view} saving={saving} error={error} onSave={(patch) => void save(patch)} />;
}

/** The loaded card. Pure of the API (the container owns loading and saving), so a test renders it from a fixture. */
export function AdmissionPolicyBody({
  view,
  saving,
  error,
  onSave,
}: {
  view: AdmissionPolicyView;
  saving: boolean;
  error: string | null;
  onSave: (patch: { mode?: GateMode; bars?: Partial<Record<ClaimClass, { corroborators?: number }>> }) => void;
}): React.ReactElement {
  const defaults = view.defaults[KIND];
  const effective = (cls: ClaimClass): number => view.kinds[KIND]?.bars?.[cls]?.corroborators ?? defaults.bars[cls].corroborators;
  const floorFor = (cls: ClaimClass) => view.floor.bars[cls] ?? {};
  const mode: GateMode = view.mode ?? (view.enabled ? 'on' : 'off');

  return (
    <div className="card ss-card" data-testid="admission-policy-config">
      <SectionHeader title="Admission gate" />
      <p className="ss-lead">
        {GATE_SENTENCE}{' '}
        <InfoTip label="About the admission gate">
          Findings, hypotheses and proposals are held until they earn admission to the shared context. Ordinary chat is never held. Items from before the gate was switched on stay where they are.
        </InfoTip>
      </p>

      <div role="radiogroup" aria-label="Admission gate mode" className="ss-choice-stack" data-testid="admission-gate-mode">
        {GATE_MODE_OPTIONS.map((o) => (
          <Choice
            key={o.id}
            type="radio"
            name="admission-gate-mode"
            value={o.id}
            label={o.label}
            info={<InfoTip label={`About ${o.label}`}>{o.help}</InfoTip>}
            checked={mode === o.id}
            disabled={saving}
            onChange={() => onSave({ mode: o.id })}
          />
        ))}
      </div>

      {(mode !== 'on' || !view.productEnabled || error) && (
        <div className="ss-notices">
          {(mode !== 'on' || !view.productEnabled) && <Notice tone="warning">{NOT_HELD_NOTICE}</Notice>}
          {!view.productEnabled && (
            <Notice tone="info">
              The gate is disabled for this deployment (<code>ADMISSION_GATE_ENABLED=false</code>), so it stays off whatever you choose here.
            </Notice>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
        </div>
      )}

      <p className="ss-lead ss-lead--spaced">{HUMAN_REQUIRED_LINE}</p>

      <details className="ss-disclosure">
        <summary>Advanced: bars per finding type</summary>
        <div className="ss-disclosure-body">
          <p className="ss-form-line">Riskier findings need more agreement. A room can raise these for one incident, never lower them.</p>
          <div className="ss-table-scroll">
            <table className="ss-table">
              <thead>
                <tr>
                  <th>Finding type</th>
                  <th>People who must agree</th>
                  <th>A member must agree</th>
                </tr>
              </thead>
              <tbody>
                {CLASSES.map((cls) => {
                  const floor = floorFor(cls);
                  const min = floor.corroborators ?? 0;
                  const memberRequired = floor.requireMemberCorroborator ?? defaults.bars[cls].requireMemberCorroborator;
                  return (
                    <tr key={cls}>
                      <th scope="row">{CLASS_LABEL[cls]}</th>
                      <td>
                        <input
                          type="number"
                          className="ds-input"
                          aria-label={`People who must agree for ${CLASS_LABEL[cls].toLowerCase()} findings`}
                          // The floor is the input's own minimum — an admin cannot type
                          // a value the server is going to reject.
                          min={min}
                          max={10}
                          value={effective(cls)}
                          disabled={saving}
                          onChange={(e) => {
                            const n = Math.max(min, Math.min(10, Number(e.target.value) || min));
                            onSave({ bars: { [cls]: { corroborators: n } } });
                          }}
                        />
                        {min > 0 && <span className="ss-minimum">(minimum {min})</span>}
                      </td>
                      <td>
                        {memberRequired ? 'Required' : 'Not required'}
                        {floor.requireMemberCorroborator && <span className="ss-minimum">(minimum)</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </div>
  );
}
