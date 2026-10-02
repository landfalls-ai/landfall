// Demo scenario "One bad value": the web-edge demo's model, played by a team.
//
// The run starts already failing: a release reached the eu-west-1 canary cell 18
// minutes before the room opens and every region 12 minutes before, so the alarm
// has fired and the load balancer is down to two healthy hosts. One real fix: the
// config file the release reads, in this run's own bucket. The model is
// web-edge-demo/story.ts, unchanged; this file only drives it from a stored state
// instead of from a laptop's control file, and points it at a per-run bucket (the
// engine's own bucket names are fixed and shared with the older guided demo).

import {
  MARKETING,
  MIN,
  ORIGIN_HOSTS,
  RELEASE,
  WEB_EDGE_DEMO,
  parsePoolMax,
  previousProductionEnv,
  productionEnv,
} from '../../web-edge-demo/refs';
import {
  TIMING,
  canaryGateGlobal5xx,
  countPoints,
  createTimeline,
  floorMinute,
  healthyHostCount,
  historyPoints,
  historyWindow,
  logEvents,
  sampleWorld,
  stateAt,
  tickPoints,
  type DemoTimeline,
  type DemoTransition,
} from '../../web-edge-demo/story';
import { runCleanup, type CleanupStep } from '../cleanup';
import type {
  AccessGuide,
  Debrief,
  IncidentSeed,
  PracticeIo,
  PracticeScenario,
  PracticeStage,
  PracticeState,
  PrepareOptions,
  RunSnapshot,
  SandboxAccess,
  ScenarioAlert,
  ScenarioMilestone,
  Tone,
} from '../types';

export interface OneBadValueState extends PracticeState {
  scenario: 'one-bad-value';
  seed: number;
  /** Minute-aligned instant the seeded history ends at. */
  anchorMs: number;
  /** When the release reached the canary cell (18 minutes before the anchor). */
  canaryAt: number;
  /** What people changed, as the model's own transitions, in time order. */
  transitions: DemoTransition[];
  lastLogMs: number;
  lastCountedMinute: number;
}

/** A job that was paused for longer than this resumes from now instead of writing the whole gap. */
const MAX_GAP_FILL_MS = 30 * MIN;
/** The alarm needs two minutes above its threshold after the release reaches every region. */
const ALERT_AFTER_WAVE2_MS = 3 * MIN;

const ENV_KEY = WEB_EDGE_DEMO.s3.envKey;
const HOSTS = ORIGIN_HOSTS.length;

const hhmm = (t: number): string => new Date(t).toISOString().slice(11, 16);
const envUriOf = (bucket: string): string => `s3://${bucket}/${ENV_KEY}`;

function timelineOf(state: Pick<OneBadValueState, 'seed' | 'canaryAt' | 'transitions' | 'bucket'>): DemoTimeline {
  return { seed: state.seed, canaryAt: state.canaryAt, transitions: state.transitions, envUri: envUriOf(state.bucket) };
}

function alertAt(state: OneBadValueState): number {
  return state.canaryAt + TIMING.story.wave2Start + ALERT_AFTER_WAVE2_MS;
}

function incidentOf(state: OneBadValueState): IncidentSeed {
  return {
    title: `Checkout 5xx through CloudFront ${WEB_EDGE_DEMO.distributionId}, eu-west-1 worst`,
    severity: 'sev2',
    entityHint: WEB_EDGE_DEMO.distributionId,
    summary: `Alert: Global 5xxErrorRate on CloudFront ${WEB_EDGE_DEMO.distributionId} above 5% for 2 minutes. Errors began in eu-west-1 at about ${hhmm(state.canaryAt + MIN)} UTC and reached every region a few minutes later. Checkout requests are failing.`,
  };
}

const tone5xx = (pct: number): Tone => (pct > 5 ? 'critical' : pct > 1 ? 'warning' : 'good');

export const oneBadValue: PracticeScenario<OneBadValueState> = {
  card: {
    key: 'one-bad-value',
    title: 'One bad value',
    premise: 'Checkout started failing in one region right after a release, then everywhere. Two things were deployed in the same minute.',
    level: 'easy',
    kind: 'Deploy and config',
    alertSource: 'CloudWatch alarm',
    minutes: 15,
    people: '1 to 2',
    needs: 'A terminal with the AWS CLI, or a coding agent that has one.',
    exercises: ['Finding the change that matters among two', 'Reading the first error after a deploy', 'Sharing a finding and having it reviewed', 'Applying a fix and watching recovery'],
    guided: true,
    available: true,
  },

  briefing: [
    'You are on call for the Landfall Demo Store. An alarm fired a few minutes ago: checkout is returning errors through the CDN.',
    'This is a demo incident on a sandbox that belongs to your team. Nothing real can break, nobody is paged, and the system reacts truthfully to whatever you change.',
    'It works alone and is better with two. The guide walks through five steps and says why a responder takes each one.',
    'Landfall will not fix it for you. Agents can suggest a change; a person applies it from their own terminal and records it in the room.',
  ],

  guidedSteps: [
    {
      title: 'Size it',
      do: 'Ask where it is failing and since when. Put the error rate by region on the wall.',
      why: 'How wide and how old a failure is tells you where to look first and how fast you have to move.',
      notice: 'The regions did not start failing at the same time.',
      prompt: '@Beacon where is it failing and since when? Put 5xx by region on the canvas.',
    },
    {
      title: 'Find what changed',
      do: 'Ask Beacon, or your own agent, what was deployed around the time the errors began. Put the deploys on the wall.',
      why: 'Most incidents follow a change, so a responder looks for the change before reading a single log line.',
      notice: 'Two things changed in the same minute. Only one of them touches the hosts that are failing.',
      prompt: '@Beacon what changed around the time 5xx started? Put deploys on the canvas.',
    },
    {
      title: 'Read the first error after the change',
      do: 'Open the checkout log and read what the service says right after the release reached it.',
      why: 'The first error after a change is usually the closest thing to the cause, and everything after it is a consequence.',
      notice: 'What the process says just before it exits, and which hosts say it.',
      prompt: '@Beacon show the first errors in the checkout log after the release.',
    },
    {
      title: 'Share what you found and have it reviewed',
      do: 'Share your finding to the room with the evidence behind it, then ask a colleague or Beacon to review it.',
      why: 'A finding that someone else has checked is what the room acts on, and what the postmortem will quote.',
      notice: 'A reviewed finding moves into the shared context every person and agent in the room reads.',
    },
    {
      title: 'Fix it and watch the wall',
      do: 'From your terminal, paste the sandbox access block, download the file the release reads, correct what you found and upload it. Then record in the room what you applied.',
      why: 'Landfall suggests and a person applies, so the room always knows who changed what and when.',
      notice: 'Hosts come back one at a time, and the wall follows within a minute.',
    },
  ],

  hints: [
    'Which region failed first, and what was deployed there in that minute?',
    'Two things changed in the same minute. Which one touches the hosts that are failing?',
    'Read the checkout log for the first error after the deploy. What does the process say when it exits?',
    'Where does checkout read its settings from when it starts, and what did the last release change there?',
  ],

  usesEc2: false,

  async prepare(io: PracticeIo, opts: PrepareOptions): Promise<OneBadValueState> {
    const anchorMs = floorMinute(opts.now);
    const base = createTimeline(anchorMs, opts.seed);
    const state: OneBadValueState = {
      v: 1,
      scenario: 'one-bad-value',
      bucket: opts.bucket,
      startedAt: opts.now,
      seed: opts.seed,
      anchorMs,
      canaryAt: base.canaryAt,
      transitions: [],
      lastLogMs: anchorMs,
      lastCountedMinute: anchorMs - MIN,
    };

    // The evidence: the file the previous release shipped, then the one this release shipped.
    await io.ensureBucket(opts.bucket);
    await io.enableVersioning(opts.bucket);
    await io.putObject(opts.bucket, ENV_KEY, previousProductionEnv(), 'text/plain', {
      release: `web-edge ${RELEASE.fromVersion}`,
      change: RELEASE.previousChange,
    });
    await io.putObject(opts.bucket, ENV_KEY, productionEnv(0), 'text/plain', {
      release: `web-edge ${RELEASE.toVersion}`,
      change: RELEASE.change,
    });
    for (const which of Object.keys(WEB_EDGE_DEMO.logGroups) as Array<keyof typeof WEB_EDGE_DEMO.logGroups>) {
      await io.ensureLogStream(WEB_EDGE_DEMO.logGroups[which], WEB_EDGE_DEMO.logStreams[which]);
    }

    // An hour of history ending in the failure, on this run's own timeline (its log
    // lines name this run's config file, not the shared demo bucket).
    const tl = timelineOf(state);
    const { from, to } = historyWindow(anchorMs);
    await io.putMetricPoints(historyPoints(tl, from, to));
    await io.putLogEvents(logEvents(tl, from, to));
    return state;
  },

  async tick(io: PracticeIo, state: OneBadValueState, now: number): Promise<OneBadValueState> {
    // 1. What people changed: the pool size in the config file.
    const transitions = [...state.transitions];
    const obj = await io.getObjectText(state.bucket, ENV_KEY);
    const pool = obj ? parsePoolMax(obj.text) : undefined;
    const current = stateAt(timelineOf(state), now);
    const at = Math.max(now, transitions[transitions.length - 1]?.at ?? 0);
    if (pool !== undefined && pool > 0 && current === 'fault') {
      transitions.push({ at, to: 'fixing', poolMax: pool, source: 's3' });
    } else if (pool !== undefined && pool <= 0 && current !== 'fault') {
      // Somebody put the broken value back: the updated hosts crash again.
      transitions.push({ at, to: 'fault', source: 's3' });
    }
    const tl = timelineOf({ ...state, transitions });

    // 2. What happened since the last tick: every gauge now, the counts of each
    // minute that just closed, and the log lines in between.
    const points = tickPoints(tl, now);
    let counted = state.lastCountedMinute;
    const gapFrom = Math.max(counted + MIN, floorMinute(now) - MAX_GAP_FILL_MS);
    // The job was paused for a long time: skip what cannot be usefully backfilled.
    if (gapFrom > counted + MIN) counted = gapFrom - MIN;
    const catchUpTo = floorMinute(now) - MIN;
    if (catchUpTo - counted > 2 * MIN) {
      // More than a couple of closed minutes behind: write them as full minutes.
      points.push(...historyPoints(tl, counted + MIN, catchUpTo + MIN));
      counted = catchUpTo;
    } else {
      for (let m = counted + MIN; m + MIN <= now; m += MIN) {
        points.push(...countPoints(tl, m));
        counted = m;
      }
    }
    await io.putMetricPoints(points);
    await io.putLogEvents(logEvents(tl, Math.max(state.lastLogMs, now - MAX_GAP_FILL_MS), now));

    // 3. Solved once, the first time every host serves again.
    const recovered = stateAt(tl, now) === 'healthy' && healthyHostCount(tl, now) === HOSTS;
    const solvedAt = state.solvedAt ?? (recovered ? now : undefined);
    return { ...state, transitions, lastLogMs: now, lastCountedMinute: counted, ...(solvedAt !== undefined ? { solvedAt } : {}) };
  },

  snapshot(state: OneBadValueState, now: number): RunSnapshot {
    const tl = timelineOf(state);
    const world = sampleWorld(tl, now);
    const model = stateAt(tl, now);
    const stage: PracticeStage = model === 'fault' ? 'incident' : model === 'fixing' ? 'recovering' : 'recovered';
    const lastFix = [...state.transitions].reverse().find((t) => t.to === 'fixing');
    const fixHolds = lastFix !== undefined && model !== 'fault';
    const milestones: ScenarioMilestone[] = [
      { key: 'fix', teaser: 'A fix takes effect', label: 'Checkout starts again on the hosts the release reached', ...(fixHolds ? { doneAt: lastFix.at } : {}) },
      { key: 'recovered', teaser: 'The system recovers', label: 'The system recovered', ...(state.solvedAt !== undefined ? { doneAt: state.solvedAt } : {}) },
    ];
    return {
      stage,
      ...(state.solvedAt !== undefined ? { solvedAt: state.solvedAt } : {}),
      vitals: [
        { label: 'Global 5xx', value: `${world.global5xx.toFixed(1)}%`, tone: tone5xx(world.global5xx) },
        { label: 'Healthy hosts', value: `${world.inService} of ${HOSTS}`, tone: world.inService >= HOSTS ? 'good' : world.inService >= 4 ? 'warning' : 'critical' },
        { label: 'Origin p99', value: `${Math.round(world.originP99Ms)} ms`, tone: world.originP99Ms > 150 ? 'critical' : world.originP99Ms > 60 ? 'warning' : 'good' },
      ],
      milestones,
    };
  },

  changes(state: OneBadValueState): number {
    return state.transitions.length;
  },

  incident(state: OneBadValueState): IncidentSeed {
    return incidentOf(state);
  },

  alert(state: OneBadValueState, access: SandboxAccess): ScenarioAlert {
    const seed = incidentOf(state);
    const alarm = `web-edge-5xx-${WEB_EDGE_DEMO.distributionId}`;
    return {
      source: 'cloudwatch',
      payload: {
        AlarmName: seed.title,
        AlarmDescription: `Global 5xxErrorRate on CloudFront ${WEB_EDGE_DEMO.distributionId} above 5% for 2 minutes.`,
        AWSAccountId: access.accessKeyId,
        // The run's own account id is part of the ARN: no real alarm can share it.
        AlarmArn: `arn:aws:cloudwatch:${access.region}:${access.accessKeyId}:alarm:${alarm}`,
        Region: access.region,
        OldStateValue: 'OK',
        NewStateValue: 'ALARM',
        NewStateReason: seed.summary,
        StateChangeTime: new Date(alertAt(state)).toISOString(),
        Trigger: {
          MetricName: WEB_EDGE_DEMO.metrics.fivexx,
          Namespace: WEB_EDGE_DEMO.namespaces.cloudfront,
          Statistic: 'AVERAGE',
          Dimensions: [
            { name: 'DistributionId', value: WEB_EDGE_DEMO.distributionId },
            { name: 'Region', value: 'Global' },
          ],
          Period: 60,
          EvaluationPeriods: 2,
          ComparisonOperator: 'GreaterThanThreshold',
          Threshold: 5,
        },
      },
    };
  },

  runbook(state: OneBadValueState, access: SandboxAccess): { name: string; markdown: string } {
    const G = WEB_EDGE_DEMO.logGroups;
    const lines = [
      '# Runbook: web-edge and checkout',
      '',
      `Service: the Landfall Demo Store storefront and checkout, behind CloudFront distribution ${WEB_EDGE_DEMO.distributionId}.`,
      'Owners: checkout team. Region: us-east-1.',
      '',
      '## The system in one minute',
      '',
      `- **Edge.** CloudFront ${WEB_EDGE_DEMO.distributionId}, then the load balancer \`app/web-edge\`, target group \`web-edge-origin\`.`,
      '- **Origin.** Six hosts, `web-edge-origin-1` to `-6`. Hosts 1 and 2 are the eu-west-1 canary cell; hosts 3 to 6 serve every other region.',
      '- **Releases.** web-edge rolls out in two waves: the canary cell first, then, after a five minute bake and a gate on the error rate, every other host. A guard pauses a rollout that would leave fewer than two healthy targets.',
      `- **Config.** Checkout reads \`${envUriOf(state.bucket)}\` when it starts. The bucket is versioned. A changed file restarts the hosts that need it, one at a time.`,
      '- **Marketing site.** Static files served through the same distribution. It has its own deploys.',
      '',
      '## Where to look',
      '',
      '| Question | Metrics | Logs |',
      '| --- | --- | --- |',
      `| How bad, and where | \`AWS/CloudFront\` \`5xxErrorRate\` (Global and per region) | \`${G.edge}\` |`,
      `| Are the hosts healthy | \`AWS/ApplicationELB\` \`HealthyHostCount\`, \`TargetResponseTime\` | \`${G.alb}\` |`,
      `| What is checkout doing | \`Landfall/Checkout\` | \`${G.checkout}\` |`,
      `| What changed | \`Landfall/Deployments\` | \`${G.webEdgeDeploys}\`, \`${G.marketingDeploys}\` |`,
      '',
      'Not visible in Landfall, use your own terminal: the config file and its versions (`aws s3 cp`, `aws s3api list-object-versions`). Share what you find to the room.',
      '',
      '## First five minutes',
      '',
      '1. Size it: 5xx on the distribution, Global and per region. One region first usually means one cell.',
      '2. Find what changed around the time it began.',
      '3. Read the first error after the change, on the hosts the change reached.',
      '',
      '## Changing things',
      '',
      '- Landfall suggests; a person applies. Record what you applied and when.',
      '- Prefer the smallest reversible change. State the blast radius and the undo before you run it.',
      '',
      '## Before calling it fixed',
      '',
      '- 5xx under 0.5% in every region and six of six targets healthy.',
      '',
      `Sandbox: endpoint ${access.endpoint}, region ${access.region}.`,
    ];
    return { name: 'web-edge-runbook.md', markdown: `${lines.join('\n')}\n` };
  },

  access(state: OneBadValueState): AccessGuide {
    return {
      starters: [
        { label: 'What log groups exist', command: "aws logs describe-log-groups --query 'logGroups[].logGroupName'" },
        { label: 'What metric namespaces exist', command: "aws cloudwatch list-metrics --query 'Metrics[].Namespace' --output text | tr '\\t' '\\n' | sort -u" },
        { label: 'What is in the config bucket', command: `aws s3 ls s3://${state.bucket} --recursive` },
      ],
      notes: [`Checkout reads ${envUriOf(state.bucket)} when it starts. The bucket keeps every version of the file.`],
    };
  },

  debrief(state: OneBadValueState, now: number): Debrief {
    const tl = timelineOf(state);
    const envUri = envUriOf(state.bucket);
    const S = TIMING.story;
    const v = RELEASE.toVersion;
    const timeline: Array<{ at: number; text: string }> = [
      { at: state.canaryAt, text: `web-edge ${v} reached the eu-west-1 canary cell. Its two hosts started crash-looping.` },
      { at: state.canaryAt + S.marketingStart, text: `${MARKETING.service} ${MARKETING.version} deployed static files and invalidated the CDN cache. Unrelated.` },
      { at: state.canaryAt + S.gatePassed, text: `The canary gate passed on a global error rate of ${canaryGateGlobal5xx(tl).toFixed(1)}%.` },
      { at: state.canaryAt + S.wave2Start, text: `web-edge ${v} went to every region. Two more hosts started crash-looping.` },
      { at: state.canaryAt + S.guardPause, text: 'The rollout paused at 2 of 6 healthy targets.' },
      { at: alertAt(state), text: 'The alert fired: Global 5xx above 5% for two minutes.' },
    ];
    for (const tr of state.transitions) {
      if (tr.to === 'fixing') timeline.push({ at: tr.at, text: `Config uploaded with DB_POOL_MAX=${tr.poolMax ?? RELEASE.goodPoolMax}: the crash-looping hosts restart one at a time.` });
      else if (tr.to === 'fault') timeline.push({ at: tr.at, text: 'Config uploaded with DB_POOL_MAX=0 again: the updated hosts went back to crash-looping.' });
    }
    if (state.solvedAt !== undefined) timeline.push({ at: state.solvedAt, text: 'The system recovered: six of six targets healthy.' });
    timeline.sort((a, b) => a.at - b.at);
    const solved = state.solvedAt !== undefined;
    const minutes = Math.max(1, Math.round(((solved ? state.solvedAt! : now) - state.startedAt) / MIN));
    return {
      headline: solved
        ? `Solved in ${minutes} minutes. One value in a config file left checkout unable to start.`
        : `Not solved after ${minutes} minutes. One value in a config file left checkout unable to start.`,
      causes: [
        {
          title: 'A config value shipped with the release left checkout unable to start',
          detail: `web-edge ${v} (${RELEASE.change}) read ${envUri} with DB_POOL_MAX=0. Checkout exited on "pool size 0" on every host the release reached: the canary cell in eu-west-1 first, then two more hosts six minutes later. The rollout paused with two hosts still on ${RELEASE.fromVersion}, carrying every region.`,
        },
      ],
      fixes: [
        {
          title: 'Upload the file with a pool size above zero',
          detail: `The release itself was sound, so correcting one value was smaller and safer than a rollback. Set DB_POOL_MAX to a positive number in ${envUri} (the previous version of the file had ${RELEASE.goodPoolMax}). The four hosts restart one at a time over about three minutes.`,
        },
      ],
      falseLeads: [
        { title: 'The marketing-site deploy', detail: 'It landed in the same minute and invalidated the CDN cache. An invalidation lowers the cache hit rate for a few minutes; it does not make an origin refuse connections.' },
        { title: 'The edge network warning in eu-west-1', detail: 'Its upstreams were the two canary hosts. The edge was reporting the failure of the origin behind it, and said so a few minutes later.' },
      ],
      timeline,
      followUps: [
        `The canary gate looked at the global error rate. A failure in one region read as ${canaryGateGlobal5xx(tl).toFixed(1)}% and passed. Gate a canary on the cell it changed.`,
        'A setting of zero that means "let something else decide" needs a check at startup that the something else is there.',
        'Automatic rollback was switched off for web-edge. Decide on purpose whether that is still right.',
      ],
    };
  },

  cleanup(io: PracticeIo, state: OneBadValueState): Promise<void> {
    return runCleanup(cleanupSteps(io, state.bucket));
  },

  cleanupPartial(io: PracticeIo, opts: { bucket: string }): Promise<void> {
    // Everything this scenario creates has a fixed name or is the run's bucket.
    return runCleanup(cleanupSteps(io, opts.bucket));
  },
};

function cleanupSteps(io: PracticeIo, bucket: string): CleanupStep[] {
  return [
    ...Object.values(WEB_EDGE_DEMO.logGroups).map((group) => ({ what: `log group ${group}`, run: () => io.deleteLogGroup(group) })),
    { what: `bucket ${bucket}`, run: () => io.deleteBucket(bucket) },
  ];
}
