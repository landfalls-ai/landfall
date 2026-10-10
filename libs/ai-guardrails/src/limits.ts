// limits.ts: every AI spend limit, its starting value, and how an environment becomes one.
//
// The defaults here are STARTING VALUES. They were chosen to stop abuse, not to fit measured use: when
// they were written there was no per-organization usage data (the ledger this lib belongs to is what
// will produce it). Adjust them after a week of real data. The same numbers are the defaults of the
// Terraform module deploy/aws/modules/ai_guardrails, so an absent parameter and a parameter holding its
// default behave identically.

export interface AiLimits {
  /** The global kill switch. false stops every model call and nothing else. */
  enabled: boolean;
  /**
   * Accounts created at or after this instant must have a verified email before a model call is made on
   * their behalf. Accounts created earlier are grandfathered. null means the rule is off.
   */
  requireVerifiedEmailSince: Date | null;

  // Per organization, rolling 24 hours.
  diagnosisRunsPerOrgPerDay: number;
  chatRepliesPerOrgPerDay: number;
  learningPassesPerOrgPerDay: number;
  architectureIngestsPerOrgPerDay: number;
  embeddingCallsPerOrgPerDay: number;
  incidentsPerOrgPerDay: number;
  widgetBuildsPerOrgPerDay: number;
  invitesPerOrgPerDay: number;

  // Per incident.
  diagnosisRunsPerIncident: number;
  diagnosisCooldownSeconds: number;

  /**
   * Model-calling runs (investigations, chat replies, learning passes, architecture reads; not embeddings)
   * across EVERY organization in a rolling 24 hours. The bound on total spend that does not grow with the
   * number of organizations: without it the worst case is (organizations) x (the per-organization caps).
   */
  globalAiCallsPerDay: number;

  // Per organization, in total.
  artifactsMaxPerOrg: number;
  artifactsMaxBytesPerOrg: number;

  // Per user.
  orgsPerUser: number;

  // Per agent run.
  agentMaxModelCalls: number;
  agentMaxToolCalls: number;
  /** The most input tokens one model call may carry. A call projected above it is cancelled. */
  agentMaxInputTokens: number;

  // The shared Bedrock requests per minute.
  bedrockRpmBudget: number;
  bedrockOrgRpmMax: number;
  bedrockRpmMaxWaitMs: number;

  // Registration.
  signupPerIpPerDay: number;
  signupPerEmailPerHour: number;
  /** Extra domains refused at registration, lowercase, on top of the built-in disposable list. */
  signupBlockedEmailDomains: string[];
}

export const DEFAULT_AI_LIMITS: Readonly<AiLimits> = Object.freeze({
  enabled: true,
  requireVerifiedEmailSince: null,
  diagnosisRunsPerOrgPerDay: 20,
  chatRepliesPerOrgPerDay: 200,
  learningPassesPerOrgPerDay: 10,
  architectureIngestsPerOrgPerDay: 10,
  embeddingCallsPerOrgPerDay: 2000,
  incidentsPerOrgPerDay: 10,
  widgetBuildsPerOrgPerDay: 100,
  invitesPerOrgPerDay: 20,
  globalAiCallsPerDay: 200,
  diagnosisRunsPerIncident: 3,
  diagnosisCooldownSeconds: 120,
  artifactsMaxPerOrg: 200,
  artifactsMaxBytesPerOrg: 500 * 1024 * 1024,
  orgsPerUser: 2,
  // Lowered from 40 / 120,000 (review S7): typical investigations take 10 to 20 cycles, and the worst case
  // of a run is (model calls) x (input tokens per call), so 25 x 60,000 is a bounded 1.5M input tokens.
  // See the worst case arithmetic in docs/runbooks/ai-guardrails.md.
  agentMaxModelCalls: 25,
  agentMaxToolCalls: 60,
  agentMaxInputTokens: 60_000,
  // The shared Haiku 4.5 quota was about 10 requests a minute on 2026-10-04. 8 leaves headroom for the
  // embedding client and for the retries the SDK makes on its own.
  bedrockRpmBudget: 8,
  bedrockOrgRpmMax: 6,
  // Longer than one 60 second window, so a single full window is always waited out (review M2).
  bedrockRpmMaxWaitMs: 70_000,
  signupPerIpPerDay: 20,
  signupPerEmailPerHour: 5,
  signupBlockedEmailDomains: [],
});

type Env = Record<string, string | undefined>;

/**
 * The two settings where 0 is a meaningful value: a cooldown of 0 seconds is "no cooldown" and a wait of
 * 0 ms is "do not wait for a free slot". Every other setting is a CAP, and for a cap 0 is not accepted:
 * it is ambiguous (off, or block everything) and a typo is the likeliest way to get it. To stop AI use
 * the explicit switches (AI_ENABLED, the per-organization flag), never a zero cap.
 */
const ZERO_IS_VALID: ReadonlySet<string> = new Set(['AI_DIAGNOSIS_COOLDOWN_SECONDS', 'AI_BEDROCK_RPM_MAX_WAIT_MS']);

/** A whole number of at least `min` (1 for a cap). Anything else (unset, empty, a typo, a negative, a
 * fraction, a zero cap) is the default: a typo must never turn a cap into "unlimited" or into a zero. */
function wholeNumber(raw: string | undefined, fallback: number, min = 1): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!/^\d{1,15}$/.test(trimmed)) return fallback;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= min ? n : fallback;
}

/** Only an explicit "false", "0", "off" or "no" turns the kill switch on. A typo leaves AI running,
 * because an outage nobody asked for is worse than a switch that did not flip, and the operator sees
 * the switch did not flip. */
function switchValue(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const v = raw.trim().toLowerCase();
  if (v === '') return fallback;
  if (['false', '0', 'off', 'no'].includes(v)) return false;
  if (['true', '1', 'on', 'yes'].includes(v)) return true;
  return fallback;
}

function instant(raw: string | undefined): Date | null {
  if (!raw || !raw.trim()) return null;
  const t = Date.parse(raw.trim());
  return Number.isNaN(t) ? null : new Date(t);
}

function domainList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
}

/** Reads the limits from environment variables. Pure: it reads only the object it is given. */
export function parseAiLimits(env: Env): AiLimits {
  const d = DEFAULT_AI_LIMITS;
  return {
    enabled: switchValue(env['AI_ENABLED'], d.enabled),
    requireVerifiedEmailSince: instant(env['AI_REQUIRE_VERIFIED_EMAIL_SINCE']),
    diagnosisRunsPerOrgPerDay: wholeNumber(env['AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY'], d.diagnosisRunsPerOrgPerDay),
    chatRepliesPerOrgPerDay: wholeNumber(env['AI_CHAT_REPLIES_PER_ORG_PER_DAY'], d.chatRepliesPerOrgPerDay),
    learningPassesPerOrgPerDay: wholeNumber(env['AI_LEARNING_PASSES_PER_ORG_PER_DAY'], d.learningPassesPerOrgPerDay),
    architectureIngestsPerOrgPerDay: wholeNumber(env['AI_ARCH_INGESTS_PER_ORG_PER_DAY'], d.architectureIngestsPerOrgPerDay),
    embeddingCallsPerOrgPerDay: wholeNumber(env['AI_EMBEDDING_CALLS_PER_ORG_PER_DAY'], d.embeddingCallsPerOrgPerDay),
    incidentsPerOrgPerDay: wholeNumber(env['AI_INCIDENTS_PER_ORG_PER_DAY'], d.incidentsPerOrgPerDay),
    widgetBuildsPerOrgPerDay: wholeNumber(env['WIDGET_BUILDS_PER_ORG_PER_DAY'], d.widgetBuildsPerOrgPerDay),
    invitesPerOrgPerDay: wholeNumber(env['INVITES_MAX_PER_ORG_PER_DAY'], d.invitesPerOrgPerDay),
    globalAiCallsPerDay: wholeNumber(env['AI_GLOBAL_CALLS_PER_DAY'], d.globalAiCallsPerDay),
    diagnosisRunsPerIncident: wholeNumber(env['AI_DIAGNOSIS_RUNS_PER_INCIDENT'], d.diagnosisRunsPerIncident),
    diagnosisCooldownSeconds: wholeNumber(env['AI_DIAGNOSIS_COOLDOWN_SECONDS'], d.diagnosisCooldownSeconds, 0),
    artifactsMaxPerOrg: wholeNumber(env['ARTIFACTS_MAX_PER_ORG'], d.artifactsMaxPerOrg),
    artifactsMaxBytesPerOrg: wholeNumber(env['ARTIFACTS_MAX_BYTES_PER_ORG'], d.artifactsMaxBytesPerOrg),
    orgsPerUser: wholeNumber(env['ORGS_MAX_PER_USER'], d.orgsPerUser),
    agentMaxModelCalls: wholeNumber(env['AI_AGENT_MAX_MODEL_CALLS'], d.agentMaxModelCalls),
    agentMaxToolCalls: wholeNumber(env['AI_AGENT_MAX_TOOL_CALLS'], d.agentMaxToolCalls),
    agentMaxInputTokens: wholeNumber(env['AI_AGENT_MAX_INPUT_TOKENS'], d.agentMaxInputTokens),
    bedrockRpmBudget: wholeNumber(env['AI_BEDROCK_RPM_BUDGET'], d.bedrockRpmBudget),
    bedrockOrgRpmMax: wholeNumber(env['AI_BEDROCK_ORG_RPM_MAX'], d.bedrockOrgRpmMax),
    bedrockRpmMaxWaitMs: wholeNumber(env['AI_BEDROCK_RPM_MAX_WAIT_MS'], d.bedrockRpmMaxWaitMs, 0),
    signupPerIpPerDay: wholeNumber(env['SIGNUP_MAX_PER_IP_PER_DAY'], d.signupPerIpPerDay),
    signupPerEmailPerHour: wholeNumber(env['SIGNUP_MAX_PER_EMAIL_PER_HOUR'], d.signupPerEmailPerHour),
    signupBlockedEmailDomains: domainList(env['SIGNUP_BLOCKED_EMAIL_DOMAINS']),
  };
}

/** Every environment variable `parseAiLimits` reads. The config schema lists the same keys. */
export const AI_LIMIT_ENV_KEYS: readonly string[] = Object.freeze([
  'AI_ENABLED',
  'AI_REQUIRE_VERIFIED_EMAIL_SINCE',
  'AI_DIAGNOSIS_RUNS_PER_ORG_PER_DAY',
  'AI_CHAT_REPLIES_PER_ORG_PER_DAY',
  'AI_LEARNING_PASSES_PER_ORG_PER_DAY',
  'AI_ARCH_INGESTS_PER_ORG_PER_DAY',
  'AI_EMBEDDING_CALLS_PER_ORG_PER_DAY',
  'AI_INCIDENTS_PER_ORG_PER_DAY',
  'WIDGET_BUILDS_PER_ORG_PER_DAY',
  'INVITES_MAX_PER_ORG_PER_DAY',
  'AI_GLOBAL_CALLS_PER_DAY',
  'AI_DIAGNOSIS_RUNS_PER_INCIDENT',
  'AI_DIAGNOSIS_COOLDOWN_SECONDS',
  'ARTIFACTS_MAX_PER_ORG',
  'ARTIFACTS_MAX_BYTES_PER_ORG',
  'ORGS_MAX_PER_USER',
  'AI_AGENT_MAX_MODEL_CALLS',
  'AI_AGENT_MAX_TOOL_CALLS',
  'AI_AGENT_MAX_INPUT_TOKENS',
  'AI_BEDROCK_RPM_BUDGET',
  'AI_BEDROCK_ORG_RPM_MAX',
  'AI_BEDROCK_RPM_MAX_WAIT_MS',
  'SIGNUP_MAX_PER_IP_PER_DAY',
  'SIGNUP_MAX_PER_EMAIL_PER_HOUR',
  'SIGNUP_BLOCKED_EMAIL_DOMAINS',
]);

/**
 * The variables that were SET but could not be read, so the default was used instead. A typo is never
 * allowed to crash the process (an SSM typo would crash-loop production), so it falls back to the safe
 * default; this is how the operator finds out. The host logs the result once at startup.
 */
export function aiLimitProblems(env: Env): string[] {
  const problems: string[] = [];
  for (const key of AI_LIMIT_ENV_KEYS) {
    const raw = env[key];
    if (raw === undefined || raw.trim() === '') continue;
    if (key === 'AI_ENABLED') {
      if (!['false', '0', 'off', 'no', 'true', '1', 'on', 'yes'].includes(raw.trim().toLowerCase())) problems.push(`${key}=${JSON.stringify(raw)}`);
    } else if (key === 'AI_REQUIRE_VERIFIED_EMAIL_SINCE') {
      if (instant(raw) === null) problems.push(`${key}=${JSON.stringify(raw)}`);
    } else if (key === 'SIGNUP_BLOCKED_EMAIL_DOMAINS') {
      const entries = raw.split(',').map((s) => s.trim()).filter(Boolean);
      if (domainList(raw).length !== entries.length) problems.push(`${key}=${JSON.stringify(raw)}`);
    } else if (wholeNumber(raw, -1, ZERO_IS_VALID.has(key) ? 0 : 1) === -1) {
      problems.push(`${key}=${JSON.stringify(raw)}`);
    }
  }
  return problems;
}
