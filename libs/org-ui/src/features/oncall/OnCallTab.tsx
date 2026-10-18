// OnCallTab — native on-call: schedules, layers, overrides, escalation policies
// and the source switch (specs/20261017-130858-native-oncall). Members see the
// schedules, the next 14 days and can cover for themselves; everything else is
// an admin's. The server enforces every route; hiding is a courtesy.
//
// specs/20261018-ui-overhaul (T059, FR-005, FR-010, FR-011): one page of three tabs
// (Schedules, Escalation, Routing), the active one kept in the URL (`oncall`), with
// "Source: PagerDuty" as a chip at the right of the tab bar in place of a lead line
// that contradicted itself. Schedules is the list beside a full-width calendar;
// every create form (schedule, policy, rule) and the rule tester open in a Drawer
// from the tab's one primary button. Each approval is a status row atop its tab.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Drawer, Menu, Tabs, tabId, tabPanelId } from '@landfall/warroom-ui';
import {
  archivePolicy,
  createRoutingRule,
  deleteRoutingRule,
  getAutoPageApproval,
  grantAutoPageApproval,
  listRoutingRules,
  reorderRoutingRules,
  revokeAutoPageApproval,
  testRouting,
  updateRoutingRule,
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
  type RoutingRuleInput,
  type RoutingTestAlert,
  type RoutingTestResult,
} from '../../api/nativeOnCall';
import { listMembers } from '../../api';
import { orgHost } from '../../host';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { useMyRole } from '../../hooks/useMyRole';
import { useContactStatus } from '../contact/useContactStatus';
import { ApiErrorNotice, SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { useFocusAfterRemoval } from '../settings/useFocusAfterRemoval';
import { SectionHeader } from '../shared/SectionHeader';
import { LayersEditor } from './LayersEditor';
import { cleanLayer, blankPolicy, moveItem, parseOnCallTab, visibleOnCallTabs, type OnCallTabId } from './model';
import { blankRule, cleanRule, ruleToInput } from './routingModel';
import { RoutingRulesPanel, type RuleEditingId } from './RoutingRulesPanel';
import { PoliciesPanel } from './PoliciesPanel';
import { ScheduleList } from './ScheduleList';
import { ScheduleDrawerFooter, ScheduleForm, type ScheduleDraft } from './ScheduleEditor';
import { OverridesPanel } from './ShiftsAndOverrides';
import { ScheduleTimelineSection, type OverridePrefill } from './ScheduleTimeline';
import { AutoPageApprovalRow, EscalationApprovalRow, SourceChip, SourceForm } from './SourcePanel';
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

  const rulesQ = useQuery({ queryKey: key(slug, 'routing-rules'), queryFn: () => listRoutingRules(slug) });
  const autoApprovalQ = useQuery({ queryKey: key(slug, 'autopage-approval'), queryFn: () => getAutoPageApproval(slug), enabled: role.isAdmin });

  // Admin only: reasons (no values) that flag people without contact details.
  const contactStatus = useContactStatus(slug, role.isAdmin);
  const schedules = schedulesQ.data ?? [];
  const members = membersQ.data ?? [];
  const activeId = selectedId && schedules.some((s) => s.id === selectedId) ? selectedId : (schedules[0]?.id ?? null);
  const summary = schedules.find((s) => s.id === activeId) ?? null;

  // The active tab lives in the URL (`oncall`), so a reload and a shared link land on it.
  const tabs = visibleOnCallTabs(role.isAdmin, (rulesQ.data?.length ?? 0) > 0);
  const [tabState, setTabState] = useState<string | undefined>(() => orgHost().readQuery('oncall'));
  const tab: OnCallTabId = parseOnCallTab(tabState, tabs);
  const chooseTab = (id: string): void => {
    setTabState(id);
    orgHost().writeQuery({ oncall: id === 'schedules' ? undefined : id });
  };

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
    // Choosing another schedule keeps the last one on screen until the next arrives, so the list
    // does not jump between its column and its solo layout on every switch.
    placeholderData: keepPreviousData,
  });
  // True while the detail shown is the previous schedule's. It is read-only then: an action would
  // go to the schedule just chosen with the other one's data.
  const switching = detailQ.isPlaceholderData;
  // A window picked on the timeline; a fresh `n` each time opens the Add override drawer with it.
  const [prefill, setPrefill] = useState<(OverridePrefill & { n: number }) | null>(null);

  const refresh = (): Promise<void> => qc.invalidateQueries({ queryKey: ['oncall-native', slug] });

  // ---- layers draft -------------------------------------------------------
  const [layers, setLayers] = useState<LayerInput[]>([]);
  useEffect(() => {
    if (detailQ.data) setLayers(detailQ.data.layers.map((l) => ({ ...l })));
  }, [detailQ.data]);
  const [layersOpen, setLayersOpen] = useState(false);
  const saveLayersM = useMutation({
    mutationFn: () => saveLayers(slug, activeId as string, layers.map(cleanLayer)),
    onSuccess: async () => {
      setLayersOpen(false);
      await refresh();
    },
  });
  // Opening starts from the saved layers and so does cancelling: an edit that was not saved never comes back.
  const setLayersDrawer = (open: boolean): void => {
    if (detailQ.data) setLayers(detailQ.data.layers.map((l) => ({ ...l })));
    if (open) saveLayersM.reset();
    setLayersOpen(open);
  };

  // ---- schedule create / edit, one Drawer ----------------------------------
  const zones = useMemo(() => supportedZones(), []);
  const [scheduleDrawer, setScheduleDrawer] = useState<'new' | 'edit' | null>(null);
  const [newDraft, setNewDraft] = useState<ScheduleDraft>({ name: '', timeZone: viewerZone() });
  const [editDraft, setEditDraft] = useState<ScheduleDraft>({ name: '', timeZone: '' });
  // The schedule being asked about, captured when the question opens: the pane behind it moves to
  // another schedule as soon as this one is archived, and the question must not change under the person.
  const [archiveAsk, setArchiveAsk] = useState<{ id: string; name: string } | null>(null);
  const createM = useMutation({
    mutationFn: () => createSchedule(slug, { name: newDraft.name.trim(), timeZone: newDraft.timeZone }),
    onSuccess: async (created) => {
      setNewDraft({ name: '', timeZone: viewerZone() });
      setSelectedId(created.id);
      setScheduleDrawer(null);
      await refresh();
    },
  });
  const renameM = useMutation({
    mutationFn: () => updateSchedule(slug, activeId as string, { name: editDraft.name.trim(), timeZone: editDraft.timeZone }),
    onSuccess: async () => {
      setScheduleDrawer(null);
      await refresh();
    },
  });
  // The edit draft is filled from the saved schedule each time the drawer opens, and again when it
  // is cancelled or dismissed, so a name typed and abandoned is never offered back (nor saved by an Enter).
  const resetEditDraft = (): void => {
    if (detailQ.data) setEditDraft({ name: detailQ.data.name, timeZone: detailQ.data.timeZone });
  };
  const openSchedule = (mode: 'new' | 'edit'): void => {
    resetEditDraft();
    createM.reset();
    renameM.reset();
    setScheduleDrawer(mode);
  };
  const closeSchedule = (): void => {
    resetEditDraft();
    setNewDraft({ name: '', timeZone: viewerZone() });
    setScheduleDrawer(null);
  };
  const archiveM = useMutation({
    mutationFn: (id: string) => archiveSchedule(slug, id),
    onSuccess: async () => {
      setSelectedId(null);
      await refresh();
    },
  });
  const askToArchive = (ask: { id: string; name: string } | null): void => {
    archiveM.reset();
    setArchiveAsk(ask);
  };
  // After an archive the schedule's list button is gone: focus goes to the schedule that took its place.
  const listRef = useRef<HTMLDivElement>(null);
  const refocusAfterArchive = useFocusAfterRemoval(
    listRef,
    schedules.map((s) => s.id),
    '[data-testid="oc-schedule"]',
    archiveAsk !== null,
  );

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
  const [sourceOpen, setSourceOpen] = useState(false);
  const sourceM = useMutation({
    mutationFn: (v: Parameters<typeof setOnCallSource>[1]) => setOnCallSource(slug, v),
    onSuccess: async () => {
      setSourceOpen(false);
      await refresh();
    },
  });
  const grantM = useMutation({ mutationFn: () => grantEscalationApproval(slug), onSuccess: refresh });
  const revokeM = useMutation({ mutationFn: () => revokeEscalationApproval(slug), onSuccess: refresh });

  // ---- routing rules and automatic paging ---------------------------------
  const [ruleEditingId, setRuleEditingId] = useState<RuleEditingId | null>(null);
  const [ruleDraft, setRuleDraft] = useState<RoutingRuleInput | null>(null);
  const [testResult, setTestResult] = useState<RoutingTestResult | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const startRuleEdit = (id: RuleEditingId): void => {
    setRuleEditingId(id);
    if (id === 'new') setRuleDraft(blankRule());
    else if (id === 'new-catchall') setRuleDraft(blankRule(true));
    else {
      const r = (rulesQ.data ?? []).find((x) => x.id === id);
      setRuleDraft(r ? ruleToInput(r) : blankRule());
    }
  };
  const saveRuleM = useMutation({
    mutationFn: () => {
      const input = cleanRule(ruleDraft as RoutingRuleInput);
      return ruleEditingId === 'new' || ruleEditingId === 'new-catchall'
        ? createRoutingRule(slug, input)
        : updateRoutingRule(slug, ruleEditingId as string, input);
    },
    onSuccess: async () => {
      setRuleEditingId(null);
      setRuleDraft(null);
      setTestResult(null);
      await refresh();
    },
  });
  const deleteRuleM = useMutation({ mutationFn: (id: string) => deleteRoutingRule(slug, id), onSuccess: refresh });
  const toggleRuleM = useMutation({ mutationFn: (v: { id: string; enabled: boolean }) => updateRoutingRule(slug, v.id, { enabled: v.enabled }), onSuccess: refresh });
  const moveRuleM = useMutation({
    mutationFn: (v: { id: string; dir: -1 | 1 }) => {
      const ids = (rulesQ.data ?? []).filter((r) => !r.isCatchAll).sort((a, b) => a.position - b.position).map((r) => r.id);
      return reorderRoutingRules(slug, moveItem(ids, ids.indexOf(v.id), v.dir));
    },
    onSuccess: refresh,
  });
  const testRulesM = useMutation({ mutationFn: (alert: RoutingTestAlert) => testRouting(slug, alert), onSuccess: (r) => setTestResult(r) });
  const grantAutoM = useMutation({ mutationFn: () => grantAutoPageApproval(slug), onSuccess: refresh });
  const revokeAutoM = useMutation({ mutationFn: () => revokeAutoPageApproval(slug), onSuccess: refresh });

  if (schedulesQ.isLoading || !role.ready) return <SkeletonLines count={3} />;
  if (schedulesQ.isError) return <ApiErrorNotice error={schedulesQ.error} fallback="Could not load the on-call schedules." what="the on-call schedules" />;

  const err = (m: { error: unknown; isError: boolean }, fallback: string): string | undefined => (m.isError ? humanizeApiError(m.error, fallback) : undefined);
  const hasMemberIssues = (detailQ.data?.memberIssues.length ?? 0) > 0;
  const scheduleMode = scheduleDrawer;
  const scheduleDraft = scheduleMode === 'edit' ? editDraft : newDraft;
  const scheduleChanged = detailQ.data ? editDraft.name.trim() !== detailQ.data.name || editDraft.timeZone !== detailQ.data.timeZone : false;
  const newScheduleButton = role.isAdmin ? (
    <Button small variant="primary" onClick={() => openSchedule('new')}>
      New schedule
    </Button>
  ) : undefined;

  const schedulesPanel = (
    <div className={`oc-split${summary && detailQ.data ? '' : ' oc-split--solo'}`}>
      <div className="oc-split-list" ref={listRef}>
        {schedules.length > 0 && <SectionHeader title="Schedules" action={newScheduleButton} />}
        <ScheduleList schedules={schedules} selectedId={activeId} onSelect={setSelectedId} {...(role.isAdmin ? { onCreate: () => openSchedule('new') } : {})} />
      </div>

      {summary && detailQ.data && (
        <div
          className={`oc-split-detail${switching ? ' oc-split-detail--stale' : ''}`}
          aria-busy={switching || undefined}
          // `inert` keeps the previous schedule from being focused or acted on while the next one loads.
          {...(switching ? { inert: '' } : {})}
        >
          <SectionHeader
            title={detailQ.data.name}
            action={
              role.isAdmin ? (
                <Menu
                  label={`Actions for ${detailQ.data.name}`}
                  items={[
                    { id: 'edit', label: 'Edit schedule', onSelect: () => openSchedule('edit') },
                    { id: 'archive', label: 'Archive schedule', separatorBefore: true, onSelect: () => askToArchive({ id: detailQ.data.id, name: detailQ.data.name }) },
                  ]}
                />
              ) : undefined
            }
          />
          <ScheduleTimelineSection
            slug={slug}
            scheduleId={detailQ.data.id}
            scheduleZone={detailQ.data.timeZone}
            viewerZone={viewerZone()}
            canOverride={role.isAdmin || Boolean(selfUserId)}
            {...(role.isAdmin ? { contactStatus } : {})}
            onOverride={(p) => {
              addOverrideM.reset();
              setPrefill({ ...p, n: Date.now() });
            }}
          />

          <div className="oc-detail-grid">
            <OverridesPanel
              overrides={detailQ.data.overrides}
              scheduleZone={detailQ.data.timeZone}
              members={members}
              isAdmin={role.isAdmin}
              selfUserId={selfUserId}
              onAdd={(input) => addOverrideM.mutateAsync(input)}
              onRemove={(id) => removeOverrideM.mutate(id)}
              prefill={prefill}
              busy={addOverrideM.isPending || removeOverrideM.isPending}
              notice={err(removeOverrideM, 'Could not remove the override.')}
              addNotice={err(addOverrideM, 'Could not add the override.')}
            />

            {role.isAdmin && (
              <LayersEditor
                saved={detailQ.data.layers}
                layers={layers}
                zone={detailQ.data.timeZone}
                members={members}
                onChange={setLayers}
                onSave={() => saveLayersM.mutate()}
                saving={saveLayersM.isPending}
                open={layersOpen}
                onOpenChange={setLayersDrawer}
                notice={err(saveLayersM, 'Could not save the layers.')}
                hasMemberIssues={hasMemberIssues}
                contactStatus={contactStatus}
                revealSlug={slug}
              />
            )}
          </div>
        </div>
      )}

      {role.isAdmin && (
        <Drawer
          open={scheduleMode !== null}
          onOpenChange={(open) => {
            if (!open) closeSchedule();
          }}
          title={scheduleMode === 'edit' ? 'Edit schedule' : 'New schedule'}
          size="sm"
          footer={
            scheduleMode ? (
              <ScheduleDrawerFooter
                mode={scheduleMode}
                draft={scheduleDraft}
                changed={scheduleChanged}
                saving={createM.isPending || renameM.isPending}
                onSave={() => (scheduleMode === 'new' ? createM.mutate() : renameM.mutate())}
                onCancel={closeSchedule}
              />
            ) : undefined
          }
        >
          {scheduleMode && (
            <ScheduleForm
              mode={scheduleMode}
              draft={scheduleDraft}
              zones={zones}
              onChange={scheduleMode === 'new' ? setNewDraft : setEditDraft}
              notice={scheduleMode === 'new' ? err(createM, 'Could not create the schedule.') : err(renameM, 'Could not save the schedule.')}
            />
          )}
        </Drawer>
      )}
      {archiveAsk && (
        <ConfirmDialog
          title="Archive schedule"
          message={`Archive ${archiveAsk.name}? Nobody will be on call from it.`}
          confirmLabel="Archive schedule"
          busy={archiveM.isPending}
          error={err(archiveM, 'Could not archive the schedule. A policy may still use it.') ?? null}
          onConfirm={() =>
            void archiveM.mutateAsync(archiveAsk.id).then(
              () => {
                refocusAfterArchive(archiveAsk.id);
                setArchiveAsk(null);
              },
              () => undefined, // the reason is `archiveM.error`, shown in the dialog
            )
          }
          onCancel={() => askToArchive(null)}
        />
      )}
    </div>
  );

  const escalationPanel = (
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
      onArchive={(id) => archivePolicyM.mutateAsync(id)}
      saving={savePolicyM.isPending}
      notice={err(savePolicyM, 'Could not save the policy.')}
      status={
        <EscalationApprovalRow
          approval={approvalQ.data}
          onGrant={() => grantM.mutate()}
          onRevoke={() => revokeM.mutate()}
          busy={grantM.isPending || revokeM.isPending}
          notice={err(grantM, 'Could not approve.') ?? err(revokeM, 'Could not revoke.')}
        />
      }
    />
  );

  const routingPanel = (
    <RoutingRulesPanel
      rules={rulesQ.data ?? []}
      policies={role.isAdmin ? (policiesQ.data ?? []) : []}
      isAdmin={role.isAdmin}
      pagerDutySource={role.isAdmin ? (sourceQ.data?.derivedProvider?.toLowerCase().includes('pagerduty') ?? false) : false}
      zones={zones}
      defaultZone={viewerZone()}
      editing={ruleDraft}
      editingId={ruleEditingId}
      onEdit={startRuleEdit}
      onChangeDraft={setRuleDraft}
      onSave={() => saveRuleM.mutate()}
      onCancel={() => {
        setRuleEditingId(null);
        setRuleDraft(null);
      }}
      onDelete={(id) => deleteRuleM.mutateAsync(id)}
      onToggle={(id, enabled) => toggleRuleM.mutate({ id, enabled })}
      onMove={(id, dir) => moveRuleM.mutate({ id, dir })}
      saving={saveRuleM.isPending}
      notice={err(saveRuleM, 'Could not save the rule.') ?? err(toggleRuleM, 'Could not change the rule.') ?? err(moveRuleM, 'Could not reorder the rules.')}
      testResult={testResult}
      onTest={(alert) => testRulesM.mutate(alert)}
      testing={testRulesM.isPending}
      testNotice={err(testRulesM, 'Could not test the rules.')}
      testOpen={testOpen}
      onTestOpenChange={setTestOpen}
      {...(role.isAdmin
        ? {
            status: (
              <AutoPageApprovalRow
                approval={autoApprovalQ.data}
                onGrant={() => grantAutoM.mutateAsync()}
                onRevoke={() => revokeAutoM.mutate()}
                busy={grantAutoM.isPending || revokeAutoM.isPending}
                notice={err(revokeAutoM, 'Could not revoke auto-paging.')}
              />
            ),
          }
        : {})}
    />
  );

  return (
    <div className="oc-tab" data-testid="oncall-tab">
      <div className="oc-tabbar">
        {tabs.length > 1 ? <Tabs items={tabs} value={tab} onChange={chooseTab} aria-label="On-call" idPrefix="oc" className="oc-tabs" /> : <span className="oc-tabbar-fill" />}
        <SourceChip source={sourceQ.data} isAdmin={role.isAdmin} open={sourceOpen} onOpenChange={setSourceOpen}>
          {sourceQ.data && (
            <SourceForm
              key={`${sourceQ.data.source}:${sourceQ.data.defaultPolicyId ?? ''}`}
              source={sourceQ.data}
              policies={policiesQ.data ?? []}
              onSave={(v) => sourceM.mutate(v)}
              busy={sourceM.isPending}
              notice={err(sourceM, 'Could not change the source.')}
            />
          )}
        </SourceChip>
      </div>
      <div className="oc-panel" role="tabpanel" id={tabPanelId('oc', tab)} aria-labelledby={tabs.length > 1 ? tabId('oc', tab) : undefined}>
        {tab === 'schedules' && schedulesPanel}
        {tab === 'escalation' && role.isAdmin && <div className="oc-narrow">{escalationPanel}</div>}
        {tab === 'routing' && <div className="oc-narrow">{routingPanel}</div>}
      </div>
    </div>
  );
}
