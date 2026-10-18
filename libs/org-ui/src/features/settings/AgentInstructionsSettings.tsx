// AgentInstructionsSettings — specs/20261018-ui-overhaul (T066, FR-026, research R9).
// Settings → Agents → Agent instructions: ONE section for what the Beacon and Investigation tabs
// used to split between them. Both wrote the same instructions document through
// `putInstructions` (the body from one, the per-component sections from the other), so a person
// had to know which tab held which half, and the Beacon tab put the 929-word default prompt
// above the editor.
//
// Order now: the editor first (the organization's guidance, its counter, "Use the default instructions"),
// then component guidance (a section that reaches an agent only while that component is pinned),
// then three collapsed disclosures (the default instructions, the fixed security rules, the
// version history), then the reply timing for questions nobody answers, which moved here from
// Governance because it is chat behaviour, not governance. One sticky Save appears once there is
// something to save.
//
// Every behaviour of the two screens is kept. A save sends the `baseVersion` this screen last
// loaded; the server refuses a stale one with a 409 (PR review finding, concurrent-edit data
// loss) and that is shown as a distinct, non-destructive notice with an explicit Reload control:
// the draft is left exactly as the admin typed it, never auto-reloaded, never auto-merged.
// A save carries the body AND the sections, so neither half can overwrite the other.
//
// "Use the default instructions" empties the editor, it does not save. The text in the editor is
// the organization's guidance, added to Beacon's default instructions; an empty body is not a
// blank prompt, it means the run gets the defaults alone (`composeForRun` returns nothing and the
// engine keeps its own prompt). So the button does not load the default text into the editor, and
// the line beside the editor says what empty means. The Beacon tab saved an empty body on the
// spot; with one Save for body and sections, an immediate write would also have saved unsaved
// section edits, so this is a draft change like any other and Discard undoes it.
//
// Admins edit; everyone else reads the current version (member read is the server's, the form is
// never shown to them). The default instructions and fixed rules are admin-only to load, because
// a member's view never showed them.
import React, { useCallback, useEffect, useState } from 'react';
import { Button, InfoTip, Notice } from '@landfall/warroom-ui';
import { getAgentDefinition, getArchitectureMap, type AgentDefinitionView, type ArchitectureElementView } from '../../api';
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
import { ChatQuestionGraceConfig } from '../../admin/ChatQuestionGraceConfig';
import { humanizeApiError } from '../org/apiErrors';
import { SaveBar } from '../shared/SaveBar';
import { SectionHeader } from '../shared/SectionHeader';
import { INSTRUCTIONS_CONFLICT_MESSAGE, availableComponents, currentVersionLine, isDirty, unwrapProse, whenLabel } from './instructionsModel';
import '../shared/settings-sections.css';

export const AGENT_INSTRUCTIONS_TITLE = 'Agent instructions';
/** What this surface can and cannot do. Stays visible: it is a guardrail, not help. */
/** What an empty editor means, shown beside it: the body is added to the defaults, never a replacement for them. */
export const AGENT_INSTRUCTIONS_EMPTY = 'Empty: Beacon follows its default instructions alone.';
export const AGENT_INSTRUCTIONS_GUARDRAIL = 'Tone and guidance only. This cannot grant access or skip human approval.';

interface AgentInstructionsSettingsProps {
  slug: string;
  /** Admins get the editor; everyone else the read-only view. */
  isAdmin: boolean;
}

export function AgentInstructionsSettings({ slug, isAdmin }: AgentInstructionsSettingsProps): React.ReactElement {
  const [view, setView] = useState<InstructionsView | null>(null);
  const [body, setBody] = useState('');
  const [sections, setSections] = useState<Record<string, string>>({});
  const [elements, setElements] = useState<ArchitectureElementView[]>([]);
  const [versions, setVersions] = useState<InstructionVersion[]>([]);
  const [definition, setDefinition] = useState<AgentDefinitionView | null>(null);
  const [definitionFailed, setDefinitionFailed] = useState(false);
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
      // The map, the versions and the default instructions are secondary: a failure there leaves
      // the editor usable and is shown where it would have appeared, not fatal.
      const [map, vers, def] = await Promise.allSettled([
        getArchitectureMap(slug),
        isAdmin ? listInstructionVersions(slug) : Promise.resolve([] as InstructionVersion[]),
        isAdmin ? getAgentDefinition(slug) : Promise.resolve(null),
      ]);
      if (map.status === 'fulfilled') setElements(map.value.elements);
      if (vers.status === 'fulfilled') setVersions(vers.value);
      if (def.status === 'fulfilled') {
        setDefinition(def.value);
        setDefinitionFailed(false);
      } else {
        setDefinitionFailed(true);
      }
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the agent instructions.'));
    } finally {
      setLoading(false);
    }
  }, [slug, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const overLimit = body.length > INSTRUCTIONS_BODY_MAX || Object.values(sections).some((s) => s.length > INSTRUCTIONS_SECTION_MAX);

  async function save(): Promise<void> {
    if (overLimit) {
      setError('Something is over its length limit. Shorten it, then save.');
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(null);
    setConflict(false);
    try {
      // `view.version` is what this screen last loaded; the server refuses the save (409)
      // rather than applying it if the document moved since.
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
        // Non-destructive: the draft (body + sections) is left exactly as typed. The admin decides.
        setConflict(true);
        setError(INSTRUCTIONS_CONFLICT_MESSAGE);
      } else {
        setError(humanizeApiError(err, 'Could not save the agent instructions.'));
      }
    } finally {
      setSaving(false);
    }
  }

  const titleOf = (elementId: string): string => elements.find((e) => e.id === elementId)?.title ?? elementId;

  if (loading) {
    return (
      <div className="card ss-card" data-testid="agent-instructions-settings">
        <SectionHeader title={AGENT_INSTRUCTIONS_TITLE} />
        <p className="ss-form-line">Loading…</p>
      </div>
    );
  }
  if (!view) {
    return (
      <div className="card ss-card" data-testid="agent-instructions-settings">
        <SectionHeader title={AGENT_INSTRUCTIONS_TITLE} />
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    );
  }

  const sectionIds = Object.keys(sections);

  if (!isAdmin) {
    return (
      <section className="card ss-card" data-testid="agent-instructions-settings" data-mode="member">
        <SectionHeader
          title={AGENT_INSTRUCTIONS_TITLE}
          info={<InfoTip label="About agent instructions">What every agent in a war room is told about this organization, on every investigation.</InfoTip>}
        />
        <p className="ss-guardrail">Maintained by the organization&apos;s owners and admins. Ask them for a change.</p>
        <p className="ss-counts">{currentVersionLine(view)}</p>
        {view.body ? <pre className="ss-pre">{view.body}</pre> : <p className="ss-form-line">No instructions have been written yet.</p>}
        {sectionIds.length > 0 && (
          <div className="ss-block">
            <h3 className="ss-block-title">Component guidance</h3>
            {sectionIds.map((id) => (
              <div key={id} className="ss-section-item" data-testid="instructions-section">
                <div className="ss-section-top">
                  <span>{titleOf(id)}</span>
                </div>
                <pre className="ss-pre">{sections[id]}</pre>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  const dirty = isDirty({ body, sections }, view);
  const candidates = availableComponents(elements, sections);

  return (
    <div className="ss-stack" data-testid="agent-instructions-settings" data-mode="admin">
      <div className="card ss-card">
        <SectionHeader
          title={AGENT_INSTRUCTIONS_TITLE}
          info={<InfoTip label="About agent instructions">Added to Beacon&apos;s default instructions.</InfoTip>}
        />
        <textarea
          className="ds-input ss-editor"
          value={body}
          maxLength={INSTRUCTIONS_BODY_MAX}
          disabled={saving}
          placeholder="e.g. Prioritize the payments service. We call our staging environment “canary.”"
          aria-label="Instructions"
          onChange={(e) => setBody(e.target.value)}
        />
        <div className="ss-editor-line">
          <span className="ss-counts">
            <span data-testid="instructions-counter">
              {body.length.toLocaleString()}/{INSTRUCTIONS_BODY_MAX.toLocaleString()}
            </span>
            <span>{currentVersionLine(view)}</span>
            {body.trim() === '' && <span data-testid="instructions-empty">{AGENT_INSTRUCTIONS_EMPTY}</span>}
          </span>
          <Button variant="ghost" small disabled={saving || body === ''} onClick={() => setBody('')}>
            Use the default instructions
          </Button>
        </div>
        <p className="ss-guardrail">{AGENT_INSTRUCTIONS_GUARDRAIL}</p>
        {saved && !dirty && (
          <p className="ss-state" role="status">
            {saved}
          </p>
        )}
        {error && (
          <div className="ss-notices">
            <Notice tone="danger">
              {error}
              {conflict && (
                <>
                  {' '}
                  <Button variant="outline" small disabled={saving} onClick={() => void load()}>
                    Reload
                  </Button>
                </>
              )}
            </Notice>
          </div>
        )}

        <div className="ss-block">
          <h3 className="ss-block-title">
            Component guidance
            <InfoTip label="About component guidance">Sent only while that component is pinned.</InfoTip>
          </h3>
          {sectionIds.length === 0 && <p className="ss-form-line">No component guidance yet.</p>}
          {sectionIds.map((id) => (
            <div key={id} className="ss-section-item" data-testid="instructions-section">
              <div className="ss-section-top">
                <span>{titleOf(id)}</span>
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
                className="ds-input ss-section-editor"
                value={sections[id]}
                maxLength={INSTRUCTIONS_SECTION_MAX}
                disabled={saving}
                aria-label={`Section for ${titleOf(id)}`}
                onChange={(e) => setSections((prev) => ({ ...prev, [id]: e.target.value }))}
              />
              <span className="ss-counts">
                {sections[id].length.toLocaleString()}/{INSTRUCTIONS_SECTION_MAX.toLocaleString()}
              </span>
            </div>
          ))}
          <div className="ss-add-row">
            <select
              className="ds-input"
              value={pick}
              disabled={saving || candidates.length === 0}
              aria-label="Component"
              onChange={(e) => setPick(e.target.value)}
            >
              <option value="">
                {candidates.length === 0
                  ? elements.length === 0
                    ? 'No components in the architecture map'
                    : 'Every component has a section'
                  : 'Choose a component…'}
              </option>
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
        </div>

        <div className="ss-block">
          <details className="ss-disclosure" data-testid="agent-default-instructions">
            <summary>View default instructions</summary>
            <div className="ss-disclosure-body">
              {definition ? (
                <pre className="ss-pre" tabIndex={0}>
                  {unwrapProse(definition.defaultInstructions)}
                </pre>
              ) : (
                <p className="ss-form-line">{definitionFailed ? 'Could not load the default instructions.' : 'Loading…'}</p>
              )}
            </div>
          </details>
          <details className="ss-disclosure" data-testid="agent-security-rules">
            <summary>Security rules</summary>
            <div className="ss-disclosure-body">
              <p className="ss-form-line">Fixed. These always apply and cannot be edited.</p>
              {definition ? (
                <pre className="ss-pre" tabIndex={0}>
                  {unwrapProse(definition.hardRules)}
                </pre>
              ) : (
                <p className="ss-form-line">{definitionFailed ? 'Could not load the security rules.' : 'Loading…'}</p>
              )}
            </div>
          </details>
          <details className="ss-disclosure" data-testid="agent-version-history">
            <summary>Version history</summary>
            <div className="ss-disclosure-body">
              {versions.length === 0 ? (
                <p className="ss-form-line">No versions saved yet.</p>
              ) : (
                <ul className="ss-versions" data-testid="instructions-versions">
                  {versions.map((v) => (
                    <li key={v.version}>
                      v{v.version}
                      {v.version === view.version ? ' (current)' : ''} · saved by {v.actorName || v.actorId || 'unknown'}
                      {v.createdAt ? ` · ${whenLabel(v.createdAt)}` : ''} · {v.bodyLength.toLocaleString()} chars
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        </div>
      </div>

      <ChatQuestionGraceConfig slug={slug} />

      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={() => void save()}
        onDiscard={() => {
          setBody(view.body);
          setSections({ ...view.componentSections });
          setError(null);
          setConflict(false);
          setSaved(null);
        }}
      />
    </div>
  );
}
