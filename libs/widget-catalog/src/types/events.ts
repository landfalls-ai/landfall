// The audit-trail widget type (feature 20260921-140000). Distinct from `timeline`,
// which is the incident's own narrative, and from `logView`, which is free text: an
// audit event's ACTOR and TARGET are values, so the body can group by actor and link a
// target to its resource page.
//
// `op` is `lookupEvents` — CloudTrail's real single-call read, which the CloudWatch
// plugin already advertises as `kind: 'changes'`. It is the one member this feature adds
// to `CodegenOp`. (The `findings` type was cut from this feature partly because GuardDuty
// has no equivalent single call; see the feature's research R1a.)
import { defineWidgetType } from '../plugin';

export const eventsWidgetType = defineWidgetType({
  op: 'lookupEvents',
  entry: {
    type: 'events',
    label: 'Audit trail',
    purpose:
      'Control-plane and audit events with the actor and the target as first-class values: who did what, to which resource, and whether it succeeded. Use it whenever the question is who changed something, rather than what a number did.',
    bestFor: [
      'CloudTrail management events in the incident window',
      'who changed a configuration, and whether the call succeeded',
      'failed or denied API calls by one principal',
      'IAM and policy changes around the time an incident opened',
      'deploys and control-plane actions attributed to a person or a role',
    ],
    dataShape:
      '{ events: [{ t, actor: { kind, id, label? }, action, target?: { kind, id, label? }, outcome?: "success"|"failure"|"denied"|"unknown", sourceIp?, userAgent?, errorCode?, detail? }], truncated?, window? } — newest first; actor.kind is a lower-case token (user, role, service, account, federated, unknown are the named ones, the vocabulary is open); target is an entity, so it links to that resource page and joins the canvas cross-highlight',
    example: {
      window: { from: '2026-09-21T01:00:00Z', to: '2026-09-21T04:00:00Z' },
      events: [
        {
          t: '2026-09-21T03:12:44Z',
          actor: { kind: 'role', id: 'deploy-ci', label: 'deploy-ci' },
          action: 'UpdateDistribution',
          target: { kind: 'cloudfront_distribution', id: 'E123ABC' },
          outcome: 'success',
          sourceIp: '203.0.113.42',
        },
        {
          t: '2026-09-21T03:11:02Z',
          actor: { kind: 'user', id: 'AIDAEXAMPLE', label: 'jordan' },
          action: 'PutBucketPolicy',
          target: { kind: 'bucket', id: 'checkout-assets' },
          outcome: 'denied',
          errorCode: 'AccessDenied',
        },
      ],
    },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: true, defaultHeight: 280 },
  },
});
