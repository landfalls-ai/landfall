// OnCallTab — native on-call: schedules, layers, overrides, escalation policies
// and the source switch (specs/20261017-130858-native-oncall). Members see the
// schedules, the next 14 days and can cover for themselves; everything else is
// an admin's. The server enforces every route; hiding is a courtesy.
import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@landfall/warroom-ui';
import {
  archivePolicy,
  archiveSchedule,
  createOverride,
  createPolicy,
  createSchedule,
  deleteOverride,
  getEscalationApproval,
  getOnCallSource,
  getSchedule,
  grantEscalationApproval,
  listPolicies,
  listSchedules,
  revokeEscalationApproval,
  saveLayers,
  setOnCallSource,
  updatePolicy,
  updateSchedule,
  type LayerInput,
  type PolicyInput,
} from '../../api/nativeOnCall';
import { listMembers } from '../../api';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { useMyRole } from '../../hooks/useMyRole';
import { useContactStatus } from '../contact/useContactStatus';
import { ApiErrorNotice, SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { LayersEditor } from './LayersEditor';
import { cleanLayer, blankPolicy, sourceSentence } from './model';
import { PoliciesPanel } from './PoliciesPanel';
import { ScheduleList } from './ScheduleList';
import { OverridesPanel } from './ShiftsAndOverrides';
import { ScheduleTimelineSection, type OverridePrefill } from './ScheduleTimeline';
import { SourcePanel } from './SourcePanel';
import { supportedZones, viewerZone } from './zones';
import './oncall.css';

const key = (slug: string, ...rest: string[]): string[] => ['oncall-native', slug, ...rest];

export function OnCallTab({ slug }: { slug: string }): React.ReactElement {
  const qc = useQueryClient();
  const role = useMyRole(slug);
  const me = useCurrentUser();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const schedulesQ = useQuery({ queryKey: key(slug, 'schedules'), queryFn: () => listSchedules(slug) });
  const membersQ = useQuery({ queryKey: key(slug, 'members'), queryFn: () => listMembers(slug) });
  const sourceQ = useQuery({ queryKey: key(slug, 'source'), queryFn: () => getOnCallSource(slug) });
  const policiesQ = useQuery({ queryKey: key(slug, 'policies'), queryFn: () => listPolicies(slug), enabled: role.isAdmin });
  const approvalQ = useQuery({ queryKey: key(slug, 'approval'), queryFn: () => getEscalationApproval(slug), enabled: role.isAdmin });

  // Admin only: reasons (no values) that flag people without contact details.
  const contactStatus = useContactStatus(slug, role.isAdmin);
  const schedules = schedulesQ.data ?? [];
  const members = membersQ.data ?? [];
  const activeId = selectedId && schedules.some((s) => s.id === selectedId) ? selectedId : (schedules[0]?.id ?? null);
  const summary = schedules.find((s) => s.id === activeId) ?? null;

  const selfUserId = useMemo(() => {
    const name = me.displayName?.trim();
    if (!name) return undefined;
    const hits = members.filter((m) => m.displayName === name);
    return hits.length === 1 ? hits[0].userId : undefined;
  }, [me.displayName, members]);

  const detailQ = useQuery({
    queryKey: key(slug, 'schedule', activeId ?? ''),
    queryFn: () => getSchedule(slug, activeId as string),
    enabled: Boolean(activeId),
  });
  // A window picked on the timeline; a fresh object each time so the form refills.
  const [prefill, setPrefill] = useState<(OverridePrefill & { n: number }) | null>(null);

  const refresh = (): Promise<void> => qc.invalidateQueries({ queryKey: ['oncall-native', slug] });

  // ---- layers draft -------------------------------------------------------
  const [layers, setLayers] = useState<LayerInput[]>([]);
  useEffect(() => {
    if (detailQ.data) setLayers(detailQ.data.layers.map((l) => ({ ...l })));
  }, [detailQ.data]);
  const saveLayersM = useMutation({
    mutationFn: () => saveLayers(slug, activeId as string, layers.map(cleanLayer)),
    onSuccess: refresh,
  });

  // ---- schedule create / edit --------------------------------------------
  const zones = useMemo(() => supportedZones(), []);
  const [newName, setNewName] = useState('');
  const [newZone, setNewZone] = useState(viewerZone());
  const createM = useMutation({
    mutationFn: () => createSchedule(slug, { name: newName.trim(), timeZone: newZone }),
    onSuccess: async (created) => {
      setNewName('');
      setSelectedId(created.id);
      await refresh();
    },
  });
  const [editName, setEditName] = useState('');
  const [editZone, setEditZone] = useState('');
  useEffect(() => {
    if (detailQ.data) {
      setEditName(detailQ.data.name);
      setEditZone(detailQ.data.timeZone);
    }
  }, [detailQ.data]);
  const renameM = useMutation({
    mutationFn: () => updateSchedule(slug, activeId as string, { name: editName.trim(), timeZone: editZone }),
    onSuccess: refresh,
  });
  const archiveM = useMutation({ mutationFn: () => archiveSchedule(slug, activeId as string), onSuccess: async () => { setSelectedId(null); await refresh(); } });

  // ---- overrides ----------------------------------------------------------
  const addOverrideM = useMutation({
    mutationFn: (input: { userId: string; startsAt: string; endsAt: string }) => createOverride(slug, activeId as string, input),
    onSuccess: refresh,
  });
  const removeOverrideM = useMutation({ mutationFn: (id: string) => deleteOverride(slug, activeId as string, id), onSuccess: refresh });

  // ---- policies -----------------------------------------------------------
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<PolicyInput | null>(null);
  const startEdit = (id: string | 'new'): void => {
    setEditingId(id);
    setDraft(id === 'new' ? blankPolicy() : (() => {
      const p = (policiesQ.data ?? []).find((x) => x.id === id);
      return p ? { name: p.name, steps: p.steps.map((s) => ({ ...s, targets: [...s.targets] })), repeat: p.repeat } : blankPolicy();
    })());
  };
  const savePolicyM = useMutation({
    mutationFn: () => (editingId === 'new' ? createPolicy(slug, draft as PolicyInput) : updatePolicy(slug, editingId as string, draft as PolicyInput)),
    onSuccess: async () => {
      setEditingId(null);
      setDraft(null);
      await refresh();
    },
  });
  const archivePolicyM = useMutation({ mutationFn: (id: string) => archivePolicy(slug, id), onSuccess: refresh });

  // ---- source and approval -----------------------------------------------
  const sourceM = useMutation({ mutationFn: (v: Parameters<typeof setOnCallSource>[1]) => setOnCallSource(slug, v), onSuccess: refresh });
  const grantM = useMutation({ mutationFn: () => grantEscalationApproval(slug), onSuccess: refresh });
  const revokeM = useMutation({ mutationFn: () => revokeEscalationApproval(slug), onSuccess: refresh });

  if (schedulesQ.isLoading || !role.ready) return <SkeletonLines count={3} />;
  if (schedulesQ.isError) return <ApiErrorNotice error={schedulesQ.error} fallback="Could not load the on-call schedules." what="the on-call schedules" />;

  const err = (m: { error: unknown; isError: boolean }, fallback: string): string | undefined => (m.isError ? humanizeApiError(m.error, fallback) : undefined);
  const hasMemberIssues = (detailQ.data?.memberIssues.length ?? 0) > 0;

  return (
    <div className="oc-tab" data-testid="oncall-tab">
      <p className="oc-intro">
        Build schedules and escalation policies here. {sourceQ.data ? sourceSentence(sourceQ.data) : ''}
      </p>

      <section className="oc-section" aria-label="Schedules">
        <h3 className="oc-h3">Schedules</h3>
        <ScheduleList schedules={schedules} selectedId={activeId} onSelect={setSelectedId} />
        {role.isAdmin && (
          <div className="oc-row oc-add">
            <label className="oc-field oc-field--grow">
              <span className="oc-label">New schedule name</span>
              <input className="oc-input" value={newName} maxLength={100} onChange={(e) => setNewName(e.target.value)} />
            </label>
            <label className="oc-field">
              <span className="oc-label">Time zone</span>
              <select className="oc-input" value={newZone} onChange={(e) => setNewZone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
            <Button small variant="primary" disabled={createM.isPending || newName.trim().length === 0} onClick={() => createM.mutate()}>
              Create schedule
            </Button>
          </div>
        )}
        {err(createM, 'Could not create the schedule.') && <p className="oc-error" role="alert">{err(createM, 'Could not create the schedule.')}</p>}
      </section>

      {summary && detailQ.data && (
        <>
          <ScheduleTimelineSection
            slug={slug}
            scheduleId={summary.id}
            scheduleZone={detailQ.data.timeZone}
            viewerZone={viewerZone()}
            canOverride={role.isAdmin || Boolean(selfUserId)}
            {...(role.isAdmin ? { contactStatus } : {})}
            onOverride={(p) => {
              setPrefill({ ...p, n: Date.now() });
              setTimeout(() => document.querySelector('[data-testid="oc-overrides"]')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 50);
            }}
          />

          {role.isAdmin && (
            <section className="oc-section" aria-label="Schedule settings">
              <h3 className="oc-h3">{detailQ.data.name}</h3>
              <div className="oc-row">
                <label className="oc-field oc-field--grow">
                  <span className="oc-label">Name</span>
                  <input className="oc-input" value={editName} maxLength={100} onChange={(e) => setEditName(e.target.value)} />
                </label>
                <label className="oc-field">
                  <span className="oc-label">Time zone</span>
                  <select className="oc-input" value={editZone} onChange={(e) => setEditZone(e.target.value)}>
                    {(zones.includes(editZone) ? zones : [editZone, ...zones]).map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </label>
                <Button small variant="primary" disabled={renameM.isPending || editName.trim().length === 0 || (editName === detailQ.data.name && editZone === detailQ.data.timeZone)} onClick={() => renameM.mutate()}>
                  Save
                </Button>
                <Button small variant="outline" disabled={archiveM.isPending} onClick={() => archiveM.mutate()}>
                  Archive schedule
                </Button>
              </div>
              <p className="oc-warn">Changing the time zone moves every shift boundary, so who is on call can change.</p>
              {(err(renameM, 'Could not save the schedule.') ?? err(archiveM, 'Could not archive the schedule. A policy may still use it.')) && (
                <p className="oc-error" role="alert">{err(renameM, 'Could not save the schedule.') ?? err(archiveM, 'Could not archive the schedule. A policy may still use it.')}</p>
              )}
            </section>
          )}

          <OverridesPanel
            key={prefill?.n ?? 0}
            overrides={detailQ.data.overrides}
            scheduleZone={detailQ.data.timeZone}
            members={members}
            isAdmin={role.isAdmin}
            selfUserId={selfUserId}
            onAdd={(input) => addOverrideM.mutate(input)}
            onRemove={(id) => removeOverrideM.mutate(id)}
            prefill={prefill}
            busy={addOverrideM.isPending || removeOverrideM.isPending}
            notice={err(addOverrideM, 'Could not add the override.') ?? err(removeOverrideM, 'Could not remove the override.')}
          />

          {role.isAdmin && (
            <LayersEditor
              layers={layers}
              zone={detailQ.data.timeZone}
              members={members}
              onChange={setLayers}
              onSave={() => saveLayersM.mutate()}
              saving={saveLayersM.isPending}
              notice={err(saveLayersM, 'Could not save the layers.')}
              hasMemberIssues={hasMemberIssues}
              contactStatus={contactStatus}
              revealSlug={slug}
            />
          )}
        </>
      )}

      {role.isAdmin && (
        <>
          <PoliciesPanel
            policies={policiesQ.data ?? []}
            schedules={schedules}
            members={members}
            contactStatus={contactStatus}
            defaultPolicyId={sourceQ.data?.defaultPolicyId ?? null}
            editing={draft}
            editingId={editingId}
            onEdit={startEdit}
            onChangeDraft={setDraft}
            onSave={() => savePolicyM.mutate()}
            onCancel={() => {
              setEditingId(null);
              setDraft(null);
            }}
            onArchive={(id) => archivePolicyM.mutate(id)}
            saving={savePolicyM.isPending}
            notice={err(savePolicyM, 'Could not save the policy.') ?? err(archivePolicyM, 'Could not archive the policy. It may be the default.')}
          />
          {sourceQ.data && (
            <SourcePanel
              key={`${sourceQ.data.source}:${sourceQ.data.defaultPolicyId ?? ''}`}
              source={sourceQ.data}
              policies={policiesQ.data ?? []}
              approval={approvalQ.data}
              onSave={(v) => sourceM.mutate(v)}
              onGrant={() => grantM.mutate()}
              onRevoke={() => revokeM.mutate()}
              busy={sourceM.isPending || grantM.isPending || revokeM.isPending}
              notice={err(sourceM, 'Could not change the source.') ?? err(grantM, 'Could not approve.') ?? err(revokeM, 'Could not revoke.')}
            />
          )}
        </>
      )}
    </div>
  );
}
