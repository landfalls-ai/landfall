// MaintenanceWindowsConfig — the org admin CRUD UI for maintenance/suppression windows
// (specs/20260910-222116-maintenance-suppression-windows, epic #201, story #230, US1).
//
// S2 (senior design review): an earlier draft of this plan pointed at a nonexistent
// `apps/web/src/pages/settings/MaintenanceWindowsPage.tsx`. The real precedent — followed here —
// is `AdminAdmitConfig.tsx`/`RetractionDeliveryConfig.tsx`: a plain component under
// `apps/web/src/admin/`, wired into `OrgDashboardPage.tsx`'s `settings` tab as one more
// `SETTINGS_SECTIONS` entry, not a page of its own.
import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button } from '@landfall/warroom-ui';
import {
  createMaintenanceWindow,
  deleteMaintenanceWindow,
  listMaintenanceWindows,
  listSuppressedTriggers,
  updateMaintenanceWindow,
  type MaintenanceWindowCreate,
  type MaintenanceWindowView,
  type SuppressedTriggerView,
} from '../api';
import { humanizeApiError } from '../features/org/apiErrors';
import { ConfirmAction } from '../features/shared/ConfirmAction';

interface MaintenanceWindowsConfigProps {
  slug: string;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60)
    .toString()
    .padStart(2, '0');
  const m = (minutes % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

/** A human summary of a window's recurrence — "one-off, 2026-09-11 02:00–03:00 UTC" or
 * "every Mon/Wed/Fri, 02:00–03:00 UTC" — never raw field names. */
function recurrenceSummary(w: MaintenanceWindowView): string {
  if (w.recurrenceKind === 'one_off') {
    const start = w.oneOffStartAt ? new Date(w.oneOffStartAt).toISOString().replace('T', ' ').slice(0, 16) : '?';
    const end = w.oneOffEndAt ? new Date(w.oneOffEndAt).toISOString().replace('T', ' ').slice(0, 16) : '?';
    return `One-off, ${start}–${end} UTC`;
  }
  const days = (w.recurringDaysOfWeekUtc ?? []).map((d) => DAY_LABELS[d]).join('/');
  const start = w.recurringStartMinuteUtc ?? 0;
  const end = start + (w.recurringDurationMinutes ?? 0);
  return `Every ${days || '—'}, ${minutesToClock(start)}–${minutesToClock(end % 1440)} UTC`;
}

function scopeSummary(w: MaintenanceWindowView): string {
  const parts = [w.scopeSource ? `source: ${w.scopeSource}` : null, w.scopeServiceId ? `entity: ${w.scopeServiceId}` : null].filter(
    (p): p is string => p !== null,
  );
  return parts.length > 0 ? parts.join(', ') : '—';
}

type FormState = {
  name: string;
  scopeSource: string;
  scopeServiceId: string;
  recurrenceKind: 'one_off' | 'recurring';
  oneOffStartAt: string;
  oneOffEndAt: string;
  recurringDays: Set<number>;
  recurringStartTime: string; // "HH:MM"
  recurringDurationMinutes: string;
};

function emptyForm(): FormState {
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

function clockToMinutes(hhmm: string): number | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return undefined;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formToCreate(f: FormState): MaintenanceWindowCreate | null {
  if (f.name.trim().length === 0) return null;
  if (f.scopeSource.trim().length === 0 && f.scopeServiceId.trim().length === 0) return null;
  const base = {
    name: f.name.trim(),
    ...(f.scopeSource.trim() ? { scopeSource: f.scopeSource.trim() } : {}),
    ...(f.scopeServiceId.trim() ? { scopeServiceId: f.scopeServiceId.trim() } : {}),
  };
  if (f.recurrenceKind === 'one_off') {
    if (!f.oneOffStartAt || !f.oneOffEndAt) return null;
    return { ...base, recurrenceKind: 'one_off', oneOffStartAt: new Date(f.oneOffStartAt).toISOString(), oneOffEndAt: new Date(f.oneOffEndAt).toISOString() } as MaintenanceWindowCreate;
  }
  const startMinute = clockToMinutes(f.recurringStartTime);
  const duration = Number.parseInt(f.recurringDurationMinutes, 10);
  if (f.recurringDays.size === 0 || startMinute === undefined || !Number.isFinite(duration) || duration <= 0) return null;
  return {
    ...base,
    recurrenceKind: 'recurring',
    recurringDaysOfWeekUtc: [...f.recurringDays].sort(),
    recurringStartMinuteUtc: startMinute,
    recurringDurationMinutes: duration,
  } as MaintenanceWindowCreate;
}

export function MaintenanceWindowsConfig({ slug }: MaintenanceWindowsConfigProps): React.ReactElement {
  const [windows, setWindows] = useState<MaintenanceWindowView[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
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

  async function onCreate(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const input = formToCreate(form);
    if (!input) {
      setError('Fill in a name, at least one scope field, and a valid recurrence.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await createMaintenanceWindow(slug, input);
      setWindows((prev) => [created, ...(prev ?? [])]);
      setForm(emptyForm());
    } catch (err) {
      setError(humanizeApiError(err, 'Could not create the maintenance window.'));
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

  function toggleDay(day: number): void {
    setForm((f) => {
      const next = new Set(f.recurringDays);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return { ...f, recurringDays: next };
    });
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="card" data-testid="maintenance-windows-list">
        <h1>Maintenance windows</h1>
        <p className="muted">
          Silence automated alerts for a defined time and scope — a nightly staging deploy, a
          planned migration — without disabling a whole integration. A human declaring an incident
          directly, or a member&rsquo;s own local investigation, is never suppressed.
        </p>
        {loading && <p className="muted small">Loading…</p>}
        {!loading && windows && windows.length === 0 && <p className="muted small">No maintenance windows configured.</p>}
        {!loading &&
          windows &&
          windows.map((w) => (
            <div key={w.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid var(--bd, #2a2a2a)' }}>
              <div style={{ flex: 1 }}>
                <div>
                  <strong>{w.name}</strong>{' '}
                  {w.active && (
                    <Badge small tone="warning" title="This window is suppressing matching traffic right now">
                      Active
                    </Badge>
                  )}
                  {!w.enabled && (
                    <Badge small tone="neutral" title="Paused — kept for history, not currently evaluated">
                      Disabled
                    </Badge>
                  )}
                </div>
                <div className="muted small">{recurrenceSummary(w)}</div>
                <div className="muted small">Scope: {scopeSummary(w)}</div>
              </div>
              <Button variant="outline" small disabled={saving} onClick={() => void onToggleEnabled(w)}>
                {w.enabled ? 'Disable' : 'Enable'}
              </Button>
              <ConfirmAction
                label="Delete"
                confirmLabel="Delete window"
                disabled={saving}
                onConfirm={() => onDelete(w)}
              />
            </div>
          ))}
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
      </div>

      <form className="card" onSubmit={(e) => void onCreate(e)} data-testid="maintenance-window-create-form">
        <h2>New window</h2>
        <div style={{ display: 'grid', gap: 10, maxWidth: 480 }}>
          <label>
            Name
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Nightly staging deploy"
            />
          </label>
          <label>
            Trigger source (optional)
            <input
              type="text"
              value={form.scopeSource}
              onChange={(e) => setForm((f) => ({ ...f, scopeSource: e.target.value }))}
              placeholder="datadog"
            />
          </label>
          <label>
            Service / entity identifier (optional)
            <input
              type="text"
              value={form.scopeServiceId}
              onChange={(e) => setForm((f) => ({ ...f, scopeServiceId: e.target.value }))}
              placeholder="staging-api"
            />
          </label>
          <p className="muted small">At least one of the two fields above is required — a window narrows, it never silences everything.</p>

          <div role="radiogroup" aria-label="Recurrence kind" style={{ display: 'flex', gap: 16 }}>
            <label>
              <input
                type="radio"
                name="recurrenceKind"
                checked={form.recurrenceKind === 'recurring'}
                onChange={() => setForm((f) => ({ ...f, recurrenceKind: 'recurring' }))}
              />{' '}
              Recurring
            </label>
            <label>
              <input
                type="radio"
                name="recurrenceKind"
                checked={form.recurrenceKind === 'one_off'}
                onChange={() => setForm((f) => ({ ...f, recurrenceKind: 'one_off' }))}
              />{' '}
              One-off
            </label>
          </div>

          {form.recurrenceKind === 'recurring' ? (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {DAY_LABELS.map((label, day) => (
                  <label key={day} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input type="checkbox" checked={form.recurringDays.has(day)} onChange={() => toggleDay(day)} />
                    {label}
                  </label>
                ))}
              </div>
              <label>
                Start time (UTC, HH:MM)
                <input
                  type="text"
                  value={form.recurringStartTime}
                  onChange={(e) => setForm((f) => ({ ...f, recurringStartTime: e.target.value }))}
                  placeholder="02:00"
                />
              </label>
              <label>
                Duration (minutes)
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={form.recurringDurationMinutes}
                  onChange={(e) => setForm((f) => ({ ...f, recurringDurationMinutes: e.target.value }))}
                />
              </label>
            </>
          ) : (
            <>
              <label>
                Start (UTC)
                <input
                  type="datetime-local"
                  value={form.oneOffStartAt}
                  onChange={(e) => setForm((f) => ({ ...f, oneOffStartAt: e.target.value }))}
                />
              </label>
              <label>
                End (UTC)
                <input
                  type="datetime-local"
                  value={form.oneOffEndAt}
                  onChange={(e) => setForm((f) => ({ ...f, oneOffEndAt: e.target.value }))}
                />
              </label>
            </>
          )}

          <Button variant="primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Create window'}
          </Button>
        </div>
      </form>

      <div className="card" data-testid="maintenance-windows-history">
        <h2>Suppression history</h2>
        <p className="muted small">What was silenced, by which window, and when — retained like the organization&rsquo;s other audit records.</p>
        {!showHistory && (
          <Button variant="outline" small onClick={() => void onLoadHistory()}>
            Load history
          </Button>
        )}
        {showHistory && historyError && (
          <p className="error small" role="alert">
            {historyError}
          </p>
        )}
        {showHistory && history && history.length === 0 && <p className="muted small">Nothing suppressed yet.</p>}
        {showHistory &&
          history &&
          history.map((item) => (
            <div key={item.id} style={{ padding: '6px 0', borderTop: '1px solid var(--bd, #2a2a2a)' }}>
              <div>
                <strong>{item.source}</strong> — {item.entityId} ({item.entityKind})
              </div>
              <div className="muted small">{item.rawSummary}</div>
              <div className="muted small">{new Date(item.occurredAt).toISOString()}</div>
            </div>
          ))}
      </div>
    </div>
  );
}
