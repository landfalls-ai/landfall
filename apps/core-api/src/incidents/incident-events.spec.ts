// incident-events.spec.ts — offline unit coverage of SC-003 ("the demo incident
// is distinguishable from a real one by an automated check over the event
// stream alone") and the synthetic tag's projection (FR-002, feature 036
// data-model.md Decision 6). Pure — no Nest, no DB.
import {
  applyEvent,
  emptyState,
  foldTileFields,
  projectState,
  TILE_MARKER_EVENT_TYPES,
  isGuidedDemoMarker,
  isPracticeMarker,
  isSyntheticTimeline,
  practiceRunIdOf,
} from './incident-events';

describe('incident projection — synthetic tag (SC-003 / FR-002)', () => {
  it('a real incident (no demo.marked event) projects synthetic=false', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'Real outage', severity: 'sev1', number: 1 } },
      { type: 'status.changed', payload: { status: 'investigating' } },
    ]);
    expect(state.synthetic).toBe(false);
  });

  it('the guided demo incident (demo.marked{synthetic:true}) projects synthetic=true', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'CloudFront 5xx spike', severity: 'sev2', number: 2 } },
      { type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } },
    ]);
    expect(state.synthetic).toBe(true);
  });

  it('synthetic survives subsequent events (e.g. archiving) without needing to be re-asserted', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'Demo', severity: 'sev3', number: 3 } },
      { type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } },
      { type: 'status.changed', payload: { status: 'archived' } },
    ]);
    expect(state.synthetic).toBe(true);
    expect(state.status).toBe('archived');
  });

  it('a malformed demo.marked payload (non-boolean synthetic) is ignored, not coerced', () => {
    const state = applyEvent(emptyState(), { type: 'demo.marked', payload: { synthetic: 'yes' } });
    expect(state.synthetic).toBe(false);
  });
});

// --- Feature 040 (T007) ------------------------------------------------------

describe('incident projection — self-monitoring marker (feature 040, FR-015)', () => {
  const alarmArn =
    'arn:aws:cloudwatch:us-east-1:123456789012:alarm:landfall-dev-log-ingest-daily';

  it('selfmon.marked sets selfMonitoring + alarmKey', () => {
    const state = projectState([
      { type: 'incident.triggered', payload: { title: 'landfall-dev-log-ingest-daily', source: 'cloudwatch' } },
      {
        type: 'selfmon.marked',
        payload: {
          selfMonitoring: true,
          alarmKey: alarmArn,
          alarmName: 'landfall-dev-log-ingest-daily',
          environment: 'dev',
        },
      },
    ]);
    expect(state.selfMonitoring).toBe(true);
    expect(state.alarmKey).toBe(alarmArn);
  });

  it('an ordinary incident projects selfMonitoring=false and alarmKey=null', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'Real outage', severity: 'sev1', number: 7 } },
      { type: 'status.changed', payload: { status: 'investigating' } },
    ]);
    expect(state.selfMonitoring).toBe(false);
    expect(state.alarmKey).toBeNull();
  });

  it('the marker survives later events (recovery/resolution) without re-assertion', () => {
    const state = projectState([
      { type: 'incident.triggered', payload: { title: 'landfall-dev-log-ingest-daily' } },
      { type: 'selfmon.marked', payload: { selfMonitoring: true, alarmKey: alarmArn } },
      { type: 'selfmon.alert.recovered', payload: { alarmKey: alarmArn, state: 'OK' } },
      { type: 'status.changed', payload: { status: 'resolved' } },
    ]);
    expect(state.selfMonitoring).toBe(true);
    expect(state.alarmKey).toBe(alarmArn);
    expect(state.status).toBe('resolved');
  });

  it('a malformed selfmon.marked payload is ignored, not coerced', () => {
    const state = applyEvent(emptyState(), {
      type: 'selfmon.marked',
      payload: { selfMonitoring: 'true', alarmKey: 42 },
    });
    expect(state.selfMonitoring).toBe(false);
    expect(state.alarmKey).toBeNull();
  });

  it('synthetic and selfMonitoring are independent, and never both true in practice', () => {
    const demo = projectState([
      { type: 'incident.opened', payload: { title: 'Demo' } },
      { type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } },
    ]);
    expect(demo.synthetic).toBe(true);
    expect(demo.selfMonitoring).toBe(false);

    const selfmon = projectState([
      { type: 'incident.triggered', payload: { title: 'landfall-dev-log-ingest-daily' } },
      { type: 'selfmon.marked', payload: { selfMonitoring: true, alarmKey: alarmArn } },
    ]);
    expect(selfmon.selfMonitoring).toBe(true);
    expect(selfmon.synthetic).toBe(false);
  });

  it('unrelated selfmon.* events leave the projection untouched (forward-compatible)', () => {
    const before = projectState([
      { type: 'incident.triggered', payload: { title: 'landfall-dev-log-ingest-daily' } },
    ]);
    const after = projectState([
      { type: 'incident.triggered', payload: { title: 'landfall-dev-log-ingest-daily' } },
      { type: 'selfmon.alert.raised', payload: { alarmKey: alarmArn, state: 'ALARM' } },
      { type: 'selfmon.gap.detected', payload: { alarmKey: alarmArn } },
    ]);
    expect(after).toEqual(before);
  });
});

describe('incident projection — incident.triggered fills title/status (T006a, FR-002)', () => {
  // Reproduces feature 002's trigger gateway EXACTLY: create -> incident.triggered
  // (seq 0) -> severity.proposed (seq 1). No `incident.opened` is ever appended
  // on this path, which is why title/status used to project as null.
  const triggerGatewayStream = [
    {
      type: 'incident.triggered',
      payload: {
        source: 'cloudwatch',
        title: 'landfall-dev-log-ingest-daily',
        entity: { kind: 'service', id: 'core-api' },
        rawSummary: 'Threshold Crossed: …',
        ingest: 'sns',
      },
    },
    { type: 'severity.proposed', payload: { severity: 'sev4', basis: 'allow-list entry' } },
  ];

  it('incident.triggered sets title from the payload and status to open', () => {
    const state = projectState(triggerGatewayStream);
    expect(state.title).toBe('landfall-dev-log-ingest-daily');
    expect(state.status).toBe('open');
  });

  it('severity.proposed does NOT set severity — a proposal is not a decision (Principle V)', () => {
    const state = projectState(triggerGatewayStream);
    expect(state.severity).toBeNull();
  });

  it('a later status.changed still wins over the triggered default', () => {
    const state = projectState([
      ...triggerGatewayStream,
      { type: 'status.changed', payload: { status: 'resolved' } },
    ]);
    expect(state.status).toBe('resolved');
  });

  it('a later incident.opened still overrides title/severity/number', () => {
    const state = projectState([
      ...triggerGatewayStream,
      {
        type: 'incident.opened',
        payload: { title: 'Renamed by a human', severity: 'sev2', number: 12 },
      },
    ]);
    expect(state.title).toBe('Renamed by a human');
    expect(state.severity).toBe('sev2');
    expect(state.number).toBe(12);
  });

  it('a title-less incident.triggered leaves title null rather than coercing', () => {
    const state = applyEvent(emptyState(), {
      type: 'incident.triggered',
      payload: { source: 'cloudwatch' },
    });
    expect(state.title).toBeNull();
    expect(state.status).toBe('open');
  });

  it('is strictly additive: an incident.opened-led stream projects exactly as before', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'Opened by hand', status: 'triage', severity: 'sev1', number: 3 } },
      { type: 'severity.changed', payload: { severity: 'sev2' } },
    ]);
    expect(state).toEqual({
      title: 'Opened by hand',
      status: 'triage',
      severity: 'sev2',
      number: 3,
      synthetic: false,
      selfMonitoring: false,
      alarmKey: null,
      // Story #192, task #235. This is an exact-shape assertion, so a new
      // projected field lands here by design — that is the point of writing it
      // with `toEqual` rather than `toMatchObject`. The claim it defends is
      // "strictly additive", and that claim still holds exactly: a stream with
      // no `edge.provisional` event projects `false`/`null` here, so nothing
      // that previously had a value has changed. Only the two defaults are new.
      provisional: false,
      provisionalUntil: null,
      // The incident tile feature. Same reasoning as the two fields above: a
      // stream with no `incident.triggered` event projects `null` for all
      // three, so nothing that previously had a value has changed.
      alertSource: null,
      alertContext: null,
      alertEntity: null,
      // Feature 20260818 (incident-lifecycle-workflows). Same reasoning as the
      // fields above: a stream with no `stage.changed` event projects `null`,
      // so nothing that previously had a value has changed.
      stage: null,
      // 639-incident-classification. Same reasoning as every field above: a
      // stream with no `category.suggested`/`category.changed` event
      // projects `null`/`false`, so nothing that previously had a value has
      // changed.
      category: null,
      categoryConfirmed: false,
      // 2026-09-28 (room copy and declare). Same reasoning again: a stream
      // with no `severity.proposed` and no declared description projects
      // `null` for all three.
      proposedSeverity: null,
      proposedSeverityBasis: null,
      description: null,
    });
  });

  // 2026-09-28 (room copy and declare): a proposal gets its own field and
  // never becomes the severity of record; a person accepting it does.
  describe('severity proposal vs decision', () => {
    it('folds severity.proposed into proposedSeverity only', () => {
      const state = projectState([
        { type: 'incident.triggered', payload: { title: 'CloudFront 5xx', source: 'datadog' } },
        { type: 'severity.proposed', payload: { severity: 'sev2', basis: 'datadog priority=P2' } },
      ]);
      expect(state.severity).toBeNull();
      expect(state.proposedSeverity).toBe('sev2');
      expect(state.proposedSeverityBasis).toBe('datadog priority=P2');
    });

    it('a later severity.changed is the decision; the proposal stays as it was', () => {
      const state = projectState([
        { type: 'incident.triggered', payload: { title: 'CloudFront 5xx' } },
        { type: 'severity.proposed', payload: { severity: 'sev2', basis: 'x' } },
        { type: 'severity.changed', payload: { severity: 'sev1', previous: null } },
      ]);
      expect(state.severity).toBe('sev1');
      expect(state.proposedSeverity).toBe('sev2');
    });

    it('a malformed proposal leaves the prior value', () => {
      const state = projectState([
        { type: 'severity.proposed', payload: { severity: 'sev3', basis: 'first' } },
        { type: 'severity.proposed', payload: { severity: 3 } },
      ]);
      expect(state.proposedSeverity).toBe('sev3');
      expect(state.proposedSeverityBasis).toBe('first');
    });

    it('a declared incident carries its title, severity and description from incident.opened', () => {
      const state = projectState([
        {
          type: 'incident.opened',
          payload: { title: 'Checkout errors', severity: 'sev2', description: '5xx on /pay', displayName: 'Dana', number: 4 },
        },
      ]);
      expect(state).toMatchObject({
        title: 'Checkout errors',
        severity: 'sev2',
        description: '5xx on /pay',
        status: 'open',
        number: 4,
      });
    });
  });

  // Story #192, task #235 — the marker itself, folded the same way feature 036
  // folds `demo.marked`.
  it('an edge.provisional event projects provisional=true with its event-sourced deadline', () => {
    const state = projectState([
      { type: 'incident.triggered', payload: { title: 'Provisional: database investigation' } },
      {
        type: 'edge.provisional',
        payload: {
          provisional: true,
          category: 'database',
          declaredBy: 'user-1',
          provisionalUntil: '2026-08-04T12:30:00.000Z',
        },
      },
    ]);
    expect(state.provisional).toBe(true);
    expect(state.provisionalUntil).toBe('2026-08-04T12:30:00.000Z');
    // Still an ordinary open incident in every other respect — that sameness is
    // what lets every downstream reader ignore this feature entirely.
    expect(state.status).toBe('open');
    expect(state.synthetic).toBe(false);
    expect(state.selfMonitoring).toBe(false);
  });

  it('a malformed edge.provisional payload is ignored, not coerced', () => {
    const state = projectState([
      { type: 'edge.provisional', payload: { provisional: 'yes', provisionalUntil: 42 } },
    ]);
    expect(state.provisional).toBe(false);
    expect(state.provisionalUntil).toBeNull();
  });

  it('archiving a provisional incident does not clear the marker — it records that it opened provisionally', () => {
    const state = projectState([
      { type: 'incident.triggered', payload: { title: 'Provisional: logs investigation' } },
      { type: 'edge.provisional', payload: { provisional: true, provisionalUntil: '2026-08-04T12:30:00.000Z' } },
      { type: 'status.changed', payload: { status: 'archived', reason: 'provisional-uncorroborated' } },
    ]);
    expect(state).toMatchObject({ provisional: true, status: 'archived' });
  });
});

describe('incident projection — the incident tile (alert / context / integration source)', () => {
  // Same fixture as the T006a describe block above (that one's is scoped to
  // its own callback, so this is a deliberate, matching copy rather than a
  // shared import — the two describes are testing independent claims).
  const triggerGatewayStream = [
    {
      type: 'incident.triggered',
      payload: {
        source: 'cloudwatch',
        title: 'landfall-dev-log-ingest-daily',
        entity: { kind: 'service', id: 'core-api' },
        rawSummary: 'Threshold Crossed: …',
        ingest: 'sns',
      },
    },
    { type: 'severity.proposed', payload: { severity: 'sev4', basis: 'allow-list entry' } },
  ];

  it('incident.triggered fills alertSource/alertContext/alertEntity from the payload', () => {
    const state = projectState(triggerGatewayStream);
    expect(state.alertSource).toBe('cloudwatch');
    expect(state.alertContext).toBe('Threshold Crossed: …');
    expect(state.alertEntity).toEqual({ kind: 'service', id: 'core-api' });
  });

  it('a hand-declared incident (no incident.triggered) projects all three as null', () => {
    const state = projectState([
      { type: 'incident.opened', payload: { title: 'Declared by hand', severity: 'sev3', number: 4 } },
    ]);
    expect(state.alertSource).toBeNull();
    expect(state.alertContext).toBeNull();
    expect(state.alertEntity).toBeNull();
  });

  it('a malformed entity (missing kind/id) is ignored, not coerced', () => {
    const state = applyEvent(emptyState(), {
      type: 'incident.triggered',
      payload: { source: 'datadog', entity: { id: 'core-api' } },
    });
    expect(state.alertSource).toBe('datadog');
    expect(state.alertEntity).toBeNull();
  });

  // 20260921-112107 (research R1): the wire now carries the full EntityRef
  // (`label`, one-level `relations`); the fold keeps them when well-formed.
  it('keeps label and relations from a full EntityRef, dropping a malformed relation member', () => {
    const state = applyEvent(emptyState(), {
      type: 'incident.triggered',
      payload: {
        source: 'cloudwatch',
        entity: {
          kind: 'cloudfront_distribution',
          id: 'E123',
          label: 'www',
          relations: [{ kind: 'alb_target_group', id: 'arn:alb' }, { kind: 'service' }, 'nope'],
        },
        entityKey: 'cloudfront_distribution:E123',
      },
    });
    expect(state.alertEntity).toEqual({
      kind: 'cloudfront_distribution',
      id: 'E123',
      label: 'www',
      relations: [{ kind: 'alb_target_group', id: 'arn:alb' }],
    });
  });

  it('a bare {kind, id} entity folds without label/relations keys', () => {
    const state = applyEvent(emptyState(), {
      type: 'incident.triggered',
      payload: { source: 'datadog', entity: { kind: 'service', id: 'core-api', relations: [] } },
    });
    expect(state.alertEntity).toEqual({ kind: 'service', id: 'core-api' });
  });

  it('a later incident.opened does not clear the alert fields — the alert that opened the room stays on its tile', () => {
    const state = projectState([
      ...triggerGatewayStream,
      { type: 'incident.opened', payload: { title: 'Renamed by a human', severity: 'sev2', number: 12 } },
    ]);
    expect(state.alertSource).toBe('cloudwatch');
    expect(state.alertContext).toBe('Threshold Crossed: …');
    expect(state.alertEntity).toEqual({ kind: 'service', id: 'core-api' });
  });
});

// --- Feature 051 (T025) -------------------------------------------------------

describe('incident projection — voice.recording_expired is inert (feature 051, data-model §5)', () => {
  it('an incident carrying voice.recording_expired projects byte-identically to one without it', () => {
    const withoutExpiry = projectState([
      { type: 'incident.opened', payload: { title: 'War room with audio', severity: 'sev2', number: 5 } },
      { type: 'status.changed', payload: { status: 'investigating' } },
    ]);
    const withExpiry = projectState([
      { type: 'incident.opened', payload: { title: 'War room with audio', severity: 'sev2', number: 5 } },
      {
        type: 'voice.recording_expired',
        payload: {
          recordingId: 'r1',
          chunkCount: 3,
          totalBytes: 4096,
          expiresAt: '2026-09-02T10:14:03.000Z',
          deletedAt: '2026-09-02T11:00:00.000Z',
          reason: 'retention',
        },
      },
      { type: 'status.changed', payload: { status: 'investigating' } },
    ]);
    expect(withExpiry).toEqual(withoutExpiry);
  });
});

// --- Feature 20260818 (incident-lifecycle-workflows) ------------------------

describe('incident projection — stage.changed (incident-lifecycle-workflows)', () => {
  it('projects stage null until the first stage.changed event', () => {
    const state = projectState([{ type: 'incident.triggered', payload: { source: 'pagerduty' } }]);
    expect(state.stage).toBeNull();
  });

  it('a stage.changed event sets stage by simple override, same shape as severity.changed', () => {
    const state = projectState([
      { type: 'incident.triggered', payload: { source: 'pagerduty' } },
      { type: 'stage.changed', payload: { stage: 'converging' } },
    ]);
    expect(state.stage).toBe('converging');
  });

  it('a later stage.changed overrides an earlier one', () => {
    const state = projectState([
      { type: 'stage.changed', payload: { stage: 'converging' } },
      { type: 'stage.changed', payload: { stage: 'mitigating' } },
    ]);
    expect(state.stage).toBe('mitigating');
  });

  it('a malformed/missing stage payload leaves the prior value rather than resetting to null', () => {
    const state = projectState([
      { type: 'stage.changed', payload: { stage: 'converging' } },
      { type: 'stage.changed', payload: {} },
    ]);
    expect(state.stage).toBe('converging');
  });
});

// --- 639-incident-classification (epic #639, stories #642/#643) ------------

describe('incident projection — category (639-incident-classification)', () => {
  it('projects category=null, categoryConfirmed=false before any category event', () => {
    const state = projectState([{ type: 'incident.triggered', payload: { source: 'pagerduty' } }]);
    expect(state.category).toBeNull();
    expect(state.categoryConfirmed).toBe(false);
  });

  it('a category.suggested event sets category but leaves categoryConfirmed false', () => {
    const state = projectState([
      { type: 'incident.triggered', payload: { source: 'sentry' } },
      { type: 'category.suggested', payload: { category: 'app', source: 'sentry' } },
    ]);
    expect(state.category).toBe('app');
    expect(state.categoryConfirmed).toBe(false);
  });

  it('a category.changed event sets category AND flips categoryConfirmed true', () => {
    const state = projectState([
      { type: 'category.suggested', payload: { category: 'infra', source: 'cloudwatch' } },
      { type: 'category.changed', payload: { category: 'security', previousCategory: 'infra' } },
    ]);
    expect(state.category).toBe('security');
    expect(state.categoryConfirmed).toBe(true);
  });

  it('confirming a suggestion as-is is the same event as overriding it (spec.md Clarifications)', () => {
    const state = projectState([
      { type: 'category.suggested', payload: { category: 'app', source: 'sentry' } },
      { type: 'category.changed', payload: { category: 'app', previousCategory: 'app' } },
    ]);
    expect(state.category).toBe('app');
    expect(state.categoryConfirmed).toBe(true);
  });

  it('a human can classify an unclassified incident directly (no prior suggestion)', () => {
    const state = projectState([
      { type: 'category.changed', payload: { category: 'security', previousCategory: null } },
    ]);
    expect(state.category).toBe('security');
    expect(state.categoryConfirmed).toBe(true);
  });

  // research.md Decision 2 — the asymmetric fold this feature's whole "never
  // silently authoritative" guarantee rests on.
  it('a later category.suggested NEVER overwrites a prior human confirmation (asymmetric fold)', () => {
    const state = projectState([
      { type: 'category.suggested', payload: { category: 'infra', source: 'cloudwatch' } },
      { type: 'category.changed', payload: { category: 'security', previousCategory: 'infra' } },
      // A repeat/retriggered signal firing a second suggestion after the
      // human already decided — must be a no-op for `category`.
      { type: 'category.suggested', payload: { category: 'infra', source: 'cloudwatch' } },
    ]);
    expect(state.category).toBe('security');
    expect(state.categoryConfirmed).toBe(true);
  });

  it('a later category.changed always wins, any number of times, over a prior human decision', () => {
    const state = projectState([
      { type: 'category.changed', payload: { category: 'infra', previousCategory: null } },
      { type: 'category.changed', payload: { category: 'app', previousCategory: 'infra' } },
      { type: 'category.changed', payload: { category: 'security', previousCategory: 'app' } },
    ]);
    expect(state.category).toBe('security');
    expect(state.categoryConfirmed).toBe(true);
  });

  it('a later severity/status event does not disturb category (cross-field independence)', () => {
    const state = projectState([
      { type: 'category.changed', payload: { category: 'security', previousCategory: null } },
      { type: 'severity.changed', payload: { severity: 'sev1' } },
      { type: 'status.changed', payload: { status: 'resolved' } },
    ]);
    expect(state.category).toBe('security');
    expect(state.categoryConfirmed).toBe(true);
    expect(state.severity).toBe('sev1');
    expect(state.status).toBe('resolved');
  });

  // M4 — the fold-level guard the published read contract's invariant
  // ("categoryConfirmed is always false when category is null") depends on.
  // The append boundary does not payload-validate category.changed (see
  // CategoryChangedPayloadSchema's doc comment), so a malformed/missing/empty
  // payload IS reachable from a real member session — the fold must never
  // let one flip categoryConfirmed without a usable category value.
  describe('malformed category.changed payloads never confirm on nothing (M4)', () => {
    it('a missing category field is a no-op, not a confirmed-null state', () => {
      const state = applyEvent(emptyState(), { type: 'category.changed', payload: { previousCategory: null } });
      expect(state.category).toBeNull();
      expect(state.categoryConfirmed).toBe(false);
    });

    it('an empty-string category is a no-op, not a confirmed-empty-string state', () => {
      const state = applyEvent(emptyState(), {
        type: 'category.changed',
        payload: { category: '', previousCategory: null },
      });
      expect(state.category).toBeNull();
      expect(state.categoryConfirmed).toBe(false);
    });

    it('a non-string category is a no-op', () => {
      const state = applyEvent(emptyState(), {
        type: 'category.changed',
        payload: { category: 42, previousCategory: null },
      });
      expect(state.category).toBeNull();
      expect(state.categoryConfirmed).toBe(false);
    });

    it('a malformed category.changed never disturbs a PRIOR valid classification either', () => {
      const state = projectState([
        { type: 'category.changed', payload: { category: 'infra', previousCategory: null } },
        { type: 'category.changed', payload: { previousCategory: 'infra' } }, // malformed: no category
      ]);
      expect(state.category).toBe('infra');
      expect(state.categoryConfirmed).toBe(true);
    });
  });

  it('a malformed category.suggested payload is ignored, matching every other case in this switch', () => {
    const state = applyEvent(emptyState(), { type: 'category.suggested', payload: { source: 'sentry' } });
    expect(state.category).toBeNull();
    expect(state.categoryConfirmed).toBe(false);
  });

  it('an unrecognized future category value still folds through (forward-compatible, no closed-enum check in the fold)', () => {
    const state = projectState([
      { type: 'category.suggested', payload: { category: 'compliance', source: 'okta' } },
    ]);
    expect(state.category).toBe('compliance');
    expect(state.categoryConfirmed).toBe(false);
  });
});

// --- Incident-tile list denormalization (dashboard 429-storm fix) -----------

describe('foldTileFields — the list-response tile fold', () => {
  it('folds the tile fields from the marker event types', () => {
    const tile = foldTileFields([
      {
        type: 'incident.triggered',
        payload: {
          source: 'opsgenie',
          rawSummary: 'Opsgenie alert (latency_p99): checkout-service p99 above 800ms',
          entity: { kind: 'service', id: 'checkout-service' },
        },
      },
      { type: 'selfmon.marked', payload: { selfMonitoring: true, alarmKey: 'arn:alarm' } },
    ]);
    expect(tile).toEqual({
      selfMonitoring: true,
      alertSource: 'opsgenie',
      alertContext: 'Opsgenie alert (latency_p99): checkout-service p99 above 800ms',
      alertEntity: { kind: 'service', id: 'checkout-service' },
      synthetic: false,
    });
  });

  // specs/20261002-124029-practice-rooms: a demo room's list item says so.
  it('carries synthetic for a demo room, of either kind, and not for a real one', () => {
    const triggered = { type: 'incident.triggered', payload: { source: 'cloudwatch', rawSummary: 'sum' } };
    expect(foldTileFields([triggered, { type: 'demo.marked', payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'r-1' } } }]).synthetic).toBe(true);
    expect(foldTileFields([{ type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } }]).synthetic).toBe(true);
    expect(foldTileFields([triggered]).synthetic).toBe(false);
    expect(foldTileFields([triggered, { type: 'demo.marked', payload: {} }]).synthetic).toBe(false);
  });

  it('a hand-declared incident (no marker events) folds to the empty tile', () => {
    expect(foldTileFields([])).toEqual({
      selfMonitoring: false,
      alertSource: null,
      alertContext: null,
      alertEntity: null,
      synthetic: false,
    });
  });

  it('agrees with the full state projection for the same events', () => {
    const events = [
      { type: 'incident.triggered', payload: { source: 'cloudwatch', rawSummary: 'sum' } },
      { type: 'status.changed', payload: { status: 'resolved' } },
    ];
    const full = projectState(events);
    expect(foldTileFields(events)).toEqual({
      selfMonitoring: full.selfMonitoring,
      alertSource: full.alertSource,
      alertContext: full.alertContext,
      alertEntity: full.alertEntity,
      synthetic: full.synthetic,
    });
  });

  it('TILE_MARKER_EVENT_TYPES names exactly the types that can set a tile field', () => {
    expect(TILE_MARKER_EVENT_TYPES).toEqual(['incident.triggered', 'selfmon.marked', 'demo.marked']);
  });
});

// --- Demo markers (specs/20261002-124029-practice-rooms) --------------------

describe('demo markers: the guided demo and the Demo sandbox are told apart', () => {
  const guided = { type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } };
  const practiceMarker = { type: 'demo.marked', payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } } };

  it('a Demo sandbox marker names its run; a guided demo marker names none', () => {
    expect(isPracticeMarker(practiceMarker)).toBe(true);
    expect(isGuidedDemoMarker(practiceMarker)).toBe(false);
    expect(practiceRunIdOf(practiceMarker)).toBe('run-1');
    expect(isPracticeMarker(guided)).toBe(false);
    expect(isGuidedDemoMarker(guided)).toBe(true);
    expect(practiceRunIdOf(guided)).toBeNull();
  });

  it('a marker with no payload at all is a guided demo marker, as every reader treated it before', () => {
    expect(isGuidedDemoMarker({ type: 'demo.marked' })).toBe(true);
    expect(isGuidedDemoMarker({ type: 'demo.marked', payload: null })).toBe(true);
    expect(isPracticeMarker({ type: 'demo.marked' })).toBe(false);
  });

  it('a malformed practice field does not make a Demo sandbox marker', () => {
    for (const practice of [null, 'run-1', [], {}, { runId: '' }, { runId: 7 }]) {
      const event = { type: 'demo.marked', payload: { synthetic: true, practice } };
      expect(isPracticeMarker(event)).toBe(false);
      expect(isGuidedDemoMarker(event)).toBe(true);
    }
  });

  it('no other event type is a marker of either kind', () => {
    for (const type of ['chat.message', 'selfmon.marked', 'incident.triggered', undefined, null]) {
      const event = { type, payload: { synthetic: true, practice: { runId: 'run-1' } } };
      expect(isPracticeMarker(event)).toBe(false);
      expect(isGuidedDemoMarker(event)).toBe(false);
    }
  });

  it('isSyntheticTimeline is true for either kind of demo, and only when the marker says synthetic', () => {
    expect(isSyntheticTimeline([{ type: 'incident.triggered', payload: {} }, practiceMarker])).toBe(true);
    expect(isSyntheticTimeline([guided])).toBe(true);
    expect(isSyntheticTimeline([{ type: 'demo.marked', payload: {} }])).toBe(false);
    expect(isSyntheticTimeline([{ type: 'demo.marked', payload: { synthetic: 'true' } }])).toBe(false);
    expect(isSyntheticTimeline([{ type: 'chat.message', payload: { synthetic: true } }])).toBe(false);
    expect(isSyntheticTimeline([])).toBe(false);
  });

  it('a Demo sandbox room reads as synthetic from its seq-0 alert, before its marker has landed', () => {
    expect(isSyntheticTimeline([{ type: 'incident.triggered', payload: { source: 'cloudwatch', synthetic: true, practice: { runId: 'run-1' } } }])).toBe(true);
    // A real alert carries no such flag.
    expect(isSyntheticTimeline([{ type: 'incident.triggered', payload: { source: 'cloudwatch' } }])).toBe(false);
    expect(isSyntheticTimeline([{ type: 'incident.triggered', payload: null }])).toBe(false);
  });
});
