// slack-adapter.ts — the Slack integration (feature 018c + 028). Health check calls
// the REAL Slack Web API `auth.test`; feature 028 adds the `chat` OPERATIONS the
// adapter lacked: `lookupUserByEmail` (PagerDuty responder → Slack user match),
// `ensureIncidentChannel` (create/bind the dedicated channel), and `sendMessage`
// (chat.postMessage, or chat.update when an updateRef is given → in-place mirror
// refresh). All use the user's bot token supplied in the wizard at runtime — NEVER
// held by the framework/autopilot, NEVER echoed in a descriptor (018 invariant).
// `fetch` is injected so contract tests run against fixtures (NO real call in CI).
//
// SAFETY: these operations only ever run when a tenant has configured Slack creds
// AND real egress is enabled; the default egress path is the dry-run simulation
// adapter (libs/comms), so nothing posts to a real Slack workspace by default.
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

// Slack Web API base — an injected `fetch` targets a fixture in tests.
const SLACK_API = 'https://slack.com/api';

function authHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' };
}

export class SlackIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'slack';
  readonly name = 'Slack';
  readonly capabilities = ['chat'] as const;
  readonly configSchema = {
    fields: [
      { key: 'botToken', label: 'Bot User OAuth token (xoxb-…)', type: 'secret' as const, required: true, help: 'Slack app bot token with chat:write, users:read.email, channels:manage' },
      { key: 'defaultChannel', label: 'Default channel', type: 'text' as const, required: false, help: 'e.g. #incidents' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const token = String(config.botToken ?? '');
    if (!token) return { ok: false, status: 'failed', detail: 'botToken required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`${SLACK_API}/auth.test`, {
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

  /** Resolve a PagerDuty responder's email to a Slack user id. `unmatched` is
   * returned (never thrown) so an unreachable responder is surfaced, not dropped
   * (FR-018). */
  async lookupUserByEmail(config: IntegrationConfigValues, email: string, ctx: VerifyContext): Promise<SlackUserLookup> {
    const token = String(config.botToken ?? '');
    if (!token) throw new Error('botToken required');
    if (!email) return { unmatched: true };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    const r = await f(`${SLACK_API}/users.lookupByEmail?email=${encodeURIComponent(email)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!r.ok) return { unmatched: true };
    const body = (await r.json()) as { ok?: boolean; user?: { id?: string }; error?: string };
    if (body?.ok && body.user?.id) return { userRef: body.user.id };
    return { unmatched: true };
  }

  /**
   * Ensure the dedicated incident channel exists. Attempts to create a named
   * channel; if it already exists, binds to it. Returns the channel ref +
   * whether it was created. Throws on an unrecoverable API error.
   */
  async ensureIncidentChannel(
    config: IntegrationConfigValues,
    args: { incidentId: string; name?: string },
    ctx: VerifyContext,
  ): Promise<SlackChannelResult> {
    const token = String(config.botToken ?? '');
    if (!token) throw new Error('botToken required');
    const f = ctx.fetchImpl ?? globalThis.fetch;
    const name = (args.name ?? `inc-${args.incidentId}`).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80);
    const r = await f(`${SLACK_API}/conversations.create`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ name }),
    });
    if (!r.ok) throw new Error(`Slack conversations.create HTTP ${r.status}`);
    const body = (await r.json()) as { ok?: boolean; channel?: { id?: string }; error?: string };
    if (body?.ok && body.channel?.id) return { channelRef: body.channel.id, created: true };
    // name_taken → the channel already exists: treat as a bind, not a failure.
    if (body?.error === 'name_taken') return { channelRef: name, created: false };
    throw new Error(`Slack conversations.create: ${body?.error ?? 'unknown error'}`);
  }

  /**
   * Post a message, or update an existing one in place when `updateRef` (the ts of
   * the pinned message) is given (chat.update → FR-010 refresh-in-place). Returns a
   * result rather than throwing on a Slack `ok:false` so the caller records a
   * `comms.message.failed` honestly.
   */
  async sendMessage(
    config: IntegrationConfigValues,
    args: { channelRef: string; text: string; updateRef?: string },
    ctx: VerifyContext,
  ): Promise<SlackSendResult> {
    const token = String(config.botToken ?? '');
    if (!token) return { ok: false, error: 'botToken required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    const method = args.updateRef ? 'chat.update' : 'chat.postMessage';
    const payload: Record<string, unknown> = { channel: args.channelRef, text: args.text };
    if (args.updateRef) payload.ts = args.updateRef;
    try {
      const r = await f(`${SLACK_API}/${method}`, {
        method: 'POST',
        headers: authHeaders(token),
        body: JSON.stringify(payload),
      });
      if (!r.ok) return { ok: false, error: `Slack ${method} HTTP ${r.status}` };
      const body = (await r.json()) as { ok?: boolean; ts?: string; error?: string };
      if (body?.ok) return { ok: true, messageRef: body.ts };
      return { ok: false, error: `Slack ${method}: ${body?.error ?? 'send failed'}` };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}
