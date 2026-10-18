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
//
// Feature 20260921-101054 (FR-025, research R9): the guidance is now the
// organization's versioned instructions document. This screen reads the
// current version's `body` from `GET /o/:slug/instructions` and writes
// through `PUT /o/:slug/instructions`, preserving the per-component sections
// the Investigation settings section owns. The default instructions and the
// fixed rules still come from the agent definition read. The look is
// unchanged.
//
// PR review finding (concurrent-edit data loss): a save here sends the
// `baseVersion` this screen last loaded; the server refuses a stale one with
// a 409 instead of silently overwriting a section the Investigation settings
// screen saved underneath it. That refusal is shown as a distinct,
// non-destructive notice with an explicit Reload control — the draft is left
// untouched (never auto-reloaded, never auto-merged) so the admin can decide
// whether to reload and reapply.
import React, { useCallback, useEffect, useState } from 'react';
import { getAgentDefinition, type AgentDefinitionView } from '../api';
import {
  INSTRUCTIONS_BODY_MAX,
  getInstructions,
  isInstructionsConflict,
  putInstructions,
  type InstructionsView,
} from '../api/instructions';
import { Button, SectionLabel } from '@landfall/warroom-ui';
import { humanizeApiError } from '../features/org/apiErrors';
import beaconMascot from '@landfall/warroom-ui/src/ds/assets/sprites/beacon-mascot.svg';

const CONFLICT_MESSAGE = 'Someone else saved a newer version. Reload to see it, then reapply your change.';

export function BeaconSettings({ slug }: { slug: string }): React.ReactElement {
  const [view, setView] = useState<AgentDefinitionView | null>(null);
  const [doc, setDoc] = useState<InstructionsView | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    setConflict(false);
    try {
      const [v, d] = await Promise.all([getAgentDefinition(slug), getInstructions(slug)]);
      setView(v);
      setDoc(d);
      setDraft(d.body);
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the agent definition.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(body: string): Promise<void> {
    setSaving(true);
    setError(null);
    setConflict(false);
    try {
      // The sections are this document's other half (Settings → Investigation);
      // carry the ones we loaded so a body-only save keeps them. `baseVersion`
      // is what makes that safe: the write is refused, not silently applied,
      // if the document moved since this screen last loaded it.
      const d = await putInstructions(slug, { body, componentSections: doc?.componentSections ?? {}, baseVersion: doc?.version ?? 0 });
      setDoc(d);
      setDraft(d.body);
    } catch (err) {
      if (isInstructionsConflict(err)) {
        // Non-destructive: leave the draft exactly as the admin typed it and
        // let them choose to reload, rather than silently resyncing (which
        // would discard the edit they were trying to save) or merging.
        setConflict(true);
        setError(CONFLICT_MESSAGE);
      } else {
        setError(humanizeApiError(err, 'Could not save the agent definition.'));
        await load(); // resync — the server is the authority on what was stored
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="card"><h1>Beacon</h1><p className="muted small">Loading…</p></div>;
  if (!view || !doc) return <div className="card"><h1>Beacon</h1>{error && <p className="error">{error}</p>}</div>;

  const dirty = draft.trim() !== doc.body.trim();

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
        maxLength={INSTRUCTIONS_BODY_MAX}
        disabled={saving}
        placeholder="e.g. Prioritize the payments service. We call our staging environment &quot;canary.&quot;"
        onChange={(e) => setDraft(e.target.value)}
      />
      <p className="muted small">
        {draft.length.toLocaleString()}/{INSTRUCTIONS_BODY_MAX.toLocaleString()}
        {doc.version > 0 ? ` · current: v${doc.version}` : ''}
        {' · per-component sections and the version history are under Settings → Investigation'}
      </p>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
        <Button variant="primary" disabled={!dirty} busy={saving} onClick={() => void save(draft.trim())}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <Button
          variant="ghost"
          disabled={saving || !doc.body}
          onClick={() => void save('')}
        >
          Revert to default
        </Button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
          {conflict && (
            <>
              {' '}
              <Button variant="outline" small disabled={saving} onClick={() => void load()}>
                Reload
              </Button>
            </>
          )}
        </p>
      )}
    </div>
  );
}
