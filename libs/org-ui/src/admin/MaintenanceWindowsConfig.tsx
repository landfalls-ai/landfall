// MaintenanceWindowsConfig — the org admin CRUD UI for maintenance/suppression windows
// (specs/20260910-222116-maintenance-suppression-windows, epic #201, story #230, US1).
//
// S2 (senior design review): an earlier draft of this plan pointed at a nonexistent
// `apps/web/src/pages/settings/MaintenanceWindowsPage.tsx`. The real precedent — followed here —
// is `AdminAdmitConfig.tsx`/`RetractionDeliveryConfig.tsx`: a plain component under
// `apps/web/src/admin/`, wired into `OrgDashboardPage.tsx`'s `settings` tab as one more
// `SETTINGS_SECTIONS` entry, not a page of its own.
//
// specs/20261018-ui-overhaul (T063, FR-005, FR-011, FR-019, FR-024): the page opens on the LIST,
// not on a form. Each window is a row (name, schedule, scope, an enable switch, a menu with Edit
// and Delete); "New window" and Edit open the same form in a side panel (`Drawer`); Delete asks
// first; the suppression history sits behind a disclosure. What must stay visible stays visible:
// "Needs a source or a service." and the UTC labels. The paragraph that restated the title is an
// InfoTip beside it.
//
// Edit can change a window's name, schedule and scope VALUES but not its kind (recurring or
// one-off) and cannot remove a scope that was set: the PATCH route merges a patch into what is
// stored, so it can neither unset a field nor flip the kind. The form says so rather than
// pretending (see `formToUpdate`).
import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Choice, Drawer, EmptyState, Field, InfoTip, Menu, Notice, Toggle } from '@landfall/warroom-ui';
import {
  createMaintenanceWindow,
  deleteMaintenanceWindow,
  listMaintenanceWindows,
  listSuppressedTriggers,
  updateMaintenanceWindow,
  type MaintenanceWindowCreate,
  type MaintenanceWindowUpdate,
  type MaintenanceWindowView,
  type SuppressedTriggerView,
} from '../api';
import { humanizeApiError } from '../features/org/apiErrors';
import { SectionHeader } from '../features/shared/SectionHeader';
import '../features/shared/settings-sections.css';

interface MaintenanceWindowsConfigProps {
  slug: string;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FORM_ID = 'maintenance-window-form';

function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60)
    .toString()
    .padStart(2, '0');
  const m = (minutes % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

/** "2026-09-11 02:00" in UTC. */
function utcStamp(iso: string | undefined): string {
  return iso ? new Date(iso).toISOString().replace('T', ' ').slice(0, 16) : '?';
}

/** A human summary of a window's schedule: "Every day 02:00 to 03:00 UTC",
 * "Every Mon, Wed, Fri 02:00 to 03:00 UTC" or "One-off, 2026-09-11 02:00 to 03:00 UTC". Never raw field names. */
export function recurrenceSummary(w: MaintenanceWindowView): string {
  if (w.recurrenceKind === 'one_off') {
    const start = utcStamp(w.oneOffStartAt);
    const end = utcStamp(w.oneOffEndAt);
    // The same day reads shorter: the end drops its date.
    const endText = start.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end;
    return `One-off, ${start} to ${endText} UTC`;
  }
  const days = [...(w.recurringDaysOfWeekUtc ?? [])].sort((a, b) => a - b);
  const every = days.length === 7 ? 'Every day' : days.length === 0 ? 'Every ?' : `Every ${days.map((d) => DAY_LABELS[d]).join(', ')}`;
  const start = w.recurringStartMinuteUtc ?? 0;
  const end = start + (w.recurringDurationMinutes ?? 0);
  return `${every} ${minutesToClock(start)} to ${minutesToClock(end % 1440)} UTC`;
}

/** "Source datadog, Service staging-api", or a dash when the window has no scope. */
export function scopeSummary(w: MaintenanceWindowView): string {
  const parts = [w.scopeSource ? `Source ${w.scopeSource}` : null, w.scopeServiceId ? `Service ${w.scopeServiceId}` : null].filter(
    (p): p is string => p !== null,
  );
  return parts.length > 0 ? parts.join(' · ') : '-';
}

export type FormState = {
  name: string;
  scopeSource: string;
  scopeServiceId: string;
  recurrenceKind: 'one_off' | 'recurring';
  /** `YYYY-MM-DDTHH:mm`, read as UTC. */
  oneOffStartAt: string;
  oneOffEndAt: string;
  recurringDays: Set<number>;
  recurringStartTime: string; // "HH:MM"
  recurringDurationMinutes: string;
};

export function emptyForm(): FormState {
  return {
    name: '',
    scopeSource: '',
    scopeServiceId: '',
    recurrenceKind: 'recurring',
    oneOffStartAt: '',
    oneOffEndAt: '',
    recurringDays: new Set([0, 1, 2, 3, 4, 5, 6]),
    recurringStartTime: '02:00',
    recurringDurationMinutes: '60',
  };
}

/** The form for an existing window, so Edit starts from what is stored. */
export function windowToForm(w: MaintenanceWindowView): FormState {
  const base = emptyForm();
  return {
    ...base,
    name: w.name,
    scopeSource: w.scopeSource ?? '',
    scopeServiceId: w.scopeServiceId ?? '',
    recurrenceKind: w.recurrenceKind,
    oneOffStartAt: w.oneOffStartAt ? new Date(w.oneOffStartAt).toISOString().slice(0, 16) : '',
    oneOffEndAt: w.oneOffEndAt ? new Date(w.oneOffEndAt).toISOString().slice(0, 16) : '',
    recurringDays: w.recurringDaysOfWeekUtc && w.recurringDaysOfWeekUtc.length > 0 ? new Set(w.recurringDaysOfWeekUtc) : base.recurringDays,
    recurringStartTime: w.recurringStartMinuteUtc !== undefined ? minutesToClock(w.recurringStartMinuteUtc) : base.recurringStartTime,
    recurringDurationMinutes: w.recurringDurationMinutes !== undefined ? String(w.recurringDurationMinutes) : base.recurringDurationMinutes,
  };
}

export function clockToMinutes(hhmm: string): number | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return undefined;
  return h * 60 + min;
}

/** A `datetime-local` value is read as UTC, because the field is labelled UTC. */
function utcInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(`${value.length === 16 ? `${value}:00` : value}Z`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** The first thing wrong with the form, in plain words, or null when it can be sent. */
export function validateForm(f: FormState): string | null {
  if (f.name.trim().length === 0) return 'Give the window a name.';
  if (f.scopeSource.trim().length === 0 && f.scopeServiceId.trim().length === 0) return 'Needs a source or a service.';
  if (f.recurrenceKind === 'one_off') {
    const start = utcInputToIso(f.oneOffStartAt);
    const end = utcInputToIso(f.oneOffEndAt);
    if (!start || !end) return 'Pick a start and an end.';
    if (new Date(end) <= new Date(start)) return 'The end must be after the start.';
    return null;
  }
  if (f.recurringDays.size === 0) return 'Pick at least one day.';
  if (clockToMinutes(f.recurringStartTime) === undefined) return 'Enter a start time like 02:00.';
  const duration = Number.parseInt(f.recurringDurationMinutes, 10);
  if (!Number.isFinite(duration) || duration < 1 || duration > 1440) return 'Duration must be 1 to 1440 minutes.';
  return null;
}

export function formToCreate(f: FormState): MaintenanceWindowCreate | null {
  if (validateForm(f) !== null) return null;
  const base = {
    name: f.name.trim(),
    ...(f.scopeSource.trim() ? { scopeSource: f.scopeSource.trim() } : {}),
    ...(f.scopeServiceId.trim() ? { scopeServiceId: f.scopeServiceId.trim() } : {}),
  };
  if (f.recurrenceKind === 'one_off') {
    return {
      ...base,
      recurrenceKind: 'one_off',
      oneOffStartAt: utcInputToIso(f.oneOffStartAt),
      oneOffEndAt: utcInputToIso(f.oneOffEndAt),
    } as MaintenanceWindowCreate;
  }
  return {
    ...base,
    recurrenceKind: 'recurring',
    recurringDaysOfWeekUtc: [...f.recurringDays].sort(),
    recurringStartMinuteUtc: clockToMinutes(f.recurringStartTime),
    recurringDurationMinutes: Number.parseInt(f.recurringDurationMinutes, 10),
  } as MaintenanceWindowCreate;
}

/** The PATCH for an Edit, or the reason it cannot be sent. The kind is never in it and a scope
 * that was set cannot be cleared: the route merges a patch into the stored window. */
export function formToUpdate(form: FormState, existing: MaintenanceWindowView): { patch: MaintenanceWindowUpdate } | { error: string } {
  const f: FormState = { ...form, recurrenceKind: existing.recurrenceKind };
  const invalid = validateForm(f);
  if (invalid) return { error: invalid };
  if ((existing.scopeSource && !f.scopeSource.trim()) || (existing.scopeServiceId && !f.scopeServiceId.trim())) {
    return { error: 'A scope can be changed but not removed. Create a new window instead.' };
  }
  const create = formToCreate(f);
  if (!create) return { error: 'Check the schedule.' };
  const { recurrenceKind: _kind, ...patch } = create;
  void _kind;
  return { patch };
}

interface MaintenanceWindowFormProps {
  form: FormState;
  setForm: (update: (f: FormState) => FormState) => void;
  /** Editing keeps the kind fixed. */
  editing: boolean;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
}

/** The create/edit form, rendered inside the Drawer. */
export function MaintenanceWindowForm({ form, setForm, editing, error, onSubmit }: MaintenanceWindowFormProps): React.ReactElement {
  const toggleDay = (day: number): void =>
    setForm((f) => {
      const next = new Set(f.recurringDays);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return { ...f, recurringDays: next };
    });
  return (
    <form id={FORM_ID} className="ss-form" onSubmit={onSubmit} data-testid="maintenance-window-create-form" noValidate>
      {error && <Notice tone="danger">{error}</Notice>}
      <Field label="Name">
        <input
          type="text"
          className="ds-input"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          placeholder="e.g. Nightly staging deploy"
        />
      </Field>
      <Field label="Trigger source (optional)">
        <input
          type="text"
          className="ds-input"
          value={form.scopeSource}
          onChange={(e) => setForm((f) => ({ ...f, scopeSource: e.target.value }))}
          placeholder="e.g. datadog"
        />
      </Field>
      <Field label="Service or entity (optional)">
        <input
          type="text"
          className="ds-input"
          value={form.scopeServiceId}
          onChange={(e) => setForm((f) => ({ ...f, scopeServiceId: e.target.value }))}
          placeholder="e.g. staging-api"
        />
      </Field>
      <p className="ss-form-line">Needs a source or a service.</p>

      <div role="radiogroup" aria-label="Schedule type" className="ss-choice-row">
        <Choice
          type="radio"
          name="recurrenceKind"
          label="Recurring"
          checked={form.recurrenceKind === 'recurring'}
          disabled={editing}
          onChange={() => setForm((f) => ({ ...f, recurrenceKind: 'recurring' }))}
        />
        <Choice
          type="radio"
          name="recurrenceKind"
          label="One-off"
          checked={form.recurrenceKind === 'one_off'}
          disabled={editing}
          onChange={() => setForm((f) => ({ ...f, recurrenceKind: 'one_off' }))}
        />
      </div>

      {form.recurrenceKind === 'recurring' ? (
        <>
          <div>
            <span className="ss-label" id="maintenance-days-label">
              Days (UTC)
            </span>
            <div className="ss-days" role="group" aria-labelledby="maintenance-days-label">
              {DAY_LABELS.map((label, day) => (
                <button
                  key={label}
                  type="button"
                  className="ss-day"
                  aria-pressed={form.recurringDays.has(day)}
                  aria-label={DAY_NAMES[day]}
                  onClick={() => toggleDay(day)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="ss-pair">
            <Field label="Start time (UTC)">
              <input
                type="time"
                className="ds-input"
                value={form.recurringStartTime}
                onChange={(e) => setForm((f) => ({ ...f, recurringStartTime: e.target.value }))}
              />
            </Field>
            <Field label="Duration (minutes)">
              <input
                type="number"
                className="ds-input"
                min={1}
                max={1440}
                value={form.recurringDurationMinutes}
                onChange={(e) => setForm((f) => ({ ...f, recurringDurationMinutes: e.target.value }))}
              />
            </Field>
          </div>
        </>
      ) : (
        <div className="ss-pair">
          <Field label="Start (UTC)">
            <input
              type="datetime-local"
              className="ds-input"
              value={form.oneOffStartAt}
              onChange={(e) => setForm((f) => ({ ...f, oneOffStartAt: e.target.value }))}
            />
          </Field>
          <Field label="End (UTC)">
            <input
              type="datetime-local"
              className="ds-input"
              value={form.oneOffEndAt}
              onChange={(e) => setForm((f) => ({ ...f, oneOffEndAt: e.target.value }))}
            />
          </Field>
        </div>
      )}
    </form>
  );
}

export function MaintenanceWindowsConfig({ slug }: MaintenanceWindowsConfigProps): React.ReactElement {
  const [windows, setWindows] = useState<MaintenanceWindowView[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The panel: closed, a new window, or the window being edited. */
  const [panel, setPanel] = useState<{ editing: MaintenanceWindowView | null } | null>(null);
  const [form, setFormState] = useState<FormState>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<SuppressedTriggerView[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      setWindows(await listMaintenanceWindows(slug));
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load maintenance windows.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  function openNew(): void {
    setFormState(emptyForm());
    setFormError(null);
    setPanel({ editing: null });
  }

  function openEdit(w: MaintenanceWindowView): void {
    setFormState(windowToForm(w));
    setFormError(null);
    setPanel({ editing: w });
  }

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const editing = panel?.editing ?? null;
    setFormError(null);
    if (editing) {
      const result = formToUpdate(form, editing);
      if ('error' in result) {
        setFormError(result.error);
        return;
      }
      setSaving(true);
      try {
        const updated = await updateMaintenanceWindow(slug, editing.id, result.patch);
        setWindows((prev) => (prev ?? []).map((x) => (x.id === editing.id ? updated : x)));
        setPanel(null);
      } catch (err) {
        setFormError(humanizeApiError(err, 'Could not save the maintenance window.'));
      } finally {
        setSaving(false);
      }
      return;
    }
    const invalid = validateForm(form);
    const input = formToCreate(form);
    if (invalid || !input) {
      setFormError(invalid ?? 'Check the schedule.');
      return;
    }
    setSaving(true);
    try {
      const created = await createMaintenanceWindow(slug, input);
      setWindows((prev) => [created, ...(prev ?? [])]);
      setPanel(null);
    } catch (err) {
      setFormError(humanizeApiError(err, 'Could not create the maintenance window.'));
    } finally {
      setSaving(false);
    }
  }

  async function onToggleEnabled(w: MaintenanceWindowView): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateMaintenanceWindow(slug, w.id, { enabled: !w.enabled });
      setWindows((prev) => (prev ?? []).map((x) => (x.id === w.id ? updated : x)));
    } catch (err) {
      setError(humanizeApiError(err, 'Could not change the window.'));
    } finally {
      setSaving(false);
    }
  }

  async function onDelete(w: MaintenanceWindowView): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      await deleteMaintenanceWindow(slug, w.id);
      setWindows((prev) => (prev ?? []).filter((x) => x.id !== w.id));
    } catch (err) {
      setError(humanizeApiError(err, 'Could not delete the window.'));
    } finally {
      setSaving(false);
      setConfirmingId(null);
    }
  }

  async function onLoadHistory(): Promise<void> {
    setShowHistory(true);
    setHistoryError(null);
    try {
      const page = await listSuppressedTriggers(slug, { limit: 50 });
      setHistory(page.items);
    } catch (err) {
      setHistoryError(humanizeApiError(err, 'Could not load suppression history.'));
    }
  }

  const hasWindows = !loading && windows !== null && windows.length > 0;
  const editing = panel?.editing ?? null;

  return (
    <div className="card ss-card" data-testid="maintenance-windows-list">
      <SectionHeader
        title="Maintenance windows"
        info={
          <InfoTip label="About maintenance windows">
            Silences automated alerts. People declaring an incident are never silenced.
          </InfoTip>
        }
        action={
          hasWindows ? (
            <Button variant="primary" small onClick={openNew}>
              New window
            </Button>
          ) : undefined
        }
      />
      {loading && <p className="ss-form-line">Loading…</p>}
      {!loading && windows && windows.length === 0 && (
        <EmptyState
          compact
          title="No maintenance windows"
          hint="Silence automated alerts during planned work."
          action={
            <Button variant="primary" small onClick={openNew}>
              New window
            </Button>
          }
        />
      )}
      {hasWindows && (
        <ul className="ss-rows">
          {windows.map((w) => (
            <li key={w.id} className="ss-row" data-testid="maintenance-window-row">
              <div className="ss-row-main">
                <div className="ss-row-name">
                  <span>{w.name}</span>
                  {w.active && (
                    <Badge small tone="warning">
                      Active
                    </Badge>
                  )}
                  {!w.enabled && (
                    <Badge small tone="neutral">
                      Disabled
                    </Badge>
                  )}
                </div>
                <div className="ss-row-line">{recurrenceSummary(w)}</div>
                <div className="ss-row-line">{scopeSummary(w)}</div>
              </div>
              <div className="ss-row-end">
                {confirmingId === w.id ? (
                  <span className="ss-confirm" role="group" aria-label={`Delete ${w.name}`}>
                    <span className="ss-confirm-text">Delete this window?</span>
                    <Button variant="danger" small disabled={saving} onClick={() => void onDelete(w)}>
                      Delete window
                    </Button>
                    <Button variant="ghost" small disabled={saving} onClick={() => setConfirmingId(null)}>
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <>
                    <Toggle checked={w.enabled} disabled={saving} label={`${w.name}: enabled`} onChange={() => void onToggleEnabled(w)} />
                    <Menu
                      label={`Actions for ${w.name}`}
                      items={[
                        { id: 'edit', label: 'Edit', onSelect: () => openEdit(w) },
                        { id: 'delete', label: 'Delete', onSelect: () => setConfirmingId(w.id) },
                      ]}
                    />
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <Notice tone="danger">{error}</Notice>}

      <details
        className="ss-disclosure"
        data-testid="maintenance-windows-history"
        onToggle={(e) => {
          if ((e.currentTarget as HTMLDetailsElement).open && !showHistory) void onLoadHistory();
        }}
      >
        <summary>Suppression history</summary>
        <div className="ss-disclosure-body">
          {showHistory && !history && !historyError && <p className="ss-form-line">Loading…</p>}
          {historyError && <Notice tone="danger">{historyError}</Notice>}
          {history && history.length === 0 && <p className="ss-form-line">Nothing silenced yet.</p>}
          {history && history.length > 0 && (
            <ul className="ss-rows">
              {history.map((item) => (
                <li key={item.id} className="ss-row">
                  <div className="ss-row-main">
                    <div className="ss-row-name">
                      {item.source}: {item.entityId} ({item.entityKind})
                    </div>
                    <div className="ss-row-line">{item.rawSummary}</div>
                    <div className="ss-row-line">{utcStamp(item.occurredAt)} UTC</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <Drawer
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
        title={editing ? 'Edit maintenance window' : 'New maintenance window'}
        size="md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPanel(null)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form={FORM_ID} busy={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create window'}
            </Button>
          </>
        }
      >
        <MaintenanceWindowForm
          form={form}
          setForm={(update) => setFormState(update)}
          editing={editing !== null}
          error={formError}
          onSubmit={(e) => void onSubmit(e)}
        />
      </Drawer>
    </div>
  );
}
