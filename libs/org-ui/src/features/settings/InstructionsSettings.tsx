// InstructionsSettings — the organization's instructions document (feature
// 20260921-101054, FR-025, research R9): the standing guidance every agent
// receives on every investigation, plus optional per-component sections
// that reach an agent only when that component is pinned to the room.
//
// Admins edit and save (each save appends a version, audited as
// `instructions.changed`); members read the current version with the
// `SettingsManagedByAdmins` explanation — never a form. Plain useState +
// useCallback load, the `AdminAdmitConfig.tsx` convention for a single-screen
// settings panel.
//
// PR review finding (concurrent-edit data loss): a save sends the
// `baseVersion` this screen last loaded; the server refuses a stale one with
// a 409 instead of silently overwriting a concurrent edit (e.g. the Beacon
// panel saving underneath this one). That refusal is shown as a distinct,
// non-destructive notice with an explicit Reload control — the draft (body
// and sections) is left exactly as the admin left it, never auto-reloaded or
// auto-merged.
import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import { getArchitectureMap, type ArchitectureElementView } from '../../api';
import {
  INSTRUCTIONS_BODY_MAX,
  INSTRUCTIONS_SECTION_MAX,
  getInstructions,
  isInstructionsConflict,
  listInstructionVersions,
  putInstructions,
  type InstructionVersion,
  type InstructionsView,
} from '../../api/instructions';
import { humanizeApiError } from '../org/apiErrors';

export const INSTRUCTIONS_TITLE = 'Investigation instructions';
export const INSTRUCTIONS_CONFLICT_MESSAGE = 'Someone else saved a newer version. Reload to see it, then reapply your change.';

interface InstructionsSettingsProps {
  slug: string;
  /** Admins get the editor; everyone else the read-only view. */
  isAdmin: boolean;
}

function when(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** "current: v3 · saved by <actor> · <when>" for the version list's head. */
export function currentVersionLine(view: Pick<InstructionsView, 'version' | 'updatedBy' | 'updatedByName' | 'updatedAt'>): string {
  if (view.version <= 0) return 'No version saved yet';
  const parts = [`current: v${view.version}`];
  // Prefer the person's name; the actor id is the fallback, never the point.
  const who = view.updatedByName?.trim() || view.updatedBy;
  if (who) parts.push(`saved by ${who}`);
  if (view.updatedAt) parts.push(when(view.updatedAt));
  return parts.join(' · ');
}

/** The map elements not yet given a section, for the "add a section" pick-list. */
export function availableComponents(
  elements: readonly ArchitectureElementView[],
  sections: Record<string, string>,
): ArchitectureElementView[] {
  return elements.filter((e) => e.status !== 'deleted' && !(e.id in sections)).sort((a, b) => a.title.localeCompare(b.title));
}

/** Whether the draft differs from what the server holds. */
export function isDirty(draft: { body: string; sections: Record<string, string> }, view: InstructionsView): boolean {
  if (draft.body !== view.body) return true;
  const a = Object.entries(draft.sections).sort();
  const b = Object.entries(view.componentSections).sort();
  return JSON.stringify(a) !== JSON.stringify(b);
}

export function InstructionsSettings({ slug, isAdmin }: InstructionsSettingsProps): React.ReactElement {
  const [view, setView] = useState<InstructionsView | null>(null);
  const [body, setBody] = useState('');
  const [sections, setSections] = useState<Record<string, string>>({});
  const [elements, setElements] = useState<ArchitectureElementView[]>([]);
  const [versions, setVersions] = useState<InstructionVersion[]>([]);
  const [pick, setPick] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    setConflict(false);
    try {
      const v = await getInstructions(slug);
      setView(v);
      setBody(v.body);
      setSections({ ...v.componentSections });
      // The map and the versions are secondary: a failure there leaves the
      // editor usable and is shown, not fatal.
      const [map, vers] = await Promise.allSettled([getArchitectureMap(slug), isAdmin ? listInstructionVersions(slug) : Promise.resolve([])]);
      if (map.status === 'fulfilled') setElements(map.value.elements);
      if (vers.status === 'fulfilled') setVersions(vers.value);
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the instructions document.'));
    } finally {
      setLoading(false);
    }
  }, [slug, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(): Promise<void> {
    setSaving(true);
    setError(null);
    setSaved(null);
    setConflict(false);
    try {
      // `view.version` is what this screen last loaded — the server refuses
      // the save (409) rather than applying it if the document moved since.
      // `save` is only reachable once `view` has loaded, but its type stays
      // nullable across the closure, hence the fallback.
      const v = await putInstructions(slug, { body, componentSections: sections, baseVersion: view?.version ?? 0 });
      setView(v);
      setBody(v.body);
      setSections({ ...v.componentSections });
      setSaved(`Saved as v${v.version}.`);
      try {
        setVersions(await listInstructionVersions(slug));
      } catch {
        /* the list is a convenience; the save already succeeded */
      }
    } catch (err) {
      if (isInstructionsConflict(err)) {
        // Non-destructive: the draft (body + sections) is left exactly as
        // typed — no auto-reload, no auto-merge. The admin decides.
        setConflict(true);
        setError(INSTRUCTIONS_CONFLICT_MESSAGE);
      } else {
        setError(humanizeApiError(err, 'Could not save the instructions document.'));
      }
    } finally {
      setSaving(false);
    }
  }

  const titleOf = (elementId: string): string => elements.find((e) => e.id === elementId)?.title ?? elementId;

  if (loading) {
    return (
      <div className="card" data-testid="instructions-settings">
        <h1>{INSTRUCTIONS_TITLE}</h1>
        <p className="muted small">Loading…</p>
      </div>
    );
  }
  if (!view) {
    return (
      <div className="card" data-testid="instructions-settings">
        <h1>{INSTRUCTIONS_TITLE}</h1>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  const sectionIds = Object.keys(sections);
  const dirty = isDirty({ body, sections }, view);
  const overLimit = body.length > INSTRUCTIONS_BODY_MAX || Object.values(sections).some((s) => s.length > INSTRUCTIONS_SECTION_MAX);

  if (!isAdmin) {
    return (
      <section className="card" data-testid="instructions-settings" data-mode="member">
        <h1>{INSTRUCTIONS_TITLE}</h1>
        <p className="muted">
          What every agent in a war room is told about this organization, on every investigation. It is
          maintained by the organization&apos;s owners and admins; you can read it here and ask them for a
          change.
        </p>
        <p className="muted small">{currentVersionLine(view)}</p>
        {view.body ? (
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{view.body}</pre>
        ) : (
          <p className="muted small">No instructions have been written yet.</p>
        )}
        {sectionIds.length > 0 && (
          <>
            <h2 style={{ marginTop: 16, fontSize: 14 }}>Per-component sections</h2>
            {sectionIds.map((id) => (
              <div key={id} data-testid="instructions-section" style={{ marginBottom: 10 }}>
                <b>{titleOf(id)}</b>
                <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, marginTop: 4, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{sections[id]}</pre>
              </div>
            ))}
          </>
        )}
      </section>
    );
  }

  const candidates = availableComponents(elements, sections);

  return (
    <div className="card" data-testid="instructions-settings" data-mode="admin">
      <h1>{INSTRUCTIONS_TITLE}</h1>
      <p className="muted">
        Standing guidance every agent receives on every investigation, house terminology, which systems
        matter, where the runbooks live. Each save is a new version and is audited. A per-component
        section reaches an agent only while that component is pinned to the room.
      </p>

      <h2 style={{ marginTop: 16, fontSize: 14 }}>Instructions</h2>
      <textarea
        className="ds-input"
        style={{ width: '100%', minHeight: 160, fontSize: 13 }}
        value={body}
        maxLength={INSTRUCTIONS_BODY_MAX}
        disabled={saving}
        placeholder="e.g. Prioritize the payments service. We call our staging environment &quot;canary.&quot; Runbooks live in the ops repository under /runbooks."
        aria-label="Instructions"
        onChange={(e) => setBody(e.target.value)}
      />
      <p className="muted small" data-testid="instructions-counter">
        {body.length.toLocaleString()}/{INSTRUCTIONS_BODY_MAX.toLocaleString()}
      </p>

      <h2 style={{ marginTop: 16, fontSize: 14 }}>Per-component sections</h2>
      <p className="muted small">
        Guidance that applies to one architecture component, delivered only when that component is pinned
        to an incident. Pick a component from the architecture map.
      </p>
      {sectionIds.length === 0 && <p className="muted small">No component sections yet.</p>}
      {sectionIds.map((id) => (
        <div key={id} data-testid="instructions-section" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <b>{titleOf(id)}</b>
            <Button
              variant="ghost"
              small
              disabled={saving}
              aria-label={`Remove the section for ${titleOf(id)}`}
              onClick={() =>
                setSections((prev) => {
                  const next = { ...prev };
                  delete next[id];
                  return next;
                })
              }
            >
              Remove
            </Button>
          </div>
          <textarea
            className="ds-input"
            style={{ width: '100%', minHeight: 80, fontSize: 13 }}
            value={sections[id]}
            maxLength={INSTRUCTIONS_SECTION_MAX}
            disabled={saving}
            aria-label={`Section for ${titleOf(id)}`}
            onChange={(e) => setSections((prev) => ({ ...prev, [id]: e.target.value }))}
          />
          <p className="muted small">
            {sections[id].length.toLocaleString()}/{INSTRUCTIONS_SECTION_MAX.toLocaleString()}
          </p>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select
          className="ds-input"
          value={pick}
          disabled={saving || candidates.length === 0}
          aria-label="Component"
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">{candidates.length === 0 ? (elements.length === 0 ? 'No components in the architecture map' : 'Every component has a section') : 'Choose a component…'}</option>
          {candidates.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          small
          disabled={saving || !pick}
          onClick={() => {
            if (!pick) return;
            setSections((prev) => ({ ...prev, [pick]: '' }));
            setPick('');
          }}
        >
          Add section
        </Button>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 16 }}>
        <Button variant="primary" disabled={!dirty || overLimit} busy={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <span className="muted small">{currentVersionLine(view)}</span>
      </div>
      {saved && !dirty && (
        <p className="muted small" role="status">
          {saved}
        </p>
      )}
      {error && (
        <p className="error small" role="alert">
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

      {versions.length > 0 && (
        <>
          <h2 style={{ marginTop: 16, fontSize: 14 }}>Versions</h2>
          <ul className="muted small" data-testid="instructions-versions" style={{ paddingLeft: 18, margin: 0 }}>
            {versions.map((v) => (
              <li key={v.version}>
                v{v.version}
                {v.version === view.version ? ' (current)' : ''} · saved by {v.actorName || v.actorId || 'unknown'}
                {v.createdAt ? ` · ${when(v.createdAt)}` : ''} · {v.bodyLength.toLocaleString()} chars
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
