// ScheduleEditor — the form that creates or renames a schedule, in a Drawer
// (specs/20261018-ui-overhaul, T059, FR-005). It replaces the always-open "New
// schedule name" row under the list and the always-open settings row under the
// calendar: one form, opened by "New schedule" or by Edit schedule in the menu.
// Pure: a draft and handlers in, markup out. What stays visible: the time zone's
// consequence ("Changing the time zone moves every shift boundary."), but only
// when editing, where it is true, and the save error.
import React from 'react';
import { Button, Field, Notice } from '@landfall/warroom-ui';
import { TIME_ZONE_NOTE } from './model';

export interface ScheduleDraft {
  name: string;
  timeZone: string;
}

/** What stops a schedule from being saved, in words. Empty when it can be. */
export function scheduleErrors(d: ScheduleDraft): string[] {
  return d.name.trim().length === 0 ? ['Give the schedule a name.'] : [];
}

export interface ScheduleFormProps {
  mode: 'new' | 'edit';
  draft: ScheduleDraft;
  zones: readonly string[];
  onChange: (next: ScheduleDraft) => void;
  /** A failure line from the last save. */
  notice?: string;
}

export function ScheduleForm({ mode, draft, zones, onChange, notice }: ScheduleFormProps): React.ReactElement {
  const zoneOptions = zones.includes(draft.timeZone) || draft.timeZone === '' ? zones : [draft.timeZone, ...zones];
  return (
    <div className="oc-form" data-testid="oc-schedule-form">
      <Field label="Name">
        <input className="ds-input" value={draft.name} maxLength={100} placeholder="e.g. Platform primary" onChange={(e) => onChange({ ...draft, name: e.target.value })} />
      </Field>
      <Field label="Time zone">
        <select className="ds-select" value={draft.timeZone} onChange={(e) => onChange({ ...draft, timeZone: e.target.value })}>
          {zoneOptions.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </Field>
      {mode === 'edit' && <Notice tone="warning">{TIME_ZONE_NOTE}</Notice>}
      {notice && <Notice tone="danger">{notice}</Notice>}
    </div>
  );
}

/** The drawer's footer: Cancel and the one primary. It is off until the schedule has a name and, when editing, something changed. */
export function ScheduleDrawerFooter({
  mode,
  draft,
  changed,
  saving,
  onSave,
  onCancel,
}: {
  mode: 'new' | 'edit';
  draft: ScheduleDraft;
  /** Editing only: whether the name or the zone differs from what is saved. */
  changed: boolean;
  saving?: boolean;
  onSave: () => void;
  onCancel: () => void;
}): React.ReactElement {
  const blocked = scheduleErrors(draft).length > 0 || (mode === 'edit' && !changed);
  return (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="primary" disabled={blocked} busy={saving} onClick={onSave}>
        {saving ? 'Saving…' : mode === 'new' ? 'Create schedule' : 'Save'}
      </Button>
    </>
  );
}
