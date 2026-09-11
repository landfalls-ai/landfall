// capability-ports.ts — per-tenant capability ports (pluggable-core US4,
// research.md R18). `IntegrationsService` used to expose provider-NAMED methods
// (`readOnCall`, `lookupSlackUser`, `ensureSlackChannel`, `buzzRelayPort`, …);
// it now resolves one of these three ports from the registry by `Capability`
// and the tenant's connections, and callers speak the port, not the vendor.
//
// Each port is ALREADY BOUND to one tenant's credentials when a caller gets it —
// that is what makes FR-018 ("never another tenant's creds") a property of the
// shape rather than of every call site.
import type { RelayClient } from '@landfall/buzz-bridge';
import type { IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';
import type { OnCallProvider, OnCallProviderContext } from './oncall-provider';
import type {
  EscalationPolicyQuery,
  OnCallQuery,
  OnCallReadResult,
  PdEscalationPolicyResult,
  PdScheduleResult,
  ScheduleQuery,
} from './oncall-types';

// ---------------------------------------------------------------------------
// OnCallReadPort — the read half of OnCallProvider, bound to one tenant.
// ---------------------------------------------------------------------------

export interface OnCallReadPort {
  /** Which provider answers for this tenant (recorded as escalation provenance). */
  readonly providerId: string;
  readOnCall(q: OnCallQuery): Promise<OnCallReadResult>;
  readSchedules(q: ScheduleQuery): Promise<PdScheduleResult[]>;
  readEscalationPolicy(q: EscalationPolicyQuery): Promise<PdEscalationPolicyResult[]>;
  defaultEscalationPolicyIds(): Promise<string[] | undefined>;
  /** Epic #640, senior design review M2 (research.md R0) — see `OnCallProvider.
   * categoryEscalationPolicyId`'s doc for the full contract. */
  categoryEscalationPolicyId(category: string): Promise<string | undefined>;
}

/** Bind a provider to ONE tenant: the read port callers in core-api use. */
export function bindOnCallReadPort(provider: OnCallProvider, ctx: OnCallProviderContext): OnCallReadPort {
  return {
    providerId: provider.name,
    readOnCall: (q) => provider.readOnCall(q, ctx),
    readSchedules: (q) => provider.readSchedules(q, ctx),
    readEscalationPolicy: (q) => provider.readEscalationPolicy(q, ctx),
    defaultEscalationPolicyIds: () => provider.defaultEscalationPolicyIds(ctx),
    categoryEscalationPolicyId: (category) => provider.categoryEscalationPolicyId(category, ctx),
  };
}

// ---------------------------------------------------------------------------
// ChatPort — send / user lookup / channel creation on ONE chat provider.
// Signatures match the real Slack methods they wrap (`slack-adapter.ts`).
// ---------------------------------------------------------------------------

/** What one chat provider can do. Teams/Telegram send only; Slack does all three. */
export interface ChatPortCapabilities {
  send: boolean;
  lookupUser: boolean;
  ensureChannel: boolean;
}

export interface ChatSendEnvelope {
  /** Provider-specific target: a Slack user/channel id, a Telegram chat id, … */
  channelRef: string;
  text: string;
  /** Update an existing message in place, where the provider supports it. */
  updateRef?: string;
  /** Provider-native rich blocks riding ALONGSIDE `text`, never instead of it. */
  blocks?: unknown[];
}

export interface ChatSendResult {
  ok: boolean;
  messageRef?: string;
  error?: string;
}

export interface ChatUserLookup {
  userRef?: string;
  unmatched?: true;
}

export interface ChatChannelResult {
  channelRef: string;
  created: boolean;
}

export interface ChatPort {
  readonly providerId: string;
  capabilities(): ChatPortCapabilities;
  sendMessage(envelope: ChatSendEnvelope): Promise<ChatSendResult>;
  /** Match an email to a provider user ref. Rejects when `capabilities().lookupUser` is false. */
  lookupUser(email: string): Promise<ChatUserLookup>;
  /** Ensure/bind the dedicated incident channel. Rejects when `capabilities().ensureChannel` is false. */
  ensureChannel(args: { incidentId: string; name?: string }): Promise<ChatChannelResult>;
}

/**
 * The shape a registry adapter must have to back a `ChatPort`. `sendMessage`
 * is required; the other two are optional and their absence is what
 * `chatCapabilities()` reports. Named `chatCapabilities` rather than
 * `capabilities` because `IntegrationAdapter.capabilities` is already the
 * adapter's capability LIST — the port a caller sees exposes `capabilities()`.
 */
export interface ChatIntegrationAdapter extends IntegrationAdapter {
  chatCapabilities(): ChatPortCapabilities;
  sendMessage(config: IntegrationConfigValues, args: ChatSendEnvelope, ctx: VerifyContext): Promise<ChatSendResult>;
  lookupUserByEmail?(config: IntegrationConfigValues, email: string, ctx: VerifyContext): Promise<ChatUserLookup>;
  ensureIncidentChannel?(
    config: IntegrationConfigValues,
    args: { incidentId: string; name?: string },
    ctx: VerifyContext,
  ): Promise<ChatChannelResult>;
}

export function isChatIntegrationAdapter(a: IntegrationAdapter | undefined): a is ChatIntegrationAdapter {
  const o = a as Partial<ChatIntegrationAdapter> | undefined;
  return Boolean(o && typeof o.sendMessage === 'function' && typeof o.chatCapabilities === 'function');
}

/** Bind a chat-capable adapter to ONE tenant's resolved config. */
export function bindChatPort(adapter: ChatIntegrationAdapter, config: IntegrationConfigValues, tenantId: string): ChatPort {
  const ctx: VerifyContext = { tenantId };
  return {
    providerId: adapter.id,
    capabilities: () => adapter.chatCapabilities(),
    sendMessage: (envelope) => adapter.sendMessage(config, envelope, ctx),
    async lookupUser(email) {
      if (!adapter.lookupUserByEmail || !adapter.chatCapabilities().lookupUser) {
        throw new Error(`chat provider "${adapter.id}" does not support user lookup`);
      }
      return adapter.lookupUserByEmail(config, email, ctx);
    },
    async ensureChannel(args) {
      if (!adapter.ensureIncidentChannel || !adapter.chatCapabilities().ensureChannel) {
        throw new Error(`chat provider "${adapter.id}" does not support channel creation`);
      }
      return adapter.ensureIncidentChannel(config, args, ctx);
    },
  };
}

// ---------------------------------------------------------------------------
// RelayPort — the signed relay a chat-over-relay provider (Buzz) reads and posts
// through. Exactly the three RelayClient members the reactor and the comms
// adapter use; a tenant-bound client already carries its key.
// ---------------------------------------------------------------------------

export type RelayPort = Pick<RelayClient, 'publish' | 'query' | 'count'>;

/** Thrown when a tenant has no configured connection for the requested provider.
 * Never a silent fall-through to another provider or another tenant (FR-018). */
export class ProviderNotConfiguredError extends Error {
  readonly code = 'PROVIDER_NOT_CONFIGURED' as const;
  constructor(readonly providerId: string, readonly tenantId: string) {
    super(`provider "${providerId}" is not configured for this organization`);
    this.name = 'ProviderNotConfiguredError';
  }
}
