// auditDescribe: what one audit entry says, in words (specs/20261018-ui-overhaul,
// FR-025, research R7, task T067). The log stores two kinds of entry:
//
//   - the global interceptor's, one per state-changing request: `action` is the
//     HTTP method and `targetId` the request path (`/o/acme/incidents/<uuid>/events`),
//     `targetType` null (libs/observability/src/audit/audit.interceptor.ts);
//   - explicit ones, written by a service: a dotted action (`signal.invoke`,
//     `audit.exported`) and a typed target.
//
// Shown raw, the first kind read as "POST /o/.../edge/presence/heartbeat". This
// module turns both into a sentence. It is pure, so every mapping is a unit test.
// Anything it does not know falls back to the method and a tidy path (an unknown
// request) or the humanised action (an unknown explicit entry), never to a blank.
//
// Nothing here prints a raw identifier as a person: `whoLabel` shows a display
// name, and a bare id becomes "Someone" or "An agent" (identity guardrail, 024/031).
//
// A sentence says what the request was FOR. The interceptor records every thrown
// error (a 403, a 409, a 410) as `denied`, so `describeAuditEntry` turns the
// sentence of a denied entry into an attempt ("Tried to delete a maintenance
// window"); a log that read "Deleted ..." beside a refusal would say it was done.
import type { AuditLogEntry } from '../../api';

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The request path with the origin and query removed, the `/o/<slug>` prefix kept. */
function rawPathOf(targetId: string | undefined): string {
  if (!targetId) return '';
  const path = (targetId.split('?')[0] ?? '').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '');
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/** The request path of an interceptor entry with the origin, query and `/o/<slug>` prefix removed. */
export function auditPathOf(targetId: string | undefined): string {
  return rawPathOf(targetId).replace(/^\/o\/[^/]+/, '');
}

/** A short, readable stand-in for an id: the first eight characters of a UUID. */
function shortId(id: string): string {
  return UUID.test(id) ? id.slice(0, 8) : id;
}

/** "Landfall 188" when the entry carries a display id, else "01a12c18". */
function incidentRef(id: string | undefined, entry: AuditLogEntry): string {
  const display = entry.metadata?.displayId;
  if (typeof display === 'string' && display.trim() !== '') return display.trim();
  if (id) return shortId(id);
  if (entry.incidentId) return shortId(entry.incidentId);
  return '';
}

function inIncident(id: string | undefined, entry: AuditLogEntry): string {
  const ref = incidentRef(id, entry);
  return ref ? ` in incident ${ref}` : '';
}

type Say = (m: RegExpMatchArray, entry: AuditLogEntry) => string;
interface Rule {
  /** One method, several, or `*` for any. */
  method: string;
  /** Tested against the path without its `/o/<slug>` prefix. */
  path: RegExp;
  say: Say;
  /** The sentence already says the request was refused, so it is left as it is whatever the outcome. */
  refused?: true;
}

const S = '[^/]+';

/**
 * The browser handoff is how the `landfall` CLI and Landfall Edge sign in. A row that cannot say which
 * (the interceptor's request rows carry no body, and the CLI sends no client) reads like this rather
 * than naming the command line for an app that was not one.
 */
const HANDOFF_SENTENCE = 'Signed in from a desktop or terminal app';
const HANDOFF_EDGE_SENTENCE = 'Signed in from Landfall Edge';

/** Request rules, most specific first within a family. */
const RULES: readonly Rule[] = [
  // --- incidents ---
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/events$`), say: (m, e) => `Updated incident ${incidentRef(m[1], e)}`.trim() },
  { method: 'POST', path: /^\/incidents$/, say: () => 'Declared an incident' },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/diagnose$`), say: (m, e) => `Started a diagnosis${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/dashboard$`), say: (m, e) => `Changed the canvas${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/widgets/data$`), say: (m, e) => `Refreshed widget data${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/process-impact$`), say: (m, e) => `Mapped business impact${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/plugins/(${S})/invoke$`), say: (m) => `Read ${sourceLabel(m[2])}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/(agents|clusters)/.+/involve$`), say: (m, e) => `Brought an agent in${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/(agents|clusters)/.+/uninvolve$`), say: (m, e) => `Removed an agent${inIncident(m[1], e)}` },

  // --- war room: edge agents ---
  { method: 'POST', path: /\/edge\/join$/, say: () => 'Joined a war room through an agent' },
  { method: 'POST', path: /\/edge\/leave$/, say: () => 'Left a war room through an agent' },
  { method: 'POST', path: /\/edge\/(presence\/)?heartbeat$/, say: () => 'Kept presence in a war room' },
  { method: 'POST', path: /\/edge\/presence\/leave$/, say: () => 'Left a war room' },
  { method: 'POST', path: /\/edge\/share-link$/, say: () => 'Created a share link for a war room' },
  { method: 'POST', path: /\/edge\/redeem$/, say: () => 'Joined a war room by link' },
  { method: 'POST', path: /\/edge\/contributions$/, say: () => 'Shared a finding through an agent' },
  { method: 'POST', path: /\/edge\/lines\/[^/]+\/ruled-out$/, say: () => 'Ruled out a line of inquiry' },
  { method: 'POST', path: /\/edge\/lines$/, say: () => 'Shared a line of inquiry through an agent' },
  { method: 'DELETE', path: /\/edge\/lines\/.+$/, say: () => 'Removed a line of inquiry' },
  { method: 'POST', path: /\/edge\/proposals$/, say: () => 'Suggested an action through an agent' },
  { method: 'POST', path: /\/edge\/proposals\/.+\/(vote|signal)$/, say: () => 'Voted on a suggested action' },
  { method: 'DELETE', path: /\/edge\/proposals\/.+$/, say: () => 'Withdrew a suggested action' },
  { method: 'POST', path: /\/edge\/action-decisions$/, say: () => 'Recorded a decision on a suggested action' },
  { method: 'PUT', path: /\/edge\/guardrails$/, say: () => 'Changed the agent guardrails of a war room' },
  { method: 'PUT', path: /^\/edge\/auto-attach$/, say: () => 'Changed whether agents join automatically' },
  { method: 'POST', path: /^\/edge\/declared-intent$/, say: () => 'Declared what an agent is working on' },

  // --- war room: voice ---
  { method: 'POST', path: /\/voice\/token$/, say: () => 'Joined voice in a war room' },
  { method: 'POST', path: /\/voice\/recording\/start$/, say: () => 'Started a voice recording' },
  { method: 'POST', path: /\/voice\/recording\/stop$/, say: () => 'Stopped a voice recording' },
  { method: 'POST', path: /\/voice\/recordings\/.+\/expire$/, say: () => 'Deleted a voice recording' },
  { method: 'POST', path: /\/voice\/.+$/, say: () => 'Used voice in a war room' },
  { method: 'PATCH', path: /^\/voice\/retention$/, say: () => 'Changed how long voice recordings are kept' },

  // --- war room: findings, review, comms, files ---
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims$`), say: (m, e) => `Shared a finding${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/[^/]+/admit$`), say: (m, e) => `Admitted a finding${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/[^/]+/override$`), say: (m, e) => `Overrode the admission gate${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/[^/]+/position$`), say: (m, e) => `Took a position on a finding${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/[^/]+/verify$`), say: (m, e) => `Verified a finding${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/[^/]+/withdraw$`), say: (m, e) => `Withdrew a finding${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/autonomous-mode/enable$`), say: (m, e) => `Turned on autonomous mode${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/autonomous-mode/disable$`), say: (m, e) => `Turned off autonomous mode${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/claims/policy/tighten$`), say: (m, e) => `Tightened the admission policy${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/vetting/.+$`), say: (m, e) => `Reviewed a finding${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/comms/messages$`), say: (m, e) => `Drafted a stakeholder update${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/comms/messages/[^/]+/approve$`), say: (m, e) => `Approved a stakeholder update${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/comms/messages/[^/]+/send$`), say: (m, e) => `Sent a stakeholder update${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/comms/inbound$`), say: (m, e) => `Received a stakeholder reply${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/artifacts(/finalize|/grant)?$`), say: (m, e) => `Shared a file${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/context/attachments$`), say: (m, e) => `Attached context${inIncident(m[1], e)}` },
  { method: 'DELETE', path: new RegExp(`^/incidents/(${S})/context/attachments/.+$`), say: (m, e) => `Removed attached context${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/follow-ups$`), say: (m, e) => `Added a follow-up${inIncident(m[1], e)}` },
  { method: 'PATCH', path: new RegExp(`^/incidents/(${S})/follow-ups/.+$`), say: (m, e) => `Changed a follow-up${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/follow-ups/[^/]+/jira$`), say: (m, e) => `Sent a follow-up to Jira${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/follow-ups/candidates/.+/dismiss$`), say: (m, e) => `Dismissed a suggested follow-up${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/postmortem$`), say: (m, e) => `Wrote the post-mortem${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/postmortem/export$`), say: (m, e) => `Exported the post-mortem${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/remediation/proposals$`), say: (m, e) => `Suggested a fix${inIncident(m[1], e)}` },
  // Approve and execute are retired (suggest only): they answer 410 and write nothing.
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/remediation/proposals/[^/]+/approve$`), say: (m, e) => `Asked Landfall to approve a suggested fix${inIncident(m[1], e)}, which it does not do`, refused: true },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/remediation/proposals/[^/]+/execute$`), say: (m, e) => `Asked Landfall to run a suggested fix${inIncident(m[1], e)}, which it does not do`, refused: true },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/share(/invite)?$`), say: (m, e) => `Shared a war room${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/share/redeem$`), say: (m, e) => `Joined a war room by link${inIncident(m[1], e)}` },

  // --- war room: on-call ---
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/oncall/page$`), say: (m, e) => `Paged on-call${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/oncall/ack$`), say: (m, e) => `Acknowledged a page${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/oncall/resolve$`), say: (m, e) => `Resolved a page${inIncident(m[1], e)}` },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/oncall/schedule-resolution$`), say: () => 'Looked up who is on call' },
  { method: 'POST', path: new RegExp(`^/incidents/(${S})/oncall/channel/ensure$`), say: (m, e) => `Opened a chat channel${inIncident(m[1], e)}` },
  { method: '*', path: new RegExp(`^/incidents/(${S})/oncall/chat-bridge(/.+)?$`), say: (m, e) => `Changed the chat bridge${inIncident(m[1], e)}` },

  // --- organization: people and sign-in ---
  { method: 'POST', path: /^\/invitations$/, say: () => 'Invited someone to the organization' },
  { method: 'DELETE', path: /^\/invitations\/.+$/, say: () => 'Revoked an invitation' },
  { method: 'POST', path: /^\/invitations\/accept$/, say: () => 'Accepted an invitation' },
  { method: 'PUT', path: /^\/guest-join$/, say: () => 'Changed guest access' },
  { method: 'PUT', path: /^\/identity-provider$/, say: () => 'Saved the identity provider' },
  { method: 'DELETE', path: /^\/identity-provider$/, say: () => 'Removed the identity provider' },
  { method: 'POST', path: /^\/identity-provider\/activate$/, say: () => 'Activated the identity provider' },
  { method: 'POST', path: /^\/identity-provider\/disable$/, say: () => 'Disabled the identity provider' },
  { method: 'POST', path: /^\/identity-provider\/revalidate$/, say: () => 'Re-validated the identity provider' },
  { method: 'POST', path: /^\/identity-provider\/rotate-secret$/, say: () => 'Rotated the identity provider secret' },
  { method: 'POST', path: /^\/identity-provider\/test$/, say: () => 'Ran a test sign-in' },
  { method: 'POST', path: /^\/domains$/, say: () => 'Claimed an email domain' },
  { method: 'POST', path: /^\/domains\/.+\/verify$/, say: () => 'Checked an email domain' },
  { method: 'DELETE', path: /^\/domains\/.+$/, say: () => 'Removed an email domain' },
  { method: 'POST', path: /^\/scim\/enable$/, say: () => 'Turned on SCIM' },
  { method: 'POST', path: /^\/scim\/disable$/, say: () => 'Turned off SCIM' },
  { method: '*', path: /^\/scim\/groups$/, say: () => 'Changed a SCIM group mapping' },
  { method: 'PUT', path: /^\/sso$/, say: () => 'Saved the legacy SSO settings' },
  { method: 'PATCH', path: /^\/sso-policy$/, say: () => 'Changed the sign-in policy' },
  { method: 'POST', path: /^\/sessions\/revoke-all$/, say: () => 'Signed out every session' },

  // --- organization: settings ---
  { method: '*', path: /^\/maintenance-windows(\/.+)?$/, say: (_m, e) => maintenanceSentence(e) },
  { method: 'PATCH', path: /^\/admission-policy$/, say: () => 'Changed the admission gate' },
  { method: 'PATCH', path: /^\/governance-settings$/, say: () => 'Changed governance settings' },
  { method: 'PUT', path: /^\/agent-definition$/, say: () => "Changed Beacon's instructions" },
  { method: 'PUT', path: /^\/instructions$/, say: () => 'Changed the agent instructions' },
  { method: 'PUT', path: /^\/workflow-config$/, say: () => 'Changed the incident workflows' },
  { method: '*', path: /^\/slo(\/.+)?$/, say: () => 'Changed an SLO' },
  // An external monitor's periodic check-in (no session): routine traffic, not a change.
  { method: 'POST', path: /^\/heartbeats\/[^/]+\/ping$/, say: () => 'A heartbeat monitor checked in' },
  { method: '*', path: /^\/heartbeats(\/.+)?$/, say: () => 'Changed a heartbeat monitor' },
  { method: 'PATCH', path: /^\/improvements\/.+$/, say: () => 'Updated an improvement' },
  { method: '*', path: /^\/memory(\/.+)?$/, say: () => 'Changed the Company second brain' },
  { method: '*', path: /^\/architecture-map(\/.+)?$/, say: () => 'Changed the architecture map' },
  { method: 'POST', path: /^\/architecture\/mapping-passes$/, say: () => 'Started an architecture mapping pass' },
  { method: 'POST', path: /^\/billing\/webhook$/, say: () => 'Received a billing notification' },
  { method: '*', path: /^\/billing(\/.+)?$/, say: () => 'Changed billing' },
  { method: '*', path: /^\/vendor-status(\/.+)?$/, say: () => 'Changed vendor status watching' },

  // --- organization: integrations and triggers ---
  { method: 'POST', path: /^\/integrations\/[^/]+\/configure$/, say: () => 'Configured an integration' },
  { method: 'POST', path: /^\/integrations\/[^/]+\/connections$/, say: () => 'Connected an integration' },
  { method: 'DELETE', path: /^\/integrations\/[^/]+\/connections\/.+$/, say: () => 'Removed an integration connection' },
  { method: 'PATCH', path: /^\/integrations\/[^/]+\/connections\/.+$/, say: () => 'Changed an integration connection' },
  { method: 'POST', path: /^\/integrations\/[^/]+\/health-check$/, say: () => 'Checked an integration' },
  { method: '*', path: /^\/integrations\/aws\/.+$/, say: () => 'Changed the AWS connection' },
  { method: '*', path: /^\/integrations\/.+$/, say: () => 'Changed an integration' },
  { method: '*', path: /^\/buzz(\/.+)?$/, say: () => 'Changed the Buzz connection' },
  { method: 'POST', path: /^\/marketplace\/[^/]+\/install$/, say: () => 'Turned on a data source for investigations' },
  { method: 'POST', path: /^\/marketplace\/[^/]+\/uninstall$/, say: () => 'Turned off a data source for investigations' },
  { method: 'POST', path: /^\/triggers\/ingest-token$/, say: () => 'Issued an alert ingest token' },
  { method: 'POST', path: /^\/triggers\/[a-z-]+-secret$/, say: () => 'Issued a webhook secret' },
  { method: 'POST', path: /^\/triggers(\/.+)?$/, say: () => 'Changed alert triggers' },

  // --- on-call ---
  { method: '*', path: /^\/oncall\/native\/routing(\/.+)?$/, say: () => 'Changed on-call routing rules' },
  { method: '*', path: /^\/oncall\/native\/policies(\/.+)?$/, say: () => 'Changed an escalation policy' },
  { method: '*', path: /^\/oncall\/native\/schedules\/[^/]+\/overrides(\/.+)?$/, say: () => 'Changed an on-call override' },
  { method: '*', path: /^\/oncall\/native\/schedules(\/.+)?$/, say: () => 'Changed an on-call schedule' },
  { method: 'PUT', path: /^\/oncall\/native\/source$/, say: () => 'Changed where on-call comes from' },
  { method: '*', path: /^\/oncall(\/.+)?$/, say: () => 'Changed on-call settings' },

  // --- practice and demo ---
  { method: 'POST', path: /^\/practice\/runs$/, say: () => 'Started a demo' },
  { method: 'POST', path: /^\/practice\/runs\/.+$/, say: () => 'Changed a demo' },
  { method: 'POST', path: /^\/demo\/.+$/, say: () => 'Used the guided demo' },

  // --- the signed-in person ---
  { method: 'PATCH', path: /^\/me$/, say: () => 'Updated their profile' },
  { method: 'POST', path: /^\/me\/api-keys$/, say: () => 'Created an API key' },
  { method: 'DELETE', path: /^\/me\/api-keys\/.+$/, say: () => 'Revoked an API key' },
  { method: 'DELETE', path: /^\/me\/assistants\/.+$/, say: () => 'Revoked a connected assistant' },
  { method: 'PUT', path: /^\/me\/contact$/, say: () => 'Saved their on-call contact details' },
  { method: 'POST', path: /^\/me\/contact\/skip$/, say: () => 'Skipped their on-call contact details' },

  // --- sign-in and sessions (no organization in the path) ---
  { method: 'POST', path: /^\/auth\/login$/, say: () => 'Signed in' },
  { method: 'POST', path: /^\/auth\/register$/, say: () => 'Created an account' },
  { method: 'POST', path: /^\/auth\/switch-organization$/, say: () => 'Switched organization' },
  { method: 'POST', path: /^\/auth\/(session|cli|edge)-refresh$/, say: () => 'Refreshed a session' },
  { method: 'POST', path: /^\/auth\/(cli|edge)-logout$/, say: () => 'Signed out of an app' },
  { method: 'POST', path: /^\/auth\/session-revoke$/, say: () => 'Ended a session' },
  { method: 'POST', path: /^\/auth\/cli-handoff(\/poll)?$/, say: () => HANDOFF_SENTENCE },
  { method: 'POST', path: /^\/auth\/password-reset(\/confirm)?$/, say: () => 'Reset a password' },
  { method: 'POST', path: /^\/auth\/verify-email(\/resend)?$/, say: () => 'Verified an email address' },
  { method: 'POST', path: /^\/mcp\/authorize\/decision$/, say: () => "Decided on an assistant's access request" },
  { method: 'POST', path: /^\/j\/[^/]+\/redeem$/, say: () => 'Joined a war room by link' },
  { method: 'POST', path: /^\/onboarding\/organizations$/, say: () => 'Created an organization' },

  // --- cluster agents and inbound alerts ---
  { method: 'POST', path: /^\/agents\/v1\/register$/, say: () => 'Registered a cluster agent' },
  { method: 'POST', path: /^\/agents\/v1\/deregister$/, say: () => 'Removed a cluster agent' },
  { method: 'POST', path: /^\/agents\/v1\/(heartbeat|poll)$/, say: () => 'A cluster agent checked in' },
  { method: 'POST', path: /^\/agents\/v1\/.+$/, say: () => 'A cluster agent reported back' },
  { method: 'POST', path: /^\/widget-data$/, say: () => 'Refreshed widget data' },
];

function maintenanceSentence(entry: AuditLogEntry): string {
  const method = (entry.action ?? '').toUpperCase();
  if (method === 'POST') return 'Created a maintenance window';
  if (method === 'DELETE') return 'Deleted a maintenance window';
  return 'Changed a maintenance window';
}

const SOURCE_LABELS: Record<string, string> = {
  aws: 'AWS',
  cloudwatch: 'CloudWatch',
  datadog: 'Datadog',
  github: 'GitHub',
  coralogix: 'Coralogix',
  grafana: 'Grafana',
  prometheus: 'Prometheus',
  pagerduty: 'PagerDuty',
  opsgenie: 'Opsgenie',
  kubernetes: 'Kubernetes',
  mysql: 'MySQL',
  loki: 'Loki',
  opensearch: 'OpenSearch',
  slack: 'Slack',
  jira: 'Jira',
};

/** "cloudwatch" becomes "CloudWatch"; an unknown source is capitalised as it is. */
export function sourceLabel(source: string): string {
  const key = source.toLowerCase();
  if (SOURCE_LABELS[key]) return SOURCE_LABELS[key];
  return source.charAt(0).toUpperCase() + source.slice(1);
}

/** Explicit (non-HTTP) actions with a fixed sentence. */
const ACTION_SENTENCES: Readonly<Record<string, string>> = {
  'audit.exported': 'Exported the audit log',
  'audit.read': 'Opened the audit log',
  'invitation.sent': 'Sent an invitation',
  'invitation.revoked': 'Revoked an invitation',
  'invitation.accepted': 'Accepted an invitation',
  'org.member.invited': 'Invited someone to the organization',
  'org.created': 'Created the organization',
  'sso.configured': 'Saved the legacy SSO settings',
  'tenant_idp.configured': 'Saved the identity provider',
  'tenant_idp.activated': 'Activated the identity provider',
  'tenant_idp.disabled': 'Disabled the identity provider',
  'tenant_idp.deleted': 'Removed the identity provider',
  'tenant_idp.revalidated': 'Re-validated the identity provider',
  'tenant_idp.secret_rotated': 'Rotated the identity provider secret',
  'tenant_idp.policy_changed': 'Changed the sign-in policy',
  'tenant_domain.claimed': 'Claimed an email domain',
  'tenant_domain.verified': 'Verified an email domain',
  'tenant_domain.revoked': 'Removed an email domain',
  'scim.enabled': 'Turned on SCIM',
  'scim.disabled': 'Turned off SCIM',
  'scim.provisioned': 'SCIM added a person',
  'scim.updated': 'SCIM updated a person',
  'scim.deprovisioned': 'SCIM removed a person',
  'scim.group_role_mapping.set': 'Set a SCIM group mapping',
  'scim.group_role_mapping.removed': 'Removed a SCIM group mapping',
  'maintenance_window.created': 'Created a maintenance window',
  'maintenance_window.updated': 'Changed a maintenance window',
  'maintenance_window.deleted': 'Deleted a maintenance window',
  'governance.settings.changed': 'Changed governance settings',
  'member.contact.viewed': "Viewed someone's on-call contact details",
  'member.contact.updated': 'Saved on-call contact details',
  'memory.vault.exported': 'Downloaded the Company second brain',
  'integration.connected': 'Connected an integration',
  'widget.data.fetch': 'Refreshed widget data',
  'mcp.session.established': 'An assistant connected',
  'mcp.tool.call': 'An assistant used a tool',
  'mcp.grant.revoked': "Revoked an assistant's access",
  'oncall.source.changed': 'Changed where on-call comes from',
  'oncall.override.created': 'Added an on-call override',
  'oncall.layers.replaced': 'Changed an on-call schedule',
  'practice.run.started': 'Started a demo',
  'practice.run.ended': 'Ended a demo',
  'practice.hint.opened': 'Opened a demo hint',
  'github.incident.created': 'GitHub opened an incident',
  'pagerduty.incident.created': 'PagerDuty opened an incident',
  'trigger.ingested': 'Received an alert',
  'trigger.rejected': 'Turned away an alert',
  'trigger.suppressed': 'Silenced an alert during a maintenance window',
  'edge.intent.declared': 'Declared what an agent is working on',
  'heartbeat.ping.rejected': 'Turned away a heartbeat ping',
};

/** "selfmon.gap.detected" becomes "Selfmon gap detected". */
export function humanizeAction(action: string): string {
  const text = action.replace(/[._]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Unknown action';
}

/** The request path with ids shortened, for the fallback sentence and the tooltip. */
function tidyPath(targetId: string | undefined): string {
  const path = auditPathOf(targetId);
  return path
    .split('/')
    .map((seg) => (UUID.test(seg) ? ':id' : seg))
    .join('/');
}

/**
 * The first word of a sentence, in the base form "Tried to ..." needs. Only the
 * verbs the sentences above open with; a sentence that opens with anything else
 * (a subject, "A cluster agent checked in") is prefixed "Refused: " instead,
 * so a verb added later is never mangled by a guess.
 */
const BASE_VERB: Readonly<Record<string, string>> = {
  Accepted: 'accept',
  Acknowledged: 'acknowledge',
  Activated: 'activate',
  Added: 'add',
  Admitted: 'admit',
  Approved: 'approve',
  Attached: 'attach',
  Brought: 'bring',
  Changed: 'change',
  Checked: 'check',
  Claimed: 'claim',
  Configured: 'configure',
  Connected: 'connect',
  Created: 'create',
  Decided: 'decide',
  Declared: 'declare',
  Deleted: 'delete',
  Disabled: 'disable',
  Dismissed: 'dismiss',
  Downloaded: 'download',
  Drafted: 'draft',
  Ended: 'end',
  Exported: 'export',
  Invited: 'invite',
  Issued: 'issue',
  Joined: 'join',
  Kept: 'keep',
  Left: 'leave',
  Looked: 'look',
  Mapped: 'map',
  Opened: 'open',
  Overrode: 'override',
  Paged: 'page',
  Ran: 'run',
  Read: 'read',
  Received: 'receive',
  Recorded: 'record',
  Refreshed: 'refresh',
  Registered: 'register',
  Removed: 'remove',
  Reset: 'reset',
  Resolved: 'resolve',
  Revoked: 'revoke',
  Reviewed: 'review',
  Rotated: 'rotate',
  Ruled: 'rule',
  Saved: 'save',
  Sent: 'send',
  Set: 'set',
  Shared: 'share',
  Signed: 'sign',
  Silenced: 'silence',
  Skipped: 'skip',
  Started: 'start',
  Stopped: 'stop',
  Suggested: 'suggest',
  Switched: 'switch',
  Took: 'take',
  Tightened: 'tighten',
  Turned: 'turn',
  Updated: 'update',
  Used: 'use',
  Verified: 'verify',
  Viewed: 'view',
  Voted: 'vote',
  Withdrew: 'withdraw',
  Wrote: 'write',
  're-validated': 're-validate',
  'Re-validated': 're-validate',
};

/**
 * What an entry that did not go through says: "Deleted a maintenance window"
 * becomes "Tried to delete a maintenance window". The interceptor records every
 * thrown error (a refusal, a conflict, a bad request) as `denied`, so this
 * covers all of them without claiming a reason.
 */
export function attemptedSentence(sentence: string): string {
  const space = sentence.indexOf(' ');
  const first = space === -1 ? sentence : sentence.slice(0, space);
  const base = BASE_VERB[first];
  if (!base) return `Refused: ${sentence}`;
  return `Tried to ${base}${space === -1 ? '' : sentence.slice(space)}`;
}

/**
 * Explicit entries that ARE the refusal, written by the service that turned the
 * request away. Their sentences already say so, and "Tried to turn away" would
 * be wrong: Landfall did turn it away.
 */
const REFUSAL_ACTIONS: ReadonlySet<string> = new Set(['trigger.rejected', 'heartbeat.ping.rejected']);

/** The sentence for what the entry was for, and whether a denied outcome should turn it into an attempt. */
function sentenceFor(entry: AuditLogEntry): { text: string; claimsAction: boolean } {
  const action = entry.action ?? '';
  const method = action.toUpperCase();

  if (action === 'signal.invoke') {
    const target = entry.targetId ?? '';
    const colon = target.indexOf(':');
    if (colon > 0) return { text: `Read ${sourceLabel(target.slice(0, colon))} (${target.slice(colon + 1)})`, claimsAction: true };
    const src = entry.metadata?.source;
    const op = entry.metadata?.operation;
    if (typeof src === 'string' && typeof op === 'string') return { text: `Read ${sourceLabel(src)} (${op})`, claimsAction: true };
    return { text: 'Read a connected source', claimsAction: true };
  }

  if (HTTP_METHODS.has(method)) {
    // An alert posted to a provider's public address has no `/o/<slug>` prefix,
    // which is what tells it from an organization's own trigger settings.
    if (method === 'POST' && /^\/triggers(\/|$)/.test(rawPathOf(entry.targetId))) return { text: 'Received an alert', claimsAction: true };
    const path = auditPathOf(entry.targetId);
    for (const rule of RULES) {
      if (rule.method !== '*' && rule.method !== method) continue;
      const m = rule.path.exec(path);
      if (m) return { text: rule.say(m, entry), claimsAction: !rule.refused };
    }
    return { text: `${method} ${tidyPath(entry.targetId) || '(no path)'}`, claimsAction: false };
  }

  // The service's own row for a handoff names the app when the app said which (`metadata.client`).
  if (action === 'auth.cli_handoff') {
    return { text: entry.metadata?.client === 'edge' ? HANDOFF_EDGE_SENTENCE : HANDOFF_SENTENCE, claimsAction: true };
  }

  const fixed = ACTION_SENTENCES[action];
  if (fixed) return { text: fixed, claimsAction: !REFUSAL_ACTIONS.has(action) };
  return { text: humanizeAction(action), claimsAction: false };
}

/**
 * One sentence for what the entry records, in the past tense and without a
 * person in it (the Who column names them). Known requests and actions get
 * words; an unknown request reads "METHOD /tidy/path". An entry the server
 * refused or failed (`outcome: 'denied'`) reads as an attempt, never as done.
 */
export function describeAuditEntry(entry: AuditLogEntry): string {
  const { text, claimsAction } = sentenceFor(entry);
  return claimsAction && entry.outcome === 'denied' ? attemptedSentence(text) : text;
}

/** The exact method and path or action, for a tooltip beside the sentence. */
export function auditRawLabel(entry: AuditLogEntry): string {
  const action = entry.action ?? '';
  if (HTTP_METHODS.has(action.toUpperCase())) return `${action.toUpperCase()} ${auditPathOf(entry.targetId) || '(no path)'}`;
  const target = [entry.targetType, entry.targetId].filter(Boolean).join(' ');
  return target ? `${action} ${target}` : action;
}

/**
 * Who did it, as a person would say it. A display name when the server found
 * one; otherwise a role word. A raw id is never shown.
 */
export function whoLabel(entry: AuditLogEntry): string {
  const name = entry.actorDisplayName?.trim();
  const isAgent = entry.actorType === 'agent';
  if (name) return isAgent ? `${name} (agent)` : name;
  if (isAgent) return 'An agent';
  if (entry.actorType === 'system') return 'Landfall';
  if (!entry.actorId || entry.actorId === 'anonymous') return 'Someone not signed in';
  return 'Someone';
}

/**
 * "Just now", "5 min ago", "3 h ago", "2 d ago", then the date. The full date
 * and time belong in a tooltip beside it. Empty for a missing or unreadable time.
 */
export function relativeWhen(iso: string | undefined, nowMs: number = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = nowMs - t;
  if (diff < 60_000) return 'Just now';
  const min = Math.floor(diff / 60_000);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} d ago`;
  return new Date(t).toLocaleDateString();
}
