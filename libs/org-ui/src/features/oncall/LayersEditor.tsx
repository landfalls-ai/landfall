// LayersEditor — the layers of one schedule (specs/20261017-130858-native-oncall,
// User Stories 1 and 2). The first layer has the highest precedence; the order is
// changed with up and down buttons. Pure: layers and handlers in, markup out.
// People are shown by name; ids only travel in the data.
//
// specs/20261018-ui-overhaul (T059, FR-005): the intro paragraph is an InfoTip beside the
// heading; "Saving can change who is on call right now." is a one-line Notice at the foot
// of the form, where the person decides. The page shows the saved layers as a short list
// with an Edit layers button; the editor itself opens in a Drawer, with Cancel and Save
// layers in its footer.
import React from 'react';
import { Button, Drawer, EmptyState, InfoTip, Notice } from '@landfall/warroom-ui';
import { SectionHeader } from '../shared/SectionHeader';
import type { LayerInput, RestrictionWindow, ShiftKind } from '../../api/nativeOnCall';
import type { OrgMember } from '../../api';
import type { ContactStatusItem } from '../../api/contact';
import { ContactBadge, RevealContact } from '../contact/ContactBadge';
import {
  SAVE_WARNING,
  WEEK_DAYS,
  allLayerErrors,
  blankLayer,
  blankRestriction,
  moveItem,
  removeAt,
  replaceAt,
  toggleDay,
} from './model';

export const FORMER_MEMBER = 'Former member';
export const LAYERS_INTRO = 'Higher layer wins. Gaps fall through.';

export interface LayersFormProps {
  layers: readonly LayerInput[];
  zone: string;
  members: readonly OrgMember[];
  onChange: (layers: LayerInput[]) => void;
  /** A failure line from the last save. */
  notice?: string;
  /** Someone in the saved layers is no longer in the organization. */
  hasMemberIssues?: boolean;
  /** For the name of a new layer. */
  nowMs?: number;
  /** Admin only: who has not given contact details (reasons, no values). */
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
  /** Set for admins: shows the audited click-to-reveal next to a flagged name. */
  revealSlug?: string;
}

export interface LayersEditorProps extends LayersFormProps {
  /** The saved layers, which the page lists while the drawer edits `layers`. Defaults to `layers`. */
  saved?: readonly LayerInput[];
  onSave: () => void;
  saving?: boolean;
  /** Whether the editor drawer is open. */
  open?: boolean;
  /** Opens and closes the drawer. Without it there is no drawer, and the editor is the form alone. */
  onOpenChange?: (open: boolean) => void;
}

export function memberName(members: readonly OrgMember[], id: string): string {
  return members.find((m) => m.userId === id)?.displayName ?? FORMER_MEMBER;
}

const SHIFT_LABEL: Record<ShiftKind, string> = { daily: 'Daily', weekly: 'Weekly', hours: 'Every N hours' };

function MemberPicker({
  layer,
  members,
  onChange,
  contactStatus,
  revealSlug,
}: {
  layer: LayerInput;
  members: readonly OrgMember[];
  onChange: (ids: string[]) => void;
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
  revealSlug?: string;
}): React.ReactElement {
  const available = members.filter((m) => !layer.memberUserIds.includes(m.userId));
  return (
    <div className="oc-field oc-field--grow">
      <span className="oc-label">People, in rotation order</span>
      {layer.memberUserIds.length === 0 ? (
        <span className="oc-hint">Nobody yet.</span>
      ) : (
        <ol className="oc-people oc-people--grid">
          {layer.memberUserIds.map((id, i) => (
            <li key={id} className="oc-person">
              <span className="oc-person-name">
                {memberName(members, id)}
                {contactStatus && <ContactBadge item={contactStatus.get(id)} />}
              </span>
              <Button small variant="ghost" aria-label={`Move ${memberName(members, id)} earlier`} disabled={i === 0} onClick={() => onChange(moveItem(layer.memberUserIds, i, -1))}>
                Up
              </Button>
              <Button small variant="ghost" aria-label={`Move ${memberName(members, id)} later`} disabled={i === layer.memberUserIds.length - 1} onClick={() => onChange(moveItem(layer.memberUserIds, i, 1))}>
                Down
              </Button>
              <Button small variant="ghost" aria-label={`Remove ${memberName(members, id)}`} onClick={() => onChange(removeAt(layer.memberUserIds, i))}>
                Remove
              </Button>
              {revealSlug && contactStatus && <RevealContact slug={revealSlug} userId={id} displayName={memberName(members, id)} />}
            </li>
          ))}
        </ol>
      )}
      <select
        className="oc-input"
        aria-label="Add a person"
        value=""
        disabled={available.length === 0}
        onChange={(e) => {
          if (e.target.value) onChange([...layer.memberUserIds, e.target.value]);
        }}
      >
        <option value="">{available.length === 0 ? 'Everyone is in' : 'Add a person…'}</option>
        {available.map((m) => (
          <option key={m.userId} value={m.userId}>
            {m.displayName}
          </option>
        ))}
      </select>
    </div>
  );
}

export function RestrictionRow({
  restriction,
  index,
  onChange,
  onRemove,
}: {
  restriction: RestrictionWindow;
  index: number;
  onChange: (r: RestrictionWindow) => void;
  onRemove: () => void;
}): React.ReactElement {
  return (
    <div className="oc-restriction" data-testid="oc-restriction">
      <div className="oc-days" role="group" aria-label={`Days for restriction ${index + 1}`}>
        {WEEK_DAYS.map((d) => (
          <label key={d.id} className="oc-day">
            <input type="checkbox" checked={restriction.days.includes(d.id)} onChange={() => onChange({ ...restriction, days: toggleDay(restriction.days, d.id) })} />
            {d.label}
          </label>
        ))}
      </div>
      <label className="oc-field">
        <span className="oc-label">From</span>
        <input className="oc-input" type="time" value={restriction.from} onChange={(e) => onChange({ ...restriction, from: e.target.value })} />
      </label>
      <label className="oc-field">
        <span className="oc-label">To</span>
        <input className="oc-input" type="time" value={restriction.to} onChange={(e) => onChange({ ...restriction, to: e.target.value })} />
      </label>
      <Button small variant="ghost" onClick={onRemove}>
        Remove restriction
      </Button>
    </div>
  );
}

function LayerCard({
  layer,
  index,
  count,
  zone,
  members,
  onChange,
  onMove,
  onRemove,
  contactStatus,
  revealSlug,
}: {
  layer: LayerInput;
  index: number;
  count: number;
  zone: string;
  members: readonly OrgMember[];
  onChange: (l: LayerInput) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  contactStatus?: ReadonlyMap<string, ContactStatusItem>;
  revealSlug?: string;
}): React.ReactElement {
  return (
    <li className="oc-layer" data-testid="oc-layer">
      <div className="oc-layer-head">
        <span className="oc-rank">{index === 0 ? 'Highest precedence' : `Precedence ${index + 1}`}</span>
        <Button small variant="ghost" disabled={index === 0} onClick={() => onMove(-1)}>
          Move up
        </Button>
        <Button small variant="ghost" disabled={index === count - 1} onClick={() => onMove(1)}>
          Move down
        </Button>
        <Button small variant="ghost" onClick={onRemove}>
          Remove layer
        </Button>
      </div>
      <div className="oc-row">
        <label className="oc-field oc-field--grow">
          <span className="oc-label">Layer name</span>
          <input className="oc-input" value={layer.name} maxLength={100} onChange={(e) => onChange({ ...layer, name: e.target.value })} />
        </label>
        <label className="oc-field">
          <span className="oc-label">Shifts</span>
          <select
            className="oc-input"
            value={layer.shift.kind}
            onChange={(e) => {
              const kind = e.target.value as ShiftKind;
              onChange({ ...layer, shift: kind === 'hours' ? { kind, hours: layer.shift.hours ?? 12 } : { kind } });
            }}
          >
            {(Object.keys(SHIFT_LABEL) as ShiftKind[]).map((k) => (
              <option key={k} value={k}>
                {SHIFT_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        {layer.shift.kind === 'hours' && (
          <label className="oc-field">
            <span className="oc-label">Hours per shift</span>
            <input
              className="oc-input oc-input--narrow"
              type="number"
              min={1}
              max={336}
              value={layer.shift.hours ?? ''}
              onChange={(e) => onChange({ ...layer, shift: { kind: 'hours', hours: e.target.value === '' ? undefined : Number(e.target.value) } })}
            />
          </label>
        )}
        <label className="oc-field">
          <span className="oc-label">Handoff at</span>
          <input className="oc-input" type="time" value={layer.handoffTime} onChange={(e) => onChange({ ...layer, handoffTime: e.target.value })} />
        </label>
      </div>
      <div className="oc-row">
        <label className="oc-field">
          <span className="oc-label">Starts ({zone})</span>
          <input className="oc-input" type="datetime-local" value={layer.startsAtLocal} onChange={(e) => onChange({ ...layer, startsAtLocal: e.target.value })} />
        </label>
        <label className="oc-field">
          <span className="oc-label">Ends, optional ({zone})</span>
          <input className="oc-input" type="datetime-local" value={layer.endsAtLocal ?? ''} onChange={(e) => onChange({ ...layer, endsAtLocal: e.target.value || null })} />
        </label>
      </div>
      <MemberPicker layer={layer} members={members} onChange={(ids) => onChange({ ...layer, memberUserIds: ids })} {...(contactStatus ? { contactStatus } : {})} {...(revealSlug ? { revealSlug } : {})} />
      <div className="oc-restrictions">
        <span className="oc-label">Only cover these times</span>
        {layer.restrictions.length === 0 && <span className="oc-hint">No restrictions: this layer covers every shift in full.</span>}
        {layer.restrictions.map((r, i) => (
          <RestrictionRow
            key={i}
            restriction={r}
            index={i}
            onChange={(next) => onChange({ ...layer, restrictions: replaceAt(layer.restrictions, i, next) })}
            onRemove={() => onChange({ ...layer, restrictions: removeAt(layer.restrictions, i) })}
          />
        ))}
        <div>
          <Button small variant="outline" onClick={() => onChange({ ...layer, restrictions: [...layer.restrictions, blankRestriction()] })}>
            Add a restriction
          </Button>
        </div>
      </div>
    </li>
  );
}

/** One saved layer in a line: when it rotates, who is in it, and whether it only covers some times. */
export function layerSummary(layer: LayerInput, members: readonly OrgMember[]): string {
  const shift = layer.shift.kind === 'hours' ? `Every ${layer.shift.hours ?? '?'} hours` : SHIFT_LABEL[layer.shift.kind];
  const people = layer.memberUserIds.map((id) => memberName(members, id)).join(', ') || 'Nobody';
  return `${shift}, handoff ${layer.handoffTime}. ${people}.${layer.restrictions.length > 0 ? ' Some times only.' : ''}`;
}

/** The editor's body, in the drawer: the layers, the reasons the save is off, a save failure and the consequence of saving. */
export function LayersForm({ layers, zone, members, onChange, notice, hasMemberIssues, nowMs, contactStatus, revealSlug }: LayersFormProps): React.ReactElement {
  const errors = allLayerErrors(layers);
  return (
    <div className="oc-form" data-testid="oc-layers-form">
      {hasMemberIssues && (
        <Notice tone="warning">Someone in these layers is no longer in the organization. Remove them so their shifts are covered.</Notice>
      )}
      {layers.length === 0 && <EmptyState compact title="No layers yet" hint="Without one, nobody is on call." />}
      <ol className="oc-layers">
        {layers.map((layer, i) => (
          <LayerCard
            key={layer.id ?? `new-${i}`}
            layer={layer}
            index={i}
            count={layers.length}
            zone={zone}
            members={members}
            onChange={(next) => onChange(replaceAt(layers, i, next))}
            onMove={(dir) => onChange(moveItem(layers, i, dir))}
            onRemove={() => onChange(removeAt(layers, i))}
            {...(contactStatus ? { contactStatus } : {})}
            {...(revealSlug ? { revealSlug } : {})}
          />
        ))}
      </ol>
      <div className="oc-actions">
        <Button small variant="outline" onClick={() => onChange([...layers, blankLayer(zone, nowMs ?? Date.now(), layers.length + 1)])}>
          Add a layer
        </Button>
      </div>
      {errors.length > 0 && (
        <ul className="oc-errors" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {notice && <Notice tone="danger">{notice}</Notice>}
      <Notice tone="warning">{SAVE_WARNING}</Notice>
    </div>
  );
}

/** The drawer's footer: Cancel and the one primary. Save is off until the layers are valid. */
export function LayersDrawerFooter({ layers, saving, onSave, onCancel }: { layers: readonly LayerInput[]; saving?: boolean; onSave: () => void; onCancel: () => void }): React.ReactElement {
  return (
    <>
      <Button variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="primary" disabled={allLayerErrors(layers).length > 0} busy={saving} onClick={onSave}>
        {saving ? 'Saving…' : 'Save layers'}
      </Button>
    </>
  );
}

export function LayersEditor({ saved, onSave, saving, open = false, onOpenChange, ...form }: LayersEditorProps): React.ReactElement {
  // A host with no drawer to open (the contact badge tests place the form themselves) gets the form alone.
  if (!onOpenChange) return <LayersForm {...form} />;
  const { layers, members, hasMemberIssues } = form;
  const savedLayers = saved ?? layers;
  return (
    <section className="oc-section" aria-label="Layers" data-testid="oc-layers">
      <SectionHeader
        title="Layers"
        info={<InfoTip label="About layers">{LAYERS_INTRO}</InfoTip>}
        action={
          <Button small variant="outline" onClick={() => onOpenChange(true)}>
            Edit layers
          </Button>
        }
      />
      {hasMemberIssues && (
        <Notice tone="warning">Someone in these layers is no longer in the organization. Remove them so their shifts are covered.</Notice>
      )}
      {savedLayers.length === 0 ? (
        <EmptyState compact title="No layers yet" hint="Without one, nobody is on call." />
      ) : (
        <ol className="oc-layers">
          {savedLayers.map((layer, i) => (
            <li key={layer.id ?? `saved-${i}`} className="oc-layer-line" data-testid="oc-layer-line">
              <span className="oc-rank">{i === 0 ? 'Highest precedence' : `Precedence ${i + 1}`}</span>
              <span className="oc-layer-name">{layer.name}</span>
              <span className="oc-hint">{layerSummary(layer, members)}</span>
            </li>
          ))}
        </ol>
      )}
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        title="Edit layers"
        size="lg"
        footer={<LayersDrawerFooter layers={layers} saving={saving} onSave={onSave} onCancel={() => onOpenChange(false)} />}
      >
        <LayersForm {...form} />
      </Drawer>
    </section>
  );
}
