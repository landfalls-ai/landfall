// BeaconSettings — the org admin surface for the Diagnosis Agent's
// ("Beacon's") editable definition (feature 20260819, Org-Editable Agent
// Definitions). Mirrors AdmissionPolicyConfig.tsx's shape: plain useState +
// useCallback load, no separate hook file — that split isn't this codebase's
// real convention for a single-screen admin config panel.
//
// Read (defaultInstructions/hardRules/orgInstructions) is member-level on the
// server; write (orgInstructions) is admin-gated — this screen is reachable
// by any member, but only an admin's Save actually persists (a 403 on save
// surfaces as a normal error, same as every other admin-gated write in this
// app when a non-admin somehow reaches the control).
//
// Brand pass (2026-08-19): the page that configures Beacon now shows him,
// using the sprite already vendored into this app for the sign-in header
// (AuthBrandHeader.tsx:20) — no new asset, no cross-app import. Same
// `.ds-figurehead` treatment as GrandboPage, so the two character-named
// surfaces read as a pair rather than two one-off decorations.
import React, { useCallback, useEffect, useState } from 'react';
import { getAgentDefinition, putAgentDefinition, type AgentDefinitionView } from '../api';
import { Button, SectionLabel } from '@landfall/warroom-ui';
import { humanizeApiError } from '../features/org/apiErrors';
import beaconMascot from '@landfall/warroom-ui/src/ds/assets/sprites/beacon-mascot.svg';

export function BeaconSettings({ slug }: { slug: string }): React.ReactElement {
  const [view, setView] = useState<AgentDefinitionView | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const v = await getAgentDefinition(slug);
      setView(v);
      setDraft(v.orgInstructions ?? '');
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the agent definition.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(orgInstructions: string | null): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const v = await putAgentDefinition(slug, orgInstructions);
      setView(v);
      setDraft(v.orgInstructions ?? '');
    } catch (err) {
      setError(humanizeApiError(err, 'Could not save the agent definition.'));
      await load(); // resync — the server is the authority on what was stored
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="card"><h1>Beacon</h1><p className="muted small">Loading…</p></div>;
  if (!view) return <div className="card"><h1>Beacon</h1>{error && <p className="error">{error}</p>}</div>;

  const dirty = draft.trim() !== (view.orgInstructions ?? '');

  return (
    <div className="card">
      <div className="ds-figurehead">
        <div className="ds-figurehead-text">
          <SectionLabel className="ds-label--eyebrow" style={{ display: 'block' }}>
            Investigating agent
          </SectionLabel>
          <h1 style={{ marginTop: 6 }}>Beacon</h1>
          <p className="muted" style={{ marginBottom: 0 }}>
            Beacon is Landfall's investigating agent. You can add your own investigation guidance below
            — house terminology, which systems matter most, tone — and it runs alongside the default
            instructions on every future investigation for this organization. This surface controls
            <b> tone and guidance only</b>. It cannot grant Beacon access to new tools or data, and it
            cannot let it skip the human approval step before any change — those are fixed, and nothing
            here can affect them.
          </p>
        </div>
        <img
          src={beaconMascot}
          alt="Beacon, Landfall's pixel lighthouse mascot"
          className="ds-figurehead-figure"
          loading="lazy"
          decoding="async"
        />
      </div>

      <h2 style={{ marginTop: 16, fontSize: 14 }}>Default instructions</h2>
      <p className="muted small">What Beacon does for every organization, unless customized below.</p>
      <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{view.defaultInstructions}</pre>

      <h2 style={{ marginTop: 16, fontSize: 14 }}>Security rules (fixed, not editable)</h2>
      <p className="muted small">
        These always apply, unmodified, regardless of anything added below — they are not part of
        the editable surface.
      </p>
      <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, opacity: 0.75, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{view.hardRules}</pre>

      <h2 style={{ marginTop: 16, fontSize: 14 }}>Your organization's guidance</h2>
      <textarea
        className="ds-input"
        style={{ width: '100%', minHeight: 120, fontSize: 13 }}
        value={draft}
        maxLength={2000}
        disabled={saving}
        placeholder="e.g. Prioritize the payments service. We call our staging environment &quot;canary.&quot;"
        onChange={(e) => setDraft(e.target.value)}
      />
      <p className="muted small">{draft.length}/2000</p>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
        <Button variant="primary" disabled={saving || !dirty} onClick={() => void save(draft)}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <Button
          variant="ghost"
          disabled={saving || !view.orgInstructions}
          onClick={() => void save(null)}
        >
          Revert to default
        </Button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
