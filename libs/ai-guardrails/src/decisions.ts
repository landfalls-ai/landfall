// decisions.ts: the pure part of "may this organization make this model call". Given the limits and
// the counts the caller read from the database, it says yes or says no and why. It reads nothing and
// writes nothing, so every refusal path is unit-testable without a database.
//
// The message of a refusal is the text a person sees (in an HTTP error body, or in the room), so it
// says what was refused and what they can do, in plain words.
import type { AiLimits } from './limits';

export type AiCallKind = 'diagnosis' | 'chat' | 'learning' | 'architecture_ingest' | 'embedding';

export const AI_CALL_KINDS: readonly AiCallKind[] = ['diagnosis', 'chat', 'learning', 'architecture_ingest', 'embedding'];

export type RefusalCode =
  | 'ai_disabled'
  | 'org_ai_disabled'
  | 'email_not_verified'
  | 'org_daily_cap'
  | 'incident_run_cap'
  | 'incident_cooldown'
  | 'limit_reached'
  | 'global_daily_cap'
  | 'guard_unavailable';

export interface Refusal {
  ok: false;
  code: RefusalCode;
  /** The HTTP status a request-shaped caller should answer with. */
  status: 403 | 429 | 503;
  /** What a person reads. No jargon, no dashes used as punctuation. */
  message: string;
  /** Seconds after which retrying can succeed, when that is knowable. */
  retryAfterSeconds?: number;
}

export type Decision = { ok: true } | Refusal;

/** Just enough of a user to apply the verified-email rule. */
export interface UserVerification {
  createdAt: Date;
  emailVerified: boolean;
}

export interface DecideInput {
  limits: AiLimits;
  kind: AiCallKind;
  now: Date;
  /** The organization has the per-organization AI switch off. */
  orgAiDisabled: boolean;
  /** The organization's owner. Checked so webhook-launched and background calls are covered too. */
  owner: UserVerification | null;
  /** The person on whose behalf the call is made, when there is one. */
  actor: UserVerification | null;
  /** This organization's calls of this kind in the rolling 24 hours, including any already reserved. */
  orgCallsLast24h: number;
  /** When the oldest of those calls was made, so a refusal can say when room frees up. */
  oldestCallInWindowAt?: Date | null;
  /** For a diagnosis: the runs this incident has had, and when the latest one started. */
  incidentRuns?: number;
  lastIncidentRunAt?: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The daily cap for a kind of call. */
export function dailyCap(limits: AiLimits, kind: AiCallKind): number {
  switch (kind) {
    case 'diagnosis':
      return limits.diagnosisRunsPerOrgPerDay;
    case 'chat':
      return limits.chatRepliesPerOrgPerDay;
    case 'learning':
      return limits.learningPassesPerOrgPerDay;
    case 'architecture_ingest':
      return limits.architectureIngestsPerOrgPerDay;
    case 'embedding':
      return limits.embeddingCallsPerOrgPerDay;
  }
}

const NOUN: Record<AiCallKind, string> = {
  diagnosis: 'investigations',
  chat: 'chat replies from Beacon',
  learning: 'incident memory learning passes',
  architecture_ingest: 'architecture document reads',
  embedding: 'memory lookups',
};

/** True when this user must have a verified email before AI is used on their behalf. */
export function needsVerifiedEmail(limits: AiLimits, user: UserVerification | null): boolean {
  if (!limits.requireVerifiedEmailSince || !user) return false;
  return user.createdAt.getTime() >= limits.requireVerifiedEmailSince.getTime() && !user.emailVerified;
}

/** Applies every guardrail in order and returns the first that refuses. */
export function decideModelCall(input: DecideInput): Decision {
  const { limits, kind, now } = input;

  if (!limits.enabled) {
    return {
      ok: false,
      code: 'ai_disabled',
      status: 503,
      message:
        'AI features are paused for everyone right now. Incidents still open and the room still works. Try again later.',
    };
  }

  if (input.orgAiDisabled) {
    return {
      ok: false,
      code: 'org_ai_disabled',
      status: 403,
      message: 'AI is turned off for this organization. Contact Landfall to turn it back on.',
    };
  }

  if (needsVerifiedEmail(limits, input.owner) || needsVerifiedEmail(limits, input.actor)) {
    return {
      ok: false,
      code: 'email_not_verified',
      status: 403,
      message:
        'Confirm your email address to use AI in your incidents. We sent you a link when you registered, and you can ask for another one from the sign in page.',
    };
  }

  const cap = dailyCap(limits, kind);
  if (input.orgCallsLast24h >= cap) {
    const oldest = input.oldestCallInWindowAt;
    const retryAfterSeconds = oldest
      ? Math.max(60, Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / 1000))
      : undefined;
    return {
      ok: false,
      code: 'org_daily_cap',
      status: 429,
      message: `This organization has used its limit of ${cap} ${NOUN[kind]} in the last 24 hours. Room frees up gradually, so try again in a while.`,
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    };
  }

  if (kind === 'diagnosis') {
    const runs = input.incidentRuns ?? 0;
    if (runs >= limits.diagnosisRunsPerIncident) {
      return {
        ok: false,
        code: 'incident_run_cap',
        status: 429,
        message: `This incident has used its limit of ${limits.diagnosisRunsPerIncident} investigations. Open a new incident, or ask a person to take it from here.`,
      };
    }
    const last = input.lastIncidentRunAt;
    if (last && limits.diagnosisCooldownSeconds > 0) {
      const waitMs = last.getTime() + limits.diagnosisCooldownSeconds * 1000 - now.getTime();
      if (waitMs > 0) {
        const seconds = Math.ceil(waitMs / 1000);
        return {
          ok: false,
          code: 'incident_cooldown',
          status: 429,
          message: `An investigation ran on this incident a moment ago. Wait ${seconds} seconds before starting another.`,
          retryAfterSeconds: seconds,
        };
      }
    }
  }

  return { ok: true };
}

/**
 * A cap that the caller counts itself (incidents, invitations, artifacts, organizations).
 *
 * `permanent` is for a limit that does not free up by waiting (organizations per person): its message
 * must not say "try again later", which would send someone back to retry a request that can never succeed
 * (review S3 of PR #2354). A rolling window does free up, so it keeps the retry wording.
 */
export function decideCountCap(args: {
  used: number;
  cap: number;
  what: string;
  per: string;
  permanent?: boolean;
}): Decision {
  if (args.used < args.cap) return { ok: true };
  return {
    ok: false,
    code: 'limit_reached',
    status: 429,
    message: args.permanent
      ? `This is a limit, not a delay: ${args.cap} ${args.what} ${args.per} is the most there can be. Contact Landfall if you need more.`
      : `The limit of ${args.cap} ${args.what} ${args.per} has been reached. It frees up gradually, so try again later, or contact Landfall if you need more.`,
    // A rolling window frees a slot within its length; one minute is a safe, honest floor to retry after.
    ...(args.permanent ? {} : { retryAfterSeconds: 60 }),
  };
}

/** The whole platform has used its model-calling budget for the day. */
export function globalDailyCapRefusal(cap: number): Refusal {
  return {
    ok: false,
    code: 'global_daily_cap',
    status: 503,
    message: `AI is at its daily capacity for everyone (${cap} runs in 24 hours). Incidents still open and the room still works. Try again later.`,
    retryAfterSeconds: 3600,
  };
}

/**
 * The limits could not be checked (the database behind the ledger failed). Used ONLY for the kinds of call
 * that have a fallback, so refusing them costs nothing: a learning pass falls back to the findings as
 * stated and an architecture read is marked not read. Investigations and chat replies fail OPEN instead.
 */
export function guardUnavailableRefusal(): Refusal {
  return {
    ok: false,
    code: 'guard_unavailable',
    status: 503,
    message: 'AI limits could not be checked right now, so this was skipped. Try again later.',
    retryAfterSeconds: 60,
  };
}
