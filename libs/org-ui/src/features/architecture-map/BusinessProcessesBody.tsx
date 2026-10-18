// BusinessProcessesBody — the pure presentational half of the business-process catalog
// (specs/20261017-business-process-impact, US2). No data fetching and no hooks that need a provider, so
// it renders with `renderToStaticMarkup`; BusinessProcessesSection.tsx supplies the data and handlers.
//
// Wording follows the product's confidence rule: a process or link that was inferred, not documented or
// confirmed, is labelled as inferred and carries a Confirm action for administrators. Nothing here is
// phrased as fact unless it is established.
import React, { useState } from 'react';
import { Badge, Button, SectionLabel } from '@landfall/warroom-ui';
import { PROCESS_QUESTIONS, type CatalogFinding, type ProcessCalibrationView, type BusinessProcessInput, type BusinessProcessLinkView, type BusinessProcessView, type QuestionnaireAnswer } from '../../api';

export interface TechnicalElementOption {
  id: string;
  title: string;
}

export interface BusinessProcessesHandlers {
  create: (input: BusinessProcessInput) => Promise<unknown>;
  update: (processId: string, input: Partial<BusinessProcessInput>) => Promise<unknown>;
  confirm: (processId: string) => Promise<unknown>;
  link: (processId: string, elementId: string) => Promise<unknown>;
  confirmLink: (linkId: string) => Promise<unknown>;
  unlink: (linkId: string) => Promise<unknown>;
  importAnswers: (answers: QuestionnaireAnswer[]) => Promise<{ created: string[]; skipped: string[] }>;
  /** specs/20261017-business-impact-v2 slice 2. Optional so a caller without SLO support can omit them. */
  bindSlo?: (processId: string, sloId: string, authoritative: boolean) => Promise<unknown>;
  unbindSlo?: (processId: string, sloId: string) => Promise<unknown>;
  /** slice 6. Optional so a caller without subscriptions can omit them. */
  subscribe?: (processId: string, channel: string) => Promise<unknown>;
  unsubscribe?: (processId: string, channel: string) => Promise<unknown>;
}

/** One of the organization's SLOs, offered for binding. */
export interface SloOption {
  id: string;
  name: string;
}

/**
 * What recent closed incidents say about a process's links, in plain words, or `null` when there is nothing to say.
 * A suggestion for an administrator; nothing is changed automatically.
 */
export function calibrationText(c: ProcessCalibrationView | undefined, incidentsConsidered: number): string | null {
  if (!c || incidentsConsidered === 0) return null;
  const inN = (n: number): string =>
    incidentsConsidered === 1 ? 'in the last closed incident' : `in ${n} of the last ${incidentsConsidered} closed incidents`;
  if (c.review === 'missing-link') {
    return `Reported affected ${inN(c.hurtUnmapped)} without a link to what was touched. Consider linking it to the systems involved.`;
  }
  if (c.review === 'soft-dependency') {
    return `At risk ${inN(c.predictedNotHurt)} and never reported affected. Its links may be softer dependencies than they look; worth reviewing.`;
  }
  if (c.hurtMapped > 0) {
    const atRisk = c.predictedNotHurt > 0 ? `; at risk without harm ${inN(c.predictedNotHurt)}` : '';
    return `Affected ${inN(c.hurtMapped)}${atRisk}.`;
  }
  return null;
}

/** Plain words for each catalog finding (specs/20261017-business-impact-v2 slice 4). */
export const FINDING_TEXT: Record<CatalogFinding, string> = {
  'no-links': 'Not linked to any system, so no incident can show it.',
  'unconfirmed-links': 'Some links are inferred and not yet confirmed.',
  'no-owner': 'No owner, so nobody is named to decide or to tell.',
  'no-recovery-target': 'No recovery target, so the room cannot say when it is overdue.',
  'tier-target-mismatch': 'Its recovery target is longer than its tier usually allows (tier 1 up to 8 hours, tier 2 up to 72 hours, tier 3 up to two weeks, tier 4 up to a month).',
};

/** One line for the top of the tab, or `null` when every process is in good shape. */
export function catalogHealthText(processes: readonly { findings?: CatalogFinding[] }[]): string | null {
  const needing = processes.filter((p) => (p.findings?.length ?? 0) > 0).length;
  if (processes.length === 0 || needing === 0) return null;
  const one = needing === 1;
  return `${needing} of ${processes.length} ${processes.length === 1 ? 'process' : 'processes'} ${one ? 'needs' : 'need'} attention before ${one ? 'it' : 'they'} can be relied on in an incident.`;
}

export const SLO_HELP =
  'When a linked SLO burns its error budget fast during an incident, this process is shown as affected. Mark a link authoritative only if that SLO really measures the process; otherwise it stays a working theory.';

export function profileSummary(p: BusinessProcessView['profile']): string | null {
  const parts: string[] = [];
  if (p.criticalityTier !== null) parts.push(`Tier ${p.criticalityTier}`);
  if (p.rtoMinutes !== null) parts.push(`recovery target ${p.rtoMinutes} min`);
  if (p.owner) parts.push(`owner ${p.owner}`);
  if (p.affectedWho) parts.push(`affects ${p.affectedWho}`);
  return parts.length ? parts.join(', ') : null;
}

function ConfidenceBadge({ confidence }: { confidence: BusinessProcessView['confidence'] }): React.ReactElement {
  return confidence === 'established' ? (
    <Badge small tone="success">
      confirmed
    </Badge>
  ) : (
    <Badge small tone="warning" title="Inferred from an incident or a candidate answer. It stays a working theory until an administrator confirms it.">
      inferred (working theory)
    </Badge>
  );
}

function LinkRow({ link, isAdmin, busy, onConfirm, onRemove }: { link: BusinessProcessLinkView; isAdmin: boolean; busy: boolean; onConfirm: () => void; onRemove: () => void }): React.ReactElement {
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span>relies on {link.toTitle}</span>
      <ConfidenceBadge confidence={link.confidence} />
      {isAdmin && link.confidence !== 'established' && (
        <Button small variant="outline" disabled={busy} onClick={onConfirm}>
          Confirm link
        </Button>
      )}
      {isAdmin && (
        <Button small variant="ghost" disabled={busy} onClick={onRemove}>
          Remove
        </Button>
      )}
    </li>
  );
}

function ProcessForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial?: BusinessProcessView;
  submitLabel: string;
  busy: boolean;
  onSubmit: (input: BusinessProcessInput) => Promise<unknown>;
  onCancel?: () => void;
}): React.ReactElement {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [summary, setSummary] = useState(initial?.summary ?? '');
  const [owner, setOwner] = useState(initial?.profile.owner ?? '');
  const [tier, setTier] = useState(initial?.profile.criticalityTier?.toString() ?? '');
  const [rto, setRto] = useState(initial?.profile.rtoMinutes?.toString() ?? '');
  const [workaround, setWorkaround] = useState(initial?.profile.workaround ?? '');
  const [affectedWho, setAffectedWho] = useState(initial?.profile.affectedWho ?? '');
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setError(null);
    try {
      await onSubmit({
        title: title.trim(),
        summary: summary.trim(),
        profile: {
          owner: owner.trim() || null,
          criticalityTier: tier ? Number(tier) : null,
          rtoMinutes: rto ? Number(rto) : null,
          workaround: workaround.trim() || null,
          affectedWho: affectedWho.trim() || null,
        },
      });
      if (!initial) {
        setTitle('');
        setSummary('');
        setOwner('');
        setTier('');
        setRto('');
        setWorkaround('');
        setAffectedWho('');
      }
    } catch (e) {
      setError((e as Error).message || 'Could not save the process.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="ds-label">Name</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Checkout" maxLength={120} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="ds-label">What it is for</span>
        <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Customers pay for their order" maxLength={1000} />
      </label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="ds-label">Owner</span>
          <input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Payments team" />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="ds-label">Criticality (1 most, 4 least)</span>
          <select value={tier} onChange={(e) => setTier(e.target.value)}>
            <option value="">Not set</option>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="ds-label">Recovery target (minutes)</span>
          <input type="number" min={1} value={rto} onChange={(e) => setRto(e.target.value)} placeholder="30" />
        </label>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="ds-label">What people do by hand while it is down</span>
        <input value={workaround} onChange={(e) => setWorkaround(e.target.value)} placeholder="Take orders by phone" maxLength={1000} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="ds-label">Who is affected when it fails</span>
        <input value={affectedWho} onChange={(e) => setAffectedWho(e.target.value)} placeholder="Customers in the EU" maxLength={1000} />
      </label>
      {error && (
        <div role="alert" className="ds-muted">
          {error}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button variant="primary" small disabled={!title.trim()} busy={busy} onClick={() => void submit()}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="ghost" small onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

export const SUBSCRIPTION_HELP =
  'When this process is confirmed affected, changes level or works again, Landfall sends one short update here automatically: how bad, since when, the recovery target and the owner. Inferred items are never sent.';

/** Channels that get automatic updates for a process (slice 6). Shown to everyone; edited by administrators. */
function Subscriptions({ process, isAdmin, busy, handlers }: { process: BusinessProcessView; isAdmin: boolean; busy: boolean; handlers: BusinessProcessesHandlers }): React.ReactElement | null {
  const [channel, setChannel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const subs = process.subscriptions ?? [];
  const canEdit = isAdmin && handlers.subscribe && handlers.unsubscribe;
  if (subs.length === 0 && !canEdit) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {subs.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span>Updates go to</span>
          {subs.map((c) => (
            <span key={c} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Badge small tone="accent">
                {c}
              </Badge>
              {canEdit && (
                <Button small variant="ghost" disabled={busy} aria-label={`Stop updates to ${c}`} onClick={() => void handlers.unsubscribe!(process.id, c)}>
                  Remove
                </Button>
              )}
            </span>
          ))}
        </div>
      )}
      {canEdit && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            aria-label={`Send ${process.title} updates to a channel`}
            placeholder="#exec-updates or email:cfo@example.com"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            style={{ minWidth: 0, width: 260 }}
          />
          <Button
            small
            variant="outline"
            disabled={!channel.trim()} busy={busy}
            title={SUBSCRIPTION_HELP}
            onClick={() => {
              setError(null);
              handlers.subscribe!(process.id, channel.trim()).then(
                () => setChannel(''),
                (e: unknown) => setError((e as Error).message || 'Could not add that channel.'),
              );
            }}
          >
            Send updates
          </Button>
          {error && (
            <span role="alert" className="ds-muted">
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function SloBindings({ process, slos, isAdmin, busy, handlers }: { process: BusinessProcessView; slos: SloOption[]; isAdmin: boolean; busy: boolean; handlers: BusinessProcessesHandlers }): React.ReactElement | null {
  const [target, setTarget] = useState('');
  const bound = process.slos ?? [];
  const boundIds = new Set(bound.map((b) => b.sloId));
  const options = slos.filter((o) => !boundIds.has(o.id));
  const canEdit = isAdmin && handlers.bindSlo && handlers.unbindSlo;
  if (bound.length === 0 && (!canEdit || options.length === 0)) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {bound.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {bound.map((b) => (
            <li key={b.sloId} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>measured by SLO {b.name}</span>
              <Badge small tone={b.authoritative ? 'success' : 'neutral'}>
                {b.authoritative ? 'authoritative' : 'working theory'}
              </Badge>
              {canEdit && (
                <>
                  <Button small variant="ghost" disabled={busy} onClick={() => void handlers.bindSlo!(process.id, b.sloId, !b.authoritative)}>
                    {b.authoritative ? 'Not authoritative' : 'Mark authoritative'}
                  </Button>
                  <Button small variant="ghost" disabled={busy} onClick={() => void handlers.unbindSlo!(process.id, b.sloId)}>
                    Remove
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && options.length > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select aria-label={`Measure ${process.title} by an SLO`} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Measured by SLO...</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <Button
            small
            variant="outline"
            disabled={!target} busy={busy}
            title={SLO_HELP}
            onClick={() => {
              void handlers.bindSlo!(process.id, target, false).then(() => setTarget(''));
            }}
          >
            Add SLO
          </Button>
        </div>
      )}
    </div>
  );
}

function ProcessRow({
  process,
  technical,
  slos,
  calibration,
  isAdmin,
  busy,
  handlers,
}: {
  process: BusinessProcessView;
  technical: TechnicalElementOption[];
  slos: SloOption[];
  calibration: string | null;
  isAdmin: boolean;
  busy: boolean;
  handlers: BusinessProcessesHandlers;
}): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState('');
  const summary = profileSummary(process.profile);
  const linkedIds = new Set(process.links.map((l) => l.toElementId));
  const options = technical.filter((t) => !linkedIds.has(t.id));

  return (
    <div className="am-row" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong>{process.title}</strong>
        <ConfidenceBadge confidence={process.confidence} />
        {isAdmin && process.confidence !== 'established' && (
          <Button small variant="outline" disabled={busy} onClick={() => void handlers.confirm(process.id)}>
            Confirm process
          </Button>
        )}
        {isAdmin && (
          <Button small variant="ghost" onClick={() => setEditing((v) => !v)}>
            {editing ? 'Close' : 'Edit'}
          </Button>
        )}
      </div>
      {process.summary && <div className="ds-muted">{process.summary}</div>}
      {summary && <div className="ds-muted">{summary}</div>}
      {process.profile.workaround && <div className="ds-muted">By hand meanwhile: {process.profile.workaround}</div>}
      {calibration && (
        <div className="ds-muted" role="note" style={{ fontStyle: 'italic' }}>
          {calibration}
        </div>
      )}
      {/* 'no-links' is left out here: the row already says it is not linked (below). It still counts in the summary. */}
      {isAdmin && (process.findings ?? []).some((f) => f !== 'no-links') && (
        <ul className="ds-muted" style={{ margin: 0, paddingLeft: 18, fontSize: 12 }} aria-label={`What ${process.title} is missing`}>
          {process.findings!
            .filter((f) => f !== 'no-links')
            .map((f) => (
              <li key={f}>{FINDING_TEXT[f]}</li>
            ))}
        </ul>
      )}

      {editing && (
        <ProcessForm
          initial={process}
          submitLabel="Save changes"
          busy={busy}
          onSubmit={async (input) => {
            await handlers.update(process.id, input);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}

      {process.links.length === 0 ? (
        <div className="ds-muted">Not linked to any system yet, so it will not show up when an incident touches one.</div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {process.links.map((l) => (
            <LinkRow key={l.id} link={l} isAdmin={isAdmin} busy={busy} onConfirm={() => void handlers.confirmLink(l.id)} onRemove={() => void handlers.unlink(l.id)} />
          ))}
        </ul>
      )}

      {isAdmin && options.length > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select aria-label={`Link ${process.title} to a system`} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Relies on...</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
              </option>
            ))}
          </select>
          <Button
            small
            variant="outline"
            disabled={!target} busy={busy}
            onClick={() => {
              void handlers.link(process.id, target).then(() => setTarget(''));
            }}
          >
            Add link
          </Button>
        </div>
      )}

      <SloBindings process={process} slos={slos} isAdmin={isAdmin} busy={busy} handlers={handlers} />
      <Subscriptions process={process} isAdmin={isAdmin} busy={busy} handlers={handlers} />
    </div>
  );
}

function Questionnaire({ busy, onImport }: { busy: boolean; onImport: BusinessProcessesHandlers['importAnswers'] }): React.ReactElement {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ created: string[]; skipped: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setError(null);
    const payload = PROCESS_QUESTIONS.map((q) => ({
      question: q.question,
      lines: (answers[q.id] ?? '').split('\n').map((l) => l.trim()).filter(Boolean),
    })).filter((a) => a.lines.length > 0);
    if (payload.length === 0) return;
    try {
      setResult(await onImport(payload));
      setAnswers({});
    } catch (e) {
      setError((e as Error).message || 'Could not add those.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p className="ds-muted" style={{ margin: 0 }}>
        Answer in your own words, one per line. Each line becomes a candidate process that stays inferred until you confirm it. Nothing is guessed for you.
      </p>
      {PROCESS_QUESTIONS.map((q) => (
        <label key={q.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="ds-label">{q.question}</span>
          <textarea rows={3} value={answers[q.id] ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} placeholder={q.hint} />
        </label>
      ))}
      {error && <div role="alert" className="ds-muted">{error}</div>}
      {result && (
        <div className="ds-muted">
          Added {result.created.length}{result.skipped.length ? `, skipped ${result.skipped.length} already in the catalog` : ''}.
        </div>
      )}
      <div>
        <Button variant="primary" small busy={busy} onClick={() => void submit()}>
          Add candidates
        </Button>
      </div>
    </div>
  );
}

export function BusinessProcessesBody({
  processes,
  technical,
  slos = [],
  calibration,
  isAdmin,
  busy,
  handlers,
}: {
  processes: BusinessProcessView[];
  technical: TechnicalElementOption[];
  /** The organization's SLOs, offered for binding (specs/20261017-business-impact-v2 slice 2). */
  slos?: SloOption[];
  /** How predictions held up across recent closed incidents (slice 3). */
  calibration?: { incidentsConsidered: number; processes: ProcessCalibrationView[] } | null;
  isAdmin: boolean;
  busy: boolean;
  handlers: BusinessProcessesHandlers;
}): React.ReactElement {
  const [adding, setAdding] = useState(false);
  const [guided, setGuided] = useState(false);
  const inferred = processes.filter((p) => p.confidence !== 'established').length;

  return (
    <div>
      <div className="am-section-head">
        <SectionLabel className="ds-label--eyebrow">Business processes ({processes.length})</SectionLabel>
        {isAdmin && (
          <div style={{ display: 'flex', gap: 8 }}>
            <Button small variant="outline" onClick={() => setGuided((v) => !v)}>
              {guided ? 'Hide questions' : 'Start from a few questions'}
            </Button>
            <Button small variant="primary" onClick={() => setAdding((v) => !v)}>
              {adding ? 'Close' : 'Add a process'}
            </Button>
          </div>
        )}
      </div>
      <p className="ds-muted">
        What your organization does, linked to the systems each part relies on. When an incident touches a system, the room and the manager brief name the business areas that depend on it.
        You can also upload a business document on the Sources tab and choose the Business domain.
      </p>
      {isAdmin && catalogHealthText(processes) && (
        <p className="ds-muted" role="status">
          {catalogHealthText(processes)}
        </p>
      )}
      {inferred > 0 && (
        <p className="ds-muted">
          {inferred} {inferred === 1 ? 'process is' : 'processes are'} inferred and not yet confirmed. Inferred items always appear as working theories.
        </p>
      )}

      {isAdmin && guided && <Questionnaire busy={busy} onImport={handlers.importAnswers} />}
      {isAdmin && adding && <ProcessForm submitLabel="Add process" busy={busy} onSubmit={handlers.create} />}

      {processes.length === 0 ? (
        <p className="ds-muted">{isAdmin ? 'No business processes yet. Add one, answer a few questions, or upload a document.' : 'No business processes have been mapped yet.'}</p>
      ) : (
        <div className="am-rows">
          {processes.map((p) => (
            <ProcessRow
              key={p.id}
              process={p}
              technical={technical}
              slos={slos}
              calibration={calibration ? calibrationText(calibration.processes.find((c) => c.processId === p.id), calibration.incidentsConsidered) : null}
              isAdmin={isAdmin}
              busy={busy}
              handlers={handlers}
            />
          ))}
        </div>
      )}
    </div>
  );
}
