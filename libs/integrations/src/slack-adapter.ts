// slack-adapter.ts — the Slack integration (feature 018c + 028). The feature-028
// `chat` OPERATIONS now use the OFFICIAL `@slack/web-api` `WebClient` (research D3):
// `users.lookupByEmail` (PagerDuty responder → Slack user match),
// `conversations.create` (the dedicated channel), and `chat.postMessage` /
// `chat.update` (post + in-place mirror refresh). The bot token is supplied by the
// user in the wizard at runtime — NEVER held by the framework/autopilot, NEVER
// echoed in a descriptor (018 invariant).
//
// INJECTABLE SEAM: the `WebClient` is created by a factory (constructor arg) so
// every unit/contract/integration test injects a FAKE client — no real slack.com
// call is ever made in a test. The health-check `verify()` retains its injected-
// `fetch` path (feature 018) so its existing contract tests are undisturbed.
//
// SAFETY: these operations only ever run when a tenant has configured Slack creds
// AND real egress is enabled; the default egress path is the dry-run simulation
// adapter (libs/comms), so nothing posts to a real Slack workspace by default.
import { WebClient } from '@slack/web-api';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import type { ChatIntegrationAdapter, ChatPortCapabilities } from './capability-ports';

export interface SlackUserLookup {
  userRef?: string;
  unmatched?: true;
}

/**
 * The REVERSE of {@link SlackUserLookup} (Landfall Edge US8/T203): a Slack user
 * id resolved back to the email Landfall knows that person by.
 *
 * ⚠️ `unmatched` IS A REFUSAL, NOT A DEGRADED SUCCESS, and that distinction is
 * the whole reason this type is separate from the forward one. FR-053's
 * one-live-vote-per-human rule holds only while a Slack-cast vote carries the
 * SAME `humanActorId` a panel vote would. A caller that cannot resolve one must
 * refuse the vote — synthesizing a Slack-scoped identity would make the same
 * person count twice under two keys, and that failure LOOKS LIKE CONSENSUS
 * rather than like a bug.
 */
export interface SlackUserProfile {
  /** The email on the Slack profile. Requires the `users:read.email` scope. */
  email?: string;
  /** The workspace's display name for this user, for attribution only. */
  displayName?: string;
  unmatched?: true;
}

export interface SlackSendResult {
  ok: boolean;
  messageRef?: string;
  error?: string;
}

export interface SlackChannelResult {
  channelRef: string;
  created: boolean;
}

/** The minimal slice of the Slack `WebClient` these operations use. The real
 * `WebClient` satisfies it structurally; tests inject a fake with the same shape. */
export interface SlackWebClientLike {
  chat: {
    // `blocks` (US8/T203) is OPTIONAL and additive: every existing caller keeps
    // passing `text` alone and is unaffected. Slack renders `blocks` when
    // present and falls back to `text` in notifications and unsupported
    // surfaces, which is why `text` stays required rather than becoming an
    // either/or — a Block Kit message with no `text` is a silent, contentless
    // push notification on a responder's phone.
    postMessage(args: {
      channel: string;
      text: string;
      blocks?: unknown[];
    }): Promise<{ ok?: boolean; ts?: string; error?: string }>;
    update(args: {
      channel: string;
      text: string;
      ts: string;
      blocks?: unknown[];
    }): Promise<{ ok?: boolean; ts?: string; error?: string }>;
  };
  conversations: {
    create(args: { name: string }): Promise<{ ok?: boolean; channel?: { id?: string }; error?: string }>;
  };
  users: {
    lookupByEmail(args: { email: string }): Promise<{ ok?: boolean; user?: { id?: string }; error?: string }>;
    /** The reverse lookup US8 needs. `users:read` + `users:read.email`. */
    info(args: { user: string }): Promise<{
      ok?: boolean;
      user?: { profile?: { email?: string; real_name?: string; display_name?: string } };
      error?: string;
    }>;
  };
}

/** Build a Slack client for a bot token. Injected in tests; the default constructs
 * the official `@slack/web-api` `WebClient`. */
export type SlackWebClientFactory = (token: string) => SlackWebClientLike;

const defaultSlackClientFactory: SlackWebClientFactory = (token) => new WebClient(token) as unknown as SlackWebClientLike;

/** The Slack Web API errors surface as thrown `WebAPIPlatformError`s carrying
 * `data.error`; normalize to a string code. */
function slackErrorCode(e: unknown): string {
  const data = (e as { data?: { error?: string } })?.data;
  return data?.error ?? (e as Error)?.message ?? 'slack error';
}

export class SlackIntegrationAdapter implements IntegrationAdapter, ChatIntegrationAdapter {
  readonly id = 'slack';
  readonly name = 'Slack';
  readonly capabilities = ['chat'] as const;

  /** pluggable-core US4: what the per-tenant `ChatPort` over this adapter can do.
   * Slack is the one provider that does all three (send, directory, channels). */
  chatCapabilities(): ChatPortCapabilities {
    return { send: true, lookupUser: true, ensureChannel: true };
  }
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Slack.tsx.
  readonly docsPath = 'integrations/slack';
  readonly configSchema = {
    fields: [
      { key: 'botToken', label: 'Bot User OAuth token (xoxb-…)', type: 'secret' as const, required: true, help: 'Slack app bot token with chat:write, users:read, users:read.email, channels:manage' },
      { key: 'defaultChannel', label: 'Default channel', type: 'text' as const, required: false, help: 'e.g. #incidents' },
      // Landfall Edge US8/T203. OPTIONAL, and its absence is what keeps the
      // inbound route inert for every organization that has not opted in: the
      // signature guard fails closed on an empty secret set, so an org with no
      // signing secret refuses every interactivity delivery exactly as a wrong
      // signature is refused. A `secret` field, so it is held by feature 041's
      // SecretsBackend like every other credential and is never echoed back by
      // any read API.
      { key: 'signingSecret', label: 'Signing secret', type: 'secret' as const, required: false, help: 'Slack app Basic Information → Signing Secret. Required only to accept votes cast from Slack; leave empty for a notification-only connection.' },
    ],
  };

  constructor(private readonly clientFactory: SlackWebClientFactory = defaultSlackClientFactory) {}

  private client(config: IntegrationConfigValues): SlackWebClientLike {
    return this.clientFactory(String(config.botToken ?? ''));
  }

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const token = String(config.botToken ?? '');
    if (!token) return { ok: false, status: 'failed', detail: 'botToken required' };
    // Health check keeps the feature-018 injected-fetch path (existing contract test).
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f('https://slack.com/api/auth.test', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
      });
      if (!r.ok) return { ok: false, status: 'failed', detail: `Slack auth.test HTTP ${r.status}` };
      const body = (await r.json()) as { ok?: boolean; team?: string; error?: string };
      if (body?.ok) return { ok: true, status: 'connected', detail: `connected to Slack${body.team ? ` team ${body.team}` : ''}` };
      return { ok: false, status: 'failed', detail: `Slack: ${body?.error ?? 'auth failed'}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }

  /** Resolve a PagerDuty responder's email to a Slack user id via the official SDK.
   * `unmatched` is returned (never thrown) so an unreachable responder is surfaced,
   * not dropped (FR-018). */
  async lookupUserByEmail(config: IntegrationConfigValues, email: string, ctx: VerifyContext): Promise<SlackUserLookup> {
    void ctx; // tenant context part of the operation contract; the client carries the token
    if (!String(config.botToken ?? '')) throw new Error('botToken required');
    if (!email) return { unmatched: true };
    try {
      const res = await this.client(config).users.lookupByEmail({ email });
      if (res?.ok && res.user?.id) return { userRef: res.user.id };
      return { unmatched: true };
    } catch {
      // users_not_found (and any lookup failure) → surfaced as unmatched, not thrown.
      return { unmatched: true };
    }
  }

  /**
   * Resolve a Slack user id back to the profile Landfall can match a human by
   * (Landfall Edge US8/T203, FR-053) — the REVERSE of
   * {@link lookupUserByEmail}, and the one genuinely new capability the inbound
   * path needs.
   *
   * ⚠️ EVERY FAILURE IS `unmatched`, AND `unmatched` MUST NEVER BE SOFTENED
   * INTO A SYNTHETIC IDENTITY BY A CALLER. A Slack account with no email on its
   * profile, a `user_not_found`, a missing scope and a transport error all
   * produce the same answer, because they all mean the same thing to the one
   * decision that depends on it: this delivery cannot be attributed to a known
   * human, so no vote may be recorded for it. Returned rather than thrown for
   * the same reason the forward lookup does it — an unreachable identity is a
   * fact to surface, not an exception to swallow somewhere upstream.
   */
  async readUserById(config: IntegrationConfigValues, userId: string, ctx: VerifyContext): Promise<SlackUserProfile> {
    void ctx; // tenant context part of the operation contract; the client carries the token
    if (!String(config.botToken ?? '')) throw new Error('botToken required');
    if (!userId) return { unmatched: true };
    try {
      const res = await this.client(config).users.info({ user: userId });
      const profile = res?.ok ? res.user?.profile : undefined;
      const email = typeof profile?.email === 'string' ? profile.email : '';
      if (!email) return { unmatched: true };
      const displayName =
        (typeof profile?.real_name === 'string' && profile.real_name) ||
        (typeof profile?.display_name === 'string' && profile.display_name) ||
        undefined;
      return { email, ...(displayName ? { displayName } : {}) };
    } catch {
      return { unmatched: true };
    }
  }

  /**
   * Ensure the dedicated incident channel exists via `conversations.create`. If it
   * already exists (`name_taken`), bind to it. Returns the channel ref + whether it
   * was created. Throws on an unrecoverable API error.
   */
  async ensureIncidentChannel(
    config: IntegrationConfigValues,
    args: { incidentId: string; name?: string },
    ctx: VerifyContext,
  ): Promise<SlackChannelResult> {
    void ctx; // tenant context part of the operation contract; the client carries the token
    if (!String(config.botToken ?? '')) throw new Error('botToken required');
    const name = (args.name ?? `inc-${args.incidentId}`).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80);
    try {
      const res = await this.client(config).conversations.create({ name });
      if (res?.ok && res.channel?.id) return { channelRef: res.channel.id, created: true };
      if (res?.error === 'name_taken') return { channelRef: name, created: false };
      throw new Error(`Slack conversations.create: ${res?.error ?? 'unknown error'}`);
    } catch (e) {
      // name_taken can arrive as a thrown platform error too → treat as a bind.
      if (slackErrorCode(e) === 'name_taken') return { channelRef: name, created: false };
      throw new Error(`Slack conversations.create: ${slackErrorCode(e)}`);
    }
  }

  /**
   * Post a message, or update an existing one in place when `updateRef` (the ts of
   * the pinned message) is given (`chat.update` → FR-010 refresh-in-place). Returns
   * a result rather than throwing on a Slack error so the caller records a
   * `comms.message.failed` honestly.
   */
  async sendMessage(
    config: IntegrationConfigValues,
    args: { channelRef: string; text: string; updateRef?: string; blocks?: unknown[] },
    ctx: VerifyContext,
  ): Promise<SlackSendResult> {
    void ctx; // tenant context part of the operation contract; the client carries the token
    if (!String(config.botToken ?? '')) return { ok: false, error: 'botToken required' };
    const method = args.updateRef ? 'chat.update' : 'chat.postMessage';
    // US8/T203: `blocks` rides ALONGSIDE `text`, never instead of it. Slack uses
    // `text` for the notification preview and for any surface that cannot render
    // blocks, so dropping it would turn a vote prompt into a contentless push.
    const blocks = args.blocks && args.blocks.length > 0 ? { blocks: args.blocks } : {};
    try {
      const client = this.client(config);
      const res = args.updateRef
        ? await client.chat.update({ channel: args.channelRef, text: args.text, ts: args.updateRef, ...blocks })
        : await client.chat.postMessage({ channel: args.channelRef, text: args.text, ...blocks });
      if (res?.ok) return { ok: true, messageRef: res.ts };
      return { ok: false, error: `Slack ${method}: ${res?.error ?? 'send failed'}` };
    } catch (e) {
      return { ok: false, error: `Slack ${method}: ${slackErrorCode(e)}` };
    }
  }
}
