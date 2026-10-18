// BusinessProcessesBody — the pure presentational half of the business-process catalog
// (specs/20261017-business-process-impact, US2). No data fetching and no hooks that need a provider, so
// it renders with `renderToStaticMarkup`; BusinessProcessesSection.tsx supplies the data and handlers.
//
// specs/20261018-ui-overhaul (T076, FR-029): the catalog is a table (Process, Tier, Owner, Systems,
// Status) and a row opens ONE side panel for everything else: edit, links, SLOs and updates. The two
// header buttons and three paragraphs became a section header with an InfoTip; the row carries at most
// two controls (a checkbox for an inferred process and its name). Every behaviour of the old rows is
// still here, one click away in the panel, and an administrator can confirm several inferred processes
// at once.
//
// Wording follows the product's confidence rule: a process or link that was inferred, not documented or
// confirmed, is labelled "inferred" and carries a Confirm action for administrators. Nothing here is
// phrased as fact unless it is established.
import React, { useState } from 'react';
import { Badge, Button, DataTable, Drawer, EmptyState, Field, InfoTip, Menu, Notice, type DataTableColumn } from '@landfall/warroom-ui';
import { SectionHeader } from '../shared/SectionHeader';
import { humanizeApiError } from '../org/apiErrors';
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
/** What a bulk confirm did: the ids that went through, how many did not, and the first reason. */
export interface BulkConfirmOutcome {
  confirmed: string[];
  failed: number;
  firstError?: unknown;
}

/** Confirm each id on its own, so one failure neither stops the rest nor hides which went through. */
export async function confirmEach(ids: Iterable<string>, confirm: (id: string) => Promise<unknown>): Promise<BulkConfirmOutcome> {
  const outcome: BulkConfirmOutcome = { confirmed: [], failed: 0 };
  for (const id of ids) {
    try {
      await confirm(id);
      outcome.confirmed.push(id);
    } catch (e) {
      if (outcome.failed === 0) outcome.firstError = e;
      outcome.failed += 1;
    }
  }
  return outcome;
}

/** The one sentence a partly failed bulk confirm leaves on the page. */
export function bulkConfirmFailureText(outcome: BulkConfirmOutcome): string {
  const total = outcome.confirmed.length + outcome.failed;
  const head = `${outcome.failed} of ${total} ${total === 1 ? 'process' : 'processes'} could not be confirmed.`;
  return `${head} ${humanizeApiError(outcome.firstError, 'Try again.')}`;
}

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

export const SECTION_HELP = 'Business areas shown in the room when a system fails. Inferred items stay working theories until an administrator confirms them.';

export function profileSummary(p: BusinessProcessView['profile']): string | null {
  const parts: string[] = [];
  if (p.criticalityTier !== null) parts.push(`Tier ${p.criticalityTier}`);
  if (p.rtoMinutes !== null) parts.push(`recovery target ${p.rtoMinutes} min`);
  if (p.owner) parts.push(`owner ${p.owner}`);
  if (p.affectedWho) parts.push(`affects ${p.affectedWho}`);
  return parts.length ? parts.join(', ') : null;
}

/** The systems a process relies on, for the table: the first two by name, then a count. */
export function systemsText(links: readonly { toTitle: string }[]): string {
  if (links.length === 0) return 'None yet';
  const names = links.slice(0, 2).map((l) => l.toTitle);
  const more = links.length - names.length;
  return more > 0 ? `${names.join(', ')} +${more}` : names.join(', ');
}

function ConfidenceBadge({ confidence }: { confidence: BusinessProcessView['confidence'] }): React.ReactElement {
  return confidence === 'established' ? (
    <Badge small tone="success">
      confirmed
    </Badge>
  ) : (
    <Badge small tone="warning" title="Inferred from an incident or a candidate answer. It stays a working theory until an administrator confirms it.">
      inferred
    </Badge>
  );
}

function LinkRow({ link, isAdmin, busy, onConfirm, onRemove }: { link: BusinessProcessLinkView; isAdmin: boolean; busy: boolean; onConfirm: () => void; onRemove: () => void }): React.ReactElement {
  return (
    <li className="am-biz-row">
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
    <div className="am-form">
      <Field label="Name">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Checkout" maxLength={120} />
      </Field>
      <Field label="What it is for">
        <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Customers pay for their order" maxLength={1000} />
      </Field>
      <Field label="Owner">
        <input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Payments team" />
      </Field>
      <Field label="Criticality (1 most, 4 least)">
        <select value={tier} onChange={(e) => setTier(e.target.value)}>
          <option value="">Not set</option>
          {[1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Recovery target (minutes)">
        <input type="number" min={1} value={rto} onChange={(e) => setRto(e.target.value)} placeholder="30" />
      </Field>
      <Field label="What people do by hand while it is down">
        <input value={workaround} onChange={(e) => setWorkaround(e.target.value)} placeholder="Take orders by phone" maxLength={1000} />
      </Field>
      <Field label="Who is affected when it fails">
        <input value={affectedWho} onChange={(e) => setAffectedWho(e.target.value)} placeholder="Customers in the EU" maxLength={1000} />
      </Field>
      {error && (
        <div role="alert" className="ds-error">
          {error}
        </div>
      )}
      <div className="am-form-actions">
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
    <section className="am-biz-section" aria-label="Updates">
      <div className="am-biz-row">
        <h3 className="am-panel-label">Updates</h3>
        <InfoTip label="About automatic updates">{SUBSCRIPTION_HELP}</InfoTip>
      </div>
      {subs.length > 0 && (
        <div className="am-biz-row">
          <span>Updates go to</span>
          {subs.map((c) => (
            <span key={c} className="am-biz-row">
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
        <div className="am-biz-row">
          <input
            aria-label={`Send ${process.title} updates to a channel`}
            placeholder="#exec-updates or email:cfo@example.com"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            style={{ minWidth: 0, flex: '1 1 200px' }}
          />
          <Button
            small
            variant="outline"
            disabled={!channel.trim()} busy={busy}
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
            <span role="alert" className="ds-error">
              {error}
            </span>
          )}
        </div>
      )}
    </section>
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
    <section className="am-biz-section" aria-label="SLOs">
      <div className="am-biz-row">
        <h3 className="am-panel-label">SLOs</h3>
        <InfoTip label="About SLO bindings">{SLO_HELP}</InfoTip>
      </div>
      {bound.length > 0 && (
        <ul className="am-biz-list">
          {bound.map((b) => (
            <li key={b.sloId} className="am-biz-row">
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
        <div className="am-biz-row">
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
            onClick={() => {
              void handlers.bindSlo!(process.id, target, false).then(() => setTarget(''));
            }}
          >
            Add SLO
          </Button>
        </div>
      )}
    </section>
  );
}

/** Everything about one process, opened from its row: details and edit, systems it relies on, SLOs, updates. */
function ProcessPanel({
  process,
  technical,
  slos,
  calibration,
  isAdmin,
  busy,
  handlers,
  initiallyEditing = false,
}: {
  process: BusinessProcessView;
  technical: TechnicalElementOption[];
  slos: SloOption[];
  calibration: string | null;
  isAdmin: boolean;
  busy: boolean;
  handlers: BusinessProcessesHandlers;
  initiallyEditing?: boolean;
}): React.ReactElement {
  const [editing, setEditing] = useState(initiallyEditing);
  const [target, setTarget] = useState('');
  const summary = profileSummary(process.profile);
  const linkedIds = new Set(process.links.map((l) => l.toElementId));
  const options = technical.filter((t) => !linkedIds.has(t.id));
  const findings = (process.findings ?? []).filter((f) => f !== 'no-links');

  return (
    <div className="am-panel" data-testid="business-process-panel">
      <div className="am-panel-facts">
        <ConfidenceBadge confidence={process.confidence} />
        {isAdmin && process.confidence !== 'established' && (
          <Button small variant="outline" disabled={busy} onClick={() => void handlers.confirm(process.id)}>
            Confirm process
          </Button>
        )}
        {isAdmin && !editing && (
          <Button small variant="ghost" onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
      </div>

      {editing ? (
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
      ) : (
        <div className="am-biz-list">
          {process.summary && <div>{process.summary}</div>}
          {summary && <div className="am-biz-quiet">{summary}</div>}
          {process.profile.workaround && <div className="am-biz-quiet">By hand meanwhile: {process.profile.workaround}</div>}
          {calibration && (
            <div className="am-biz-quiet" role="note" style={{ fontStyle: 'italic' }}>
              {calibration}
            </div>
          )}
        </div>
      )}

      {/* 'no-links' is left out here: the Systems section already says it is not linked. It still counts in the summary. */}
      {isAdmin && findings.length > 0 && (
        <ul className="am-biz-findings" aria-label={`What ${process.title} is missing`}>
          {findings.map((f) => (
            <li key={f}>{FINDING_TEXT[f]}</li>
          ))}
        </ul>
      )}

      <section className="am-biz-section" aria-label="Systems">
        <h3 className="am-panel-label">Systems</h3>
        {process.links.length === 0 ? (
          <div className="am-biz-quiet">{FINDING_TEXT['no-links']}</div>
        ) : (
          <ul className="am-biz-list">
            {process.links.map((l) => (
              <LinkRow key={l.id} link={l} isAdmin={isAdmin} busy={busy} onConfirm={() => void handlers.confirmLink(l.id)} onRemove={() => void handlers.unlink(l.id)} />
            ))}
          </ul>
        )}
        {isAdmin && options.length > 0 && (
          <div className="am-biz-row">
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
      </section>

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
    <div className="am-form">
      <Notice tone="info">One answer per line. Each stays inferred until you confirm it; nothing is guessed.</Notice>
      {PROCESS_QUESTIONS.map((q) => (
        <Field key={q.id} label={q.question}>
          <textarea rows={3} value={answers[q.id] ?? ''} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} placeholder={q.hint} />
        </Field>
      ))}
      {error && <div role="alert" className="ds-error">{error}</div>}
      {result && (
        <div className="am-biz-quiet" role="status">
          Added {result.created.length}{result.skipped.length ? `, skipped ${result.skipped.length} already in the catalog` : ''}.
        </div>
      )}
      <div className="am-form-actions">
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
  initialOpenId = null,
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
  /** Open this process's panel on first render (string-render tests; a person opens one with a click). */
  initialOpenId?: string | null;
}): React.ReactElement {
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [dialog, setDialog] = useState<'add' | 'questions' | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [confirmFailure, setConfirmFailure] = useState<string | null>(null);

  const inferredIds = processes.filter((p) => p.confidence !== 'established').map((p) => p.id);
  const allInferredSelected = inferredIds.length > 0 && inferredIds.every((id) => selected.has(id));
  const open = processes.find((p) => p.id === openId) ?? null;
  const health = isAdmin ? catalogHealthText(processes) : null;
  const canSelect = isAdmin && inferredIds.length > 0;

  const toggle = (id: string): void => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const confirmSelected = async (): Promise<void> => {
    setConfirming(true);
    setConfirmFailure(null);
    try {
      const outcome = await confirmEach(selected, handlers.confirm);
      // What went through leaves the selection; what did not stays, so one press retries it.
      setSelected(new Set([...selected].filter((id) => !outcome.confirmed.includes(id))));
      if (outcome.failed > 0) setConfirmFailure(bulkConfirmFailureText(outcome));
    } finally {
      setConfirming(false);
    }
  };

  const columns: DataTableColumn<BusinessProcessView>[] = [
    {
      id: 'process',
      header: canSelect ? (
        <span className="am-biz-name">
          <input
            type="checkbox"
            aria-label="Select every inferred process"
            checked={allInferredSelected}
            onChange={() => setSelected(allInferredSelected ? new Set() : new Set(inferredIds))}
          />
          Process
        </span>
      ) : (
        'Process'
      ),
      cell: (p) => (
        <span className="am-biz-name">
          {canSelect &&
            (p.confidence !== 'established' ? (
              <input type="checkbox" aria-label={`Select ${p.title}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
            ) : (
              <span style={{ width: 16, flex: 'none' }} aria-hidden="true" />
            ))}
          <button type="button" className="am-biz-open" onClick={() => setOpenId(p.id)}>
            {p.title}
          </button>
        </span>
      ),
    },
    { id: 'tier', header: 'Tier', priority: 2, cell: (p) => (p.profile.criticalityTier !== null ? `Tier ${p.profile.criticalityTier}` : 'Not set') },
    { id: 'owner', header: 'Owner', priority: 3, cell: (p) => p.profile.owner || 'Not set' },
    { id: 'systems', header: 'Systems', priority: 2, cell: (p) => systemsText(p.links) },
    {
      id: 'status',
      header: 'Status',
      cell: (p) => (
        <span className="am-biz-name">
          <ConfidenceBadge confidence={p.confidence} />
          {isAdmin && (p.findings ?? []).length > 0 && <span className="am-biz-quiet">needs attention</span>}
        </span>
      ),
    },
  ];

  const action = isAdmin ? (
    <>
      {selected.size > 0 && (
        <Button small variant="outline" busy={busy || confirming} onClick={() => void confirmSelected()}>
          Confirm selected ({selected.size})
        </Button>
      )}
      <Button small variant="primary" onClick={() => setDialog('add')}>
        Add a process
      </Button>
      <Menu label="More business actions" items={[{ id: 'questions', label: 'Start from a few questions', onSelect: () => setDialog('questions') }]} />
    </>
  ) : undefined;

  return (
    <div className="am-biz">
      <SectionHeader title={`Business processes (${processes.length})`} info={<InfoTip label="About business processes">{SECTION_HELP}</InfoTip>} action={action} />
      {health && <Notice tone="warning">{health}</Notice>}
      {confirmFailure && <Notice tone="danger">{confirmFailure}</Notice>}

      <DataTable
        label="Business processes"
        columns={columns}
        rows={processes}
        rowKey={(p) => p.id}
        empty={
          <EmptyState
            title={isAdmin ? 'No business processes yet.' : 'No business processes have been mapped yet.'}
            hint={isAdmin ? 'Add one, answer a few questions, or upload a business document on the Sources tab.' : undefined}
            action={
              isAdmin ? (
                <span className="am-form-actions" style={{ justifyContent: 'center' }}>
                  <Button small variant="primary" onClick={() => setDialog('add')}>
                    Add a process
                  </Button>
                  <Button small variant="outline" onClick={() => setDialog('questions')}>
                    Start from a few questions
                  </Button>
                </span>
              ) : undefined
            }
          />
        }
      />

      <Drawer open={open !== null} onOpenChange={(next) => !next && setOpenId(null)} title={open?.title ?? 'Process'} size="md">
        {open && (
          <ProcessPanel
            key={open.id}
            process={open}
            technical={technical}
            slos={slos}
            calibration={calibration ? calibrationText(calibration.processes.find((c) => c.processId === open.id), calibration.incidentsConsidered) : null}
            isAdmin={isAdmin}
            busy={busy}
            handlers={handlers}
          />
        )}
      </Drawer>
      <Drawer open={isAdmin && dialog === 'add'} onOpenChange={(next) => !next && setDialog(null)} title="Add a process" size="md">
        <ProcessForm
          submitLabel="Add process"
          busy={busy}
          onSubmit={async (input) => {
            await handlers.create(input);
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      </Drawer>
      <Drawer open={isAdmin && dialog === 'questions'} onOpenChange={(next) => !next && setDialog(null)} title="A few questions" size="md">
        <Questionnaire busy={busy} onImport={handlers.importAnswers} />
      </Drawer>
    </div>
  );
}
