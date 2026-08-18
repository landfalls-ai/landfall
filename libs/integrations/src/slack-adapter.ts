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

export interface SlackUserLookup {
  userRef?: string;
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
    postMessage(args: { channel: string; text: string }): Promise<{ ok?: boolean; ts?: string; error?: string }>;
    update(args: { channel: string; text: string; ts: string }): Promise<{ ok?: boolean; ts?: string; error?: string }>;
  };
  conversations: {
    create(args: { name: string }): Promise<{ ok?: boolean; channel?: { id?: string }; error?: string }>;
  };
  users: {
    lookupByEmail(args: { email: string }): Promise<{ ok?: boolean; user?: { id?: string }; error?: string }>;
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

export class SlackIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'slack';
  readonly name = 'Slack';
  readonly capabilities = ['chat'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Slack.tsx.
  readonly docsPath = 'integrations/slack';
  readonly configSchema = {
    fields: [
      { key: 'botToken', label: 'Bot User OAuth token (xoxb-…)', type: 'secret' as const, required: true, help: 'Slack app bot token with chat:write, users:read.email, channels:manage' },
      { key: 'defaultChannel', label: 'Default channel', type: 'text' as const, required: false, help: 'e.g. #incidents' },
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
    args: { channelRef: string; text: string; updateRef?: string },
    ctx: VerifyContext,
  ): Promise<SlackSendResult> {
    void ctx; // tenant context part of the operation contract; the client carries the token
    if (!String(config.botToken ?? '')) return { ok: false, error: 'botToken required' };
    const method = args.updateRef ? 'chat.update' : 'chat.postMessage';
    try {
      const client = this.client(config);
      const res = args.updateRef
        ? await client.chat.update({ channel: args.channelRef, text: args.text, ts: args.updateRef })
        : await client.chat.postMessage({ channel: args.channelRef, text: args.text });
      if (res?.ok) return { ok: true, messageRef: res.ts };
      return { ok: false, error: `Slack ${method}: ${res?.error ?? 'send failed'}` };
    } catch (e) {
      return { ok: false, error: `Slack ${method}: ${slackErrorCode(e)}` };
    }
  }
}
