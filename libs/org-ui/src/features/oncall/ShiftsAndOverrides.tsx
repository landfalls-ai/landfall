// ShiftsList and OverridesPanel — the next 14 days of one schedule and the
// one-off swaps on top of it (specs/20261017-130858-native-oncall, User Stories 1
// and 2). Shifts are shown on the schedule's wall clock with the viewer's own
// clock beside it when the two zones differ; a gap is shown, not hidden.
//
// specs/20261018-ui-overhaul (T059): the overrides intro is an InfoTip beside the
// heading, and errors and the gap count are Notices. Add override is a create
// form, so it opens in a Drawer from the section's button (FR-005); a window picked
// on the timeline opens the same drawer with the times filled in.
import React, { useState } from 'react';
import { Button, Drawer, Field, InfoTip, Notice } from '@landfall/warroom-ui';
import { SectionHeader } from '../shared/SectionHeader';
import type { OverrideView, ShiftSegment } from '../../api/nativeOnCall';
import type { OrgMember } from '../../api';
import { buildOverrideWindow } from './model';
import { formatInZone } from './zones';

export const NOBODY_ON_CALL = 'Nobody on call';
export const OVERRIDES_INFO = 'One person on call for a set time.';

export function ShiftsList({
  segments,
  scheduleZone,
  viewerZone,
  title = 'Next 14 days',
  quiet = false,
}: {
  segments: readonly ShiftSegment[];
  scheduleZone: string;
  viewerZone: string;
  title?: string;
  /** The caller already says the zone and counts the gaps (the schedule section does), so this list does not repeat them. */
  quiet?: boolean;
}): React.ReactElement {
  const both = viewerZone !== scheduleZone;
  const gaps = segments.filter((s) => s.source === 'gap').length;
  return (
    <section className="oc-section" aria-label={title} data-testid="oc-shifts">
      <h3 className="oc-h3">{title}</h3>
      {!quiet && (
        <p className="oc-intro">
          Times are in {scheduleZone}
          {both ? `, with your time (${viewerZone}) beside them` : ''}.
        </p>
      )}
      {!quiet && gaps > 0 && <Notice tone="warning">{gaps === 1 ? '1 gap' : `${gaps} gaps`} where nobody is on call.</Notice>}
      {segments.length === 0 ? (
        <p className="oc-hint">Nothing scheduled in this window.</p>
      ) : (
        <ul className="oc-shifts">
          {segments.map((s, i) => (
            <li key={`${s.start}-${i}`} className={`oc-shift${s.source === 'gap' ? ' oc-shift--gap' : ''}`} data-testid="oc-shift">
              <span className="oc-shift-who">
                {s.source === 'gap' ? NOBODY_ON_CALL : (s.displayName ?? 'Former member')}
                {s.source === 'override' && <span className="oc-tag">override</span>}
              </span>
              <span className="oc-shift-when">
                {formatInZone(s.start, scheduleZone)} to {formatInZone(s.end, scheduleZone)}
              </span>
              {both && (
                <span className="oc-shift-mine">
                  your time: {formatInZone(s.start, viewerZone)} to {formatInZone(s.end, viewerZone)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface OverrideDraft {
  who: string;
  start: string;
  end: string;
}

export type OverrideCheck =
  | { ok: true; input: { userId: string; startsAt: string; endsAt: string } }
  | { ok: false; error: string };

/** What the Add override form sends, or what is wrong with it, in words. */
export function checkOverride(person: string, start: string, end: string, zone: string): OverrideCheck {
  if (!person) return { ok: false, error: 'Choose who covers.' };
  const w = buildOverrideWindow(start, end, zone);
  if (!w.ok) return { ok: false, error: w.error };
  return { ok: true, input: { userId: person, startsAt: w.startsAt, endsAt: w.endsAt } };
}

/** The drawer's form: who covers (an admin picks anyone, a member covers for themselves), and the window in the schedule zone. */
export function OverrideForm({
  draft,
  onChange,
  scheduleZone,
  candidates,
  isAdmin,
  error,
}: {
  draft: OverrideDraft;
  onChange: (next: OverrideDraft) => void;
  scheduleZone: string;
  candidates: readonly OrgMember[];
  isAdmin: boolean;
  /** Why the last attempt was refused, or a failure line from the save. */
  error?: string;
}): React.ReactElement {
  return (
    <div className="oc-form" data-testid="oc-override-form">
      {isAdmin ? (
        <Field label="Who covers">
          <select className="ds-select" value={draft.who} onChange={(e) => onChange({ ...draft, who: e.target.value })}>
            <option value="">Choose a person…</option>
            {candidates.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.displayName}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <div className="ds-field">
          <div className="ds-field-labelrow">
            <span className="ds-field-label">Who covers</span>
          </div>
          <div className="ds-field-control">You</div>
        </div>
      )}
      <Field label={`From (${scheduleZone})`}>
        <input className="ds-input" type="datetime-local" value={draft.start} onChange={(e) => onChange({ ...draft, start: e.target.value })} />
      </Field>
      <Field label={`Until (${scheduleZone})`}>
        <input className="ds-input" type="datetime-local" value={draft.end} onChange={(e) => onChange({ ...draft, end: e.target.value })} />
      </Field>
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}

/** The drawer's footer: Cancel and the one primary. */
export function OverrideDrawerFooter({ saving, onSave, onCancel }: { saving?: boolean; onSave: () => void; onCancel: () => void }): React.ReactElement {
  return (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="primary" busy={saving} onClick={onSave}>
        {saving ? 'Adding…' : 'Add override'}
      </Button>
    </>
  );
}

interface OverrideDrawerProps {
  start: string;
  end: string;
  scheduleZone: string;
  members: readonly OrgMember[];
  isAdmin: boolean;
  selfUserId?: string;
  /** Resolves when the override is saved and rejects when it is not; the caller reports the failure as `notice`. */
  onAdd: (input: { userId: string; startsAt: string; endsAt: string }) => void | Promise<unknown>;
  onClose: () => void;
  busy?: boolean;
  notice?: string;
}

/** Mounted fresh for each opening (the caller keys it), so a cancelled form never comes back. */
function OverrideDrawer({ start, end, scheduleZone, members, isAdmin, selfUserId, onAdd, onClose, busy, notice }: OverrideDrawerProps): React.ReactElement {
  const [draft, setDraft] = useState<OverrideDraft>({ who: selfUserId ?? '', start, end });
  const [error, setError] = useState<string | undefined>();
  // The caller's `notice` can be left over from an earlier, cancelled attempt; it counts only once this form has been sent.
  const [sent, setSent] = useState(false);
  const candidates = isAdmin ? members : members.filter((m) => m.userId === selfUserId);
  const person = draft.who || (!isAdmin ? (selfUserId ?? '') : '');
  const submit = async (): Promise<void> => {
    const check = checkOverride(person, draft.start, draft.end, scheduleZone);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(undefined);
    setSent(true);
    try {
      await onAdd(check.input);
      onClose();
    } catch {
      // The drawer stays open and the caller's `notice` says what failed.
    }
  };
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Add override"
      size="sm"
      footer={<OverrideDrawerFooter saving={busy} onSave={() => void submit()} onCancel={onClose} />}
    >
      <OverrideForm draft={draft} onChange={setDraft} scheduleZone={scheduleZone} candidates={candidates} isAdmin={isAdmin} error={error ?? (sent ? notice : undefined)} />
    </Drawer>
  );
}

export interface OverridesPanelProps {
  overrides: readonly OverrideView[];
  scheduleZone: string;
  members: readonly OrgMember[];
  isAdmin: boolean;
  /** The member the viewer is, when known; a non-admin can only cover for themselves. */
  selfUserId?: string;
  /** Saves one override. Return the promise so the drawer closes on success and stays open on failure. */
  onAdd: (input: { userId: string; startsAt: string; endsAt: string }) => void | Promise<unknown>;
  onRemove: (overrideId: string) => void;
  busy?: boolean;
  /** A failure line from removing an override. */
  notice?: string;
  /** A failure line from adding one, shown in the drawer. */
  addNotice?: string;
  /**
   * A window chosen on the timeline. A pick with a new `n` opens the drawer with the times filled
   * in; one already present when the panel mounts is ignored, so a tab change does not reopen it.
   */
  prefill?: { start: string; end: string; n: number } | null;
}

export function OverridesPanel(props: OverridesPanelProps): React.ReactElement {
  const { overrides, scheduleZone, members, isAdmin, selfUserId, onAdd, onRemove, busy, notice, addNotice, prefill } = props;
  const [adding, setAdding] = useState<{ n: number; start: string; end: string } | null>(null);
  const [seenPick, setSeenPick] = useState(prefill?.n);
  if (prefill && prefill.n !== seenPick) {
    setSeenPick(prefill.n);
    setAdding({ n: prefill.n, start: prefill.start, end: prefill.end });
  }
  const canAdd = isAdmin || Boolean(selfUserId);
  return (
    <section className="oc-section" aria-label="Overrides" data-testid="oc-overrides">
      <SectionHeader
        title="Overrides"
        info={<InfoTip label="About overrides">{OVERRIDES_INFO}</InfoTip>}
        action={
          canAdd ? (
            <Button small variant="outline" onClick={() => setAdding({ n: Date.now(), start: '', end: '' })}>
              Add override
            </Button>
          ) : undefined
        }
      />
      {overrides.length === 0 ? (
        <p className="oc-hint">No upcoming overrides.</p>
      ) : (
        <ul className="oc-overrides">
          {overrides.map((o) => (
            <li key={o.id} className="oc-override" data-testid="oc-override">
              <span className="oc-shift-who">{o.displayName}</span>
              <span className="oc-shift-when">
                {formatInZone(o.startsAt, scheduleZone)} to {formatInZone(o.endsAt, scheduleZone)}
              </span>
              {(isAdmin || o.mine) && (
                <Button small variant="ghost" disabled={busy} onClick={() => onRemove(o.id)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!canAdd && <p className="oc-hint">An admin can add an override for you.</p>}
      {notice && <Notice tone="danger">{notice}</Notice>}
      {adding && canAdd && (
        <OverrideDrawer
          key={adding.n}
          start={adding.start}
          end={adding.end}
          scheduleZone={scheduleZone}
          members={members}
          isAdmin={isAdmin}
          selfUserId={selfUserId}
          onAdd={onAdd}
          onClose={() => setAdding(null)}
          busy={busy}
          notice={addNotice}
        />
      )}
    </section>
  );
}
