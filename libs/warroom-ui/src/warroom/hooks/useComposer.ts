import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  appendIncidentEvent,
  getIncidentEvents,
  isSeqConflict,
  type IncidentEvent,
  type TimelineEvent,
} from '../../api/incidents';
import {
  EVENTS_PAGE_LIMIT,
  dropPending,
  lastSeqOf,
  mergeEvents,
  nextExpectedSeq,
  reconcile,
  withPending,
} from './eventsPolling';
import { eventsKey } from './useIncidentEvents';

// The pure pieces (feature 20260921-101054, FR-018/FR-020) live in
// eventsPolling.ts with the rest of the cache algebra and are re-exported
// here so the composer's own tests and callers find them where they expect.
export { nextExpectedSeq, withPending, reconcile, dropPending } from './eventsPolling';

/** One artifact attached to a message (`contracts/events.md`, additive). */
export interface ComposerAttachment {
  artifactId: string;
  name: string;
  contentType: string;
}

/**
 * One `@` mention the picker inserted. `beacon` is the investigator, `entity`
 * is a component/repository/source (US3, FR-012). Additive field on the
 * `chat.message` payload; the server does not validate chat payloads.
 */
export interface ComposerMention {
  kind: 'person' | 'agent' | 'beacon' | 'entity';
  id: string;
  name: string;
}

export interface ComposerSendInput {
  text: string;
  /** FR-015: the parent message's seq when replying. */
  inReplyToSeq?: number;
  /** FR-014: artifacts created from a paste. Text may be empty when set. */
  attachments?: ComposerAttachment[];
  mentions?: ComposerMention[];
}

/** The `chat.message` payload as sent (server stamps `displayName` on it). */
export interface ChatMessagePayload extends Record<string, unknown> {
  text: string;
  inReplyToSeq?: number;
  attachments?: ComposerAttachment[];
  mentions?: ComposerMention[];
}

/** Builds the payload, omitting empty optional fields so a plain message is `{ text }`. */
export function buildChatPayload(input: string | ComposerSendInput): ChatMessagePayload {
  const i: ComposerSendInput = typeof input === 'string' ? { text: input } : input;
  const payload: ChatMessagePayload = { text: i.text };
  if (typeof i.inReplyToSeq === 'number') payload.inReplyToSeq = i.inReplyToSeq;
  if (i.attachments && i.attachments.length > 0) payload.attachments = i.attachments;
  if (i.mentions && i.mentions.length > 0) payload.mentions = i.mentions;
  return payload;
}

/** A message is sendable with text OR at least one attachment (FR-014). */
export function isSendable(input: string | ComposerSendInput): boolean {
  const i: ComposerSendInput = typeof input === 'string' ? { text: input } : input;
  return i.text.trim().length > 0 || (i.attachments?.length ?? 0) > 0;
}

/** The optimistic echo row for `expectedSeq` (FR-018). */
export function pendingRow(expectedSeq: number, payload: ChatMessagePayload, now: string = new Date().toISOString()): IncidentEvent {
  return { seq: expectedSeq, type: 'chat.message', actorType: 'human', payload, occurredAt: now, pending: true };
}

/** The confirmed row: the server's answer, with the echo filling any gap. */
export function confirmedRow(real: TimelineEvent, echo: IncidentEvent): IncidentEvent {
  const row: IncidentEvent = {
    seq: real.seq ?? echo.seq,
    type: real.type ?? echo.type,
    actorType: real.actorType ?? echo.actorType,
    payload: real.payload ?? echo.payload,
    occurredAt: real.occurredAt ?? echo.occurredAt,
  };
  if (real.actorId) row.actorId = real.actorId;
  return row;
}

/**
 * The chat composer appends a `chat.message` event to the incident timeline.
 *
 * Feature 20260921-101054 (FR-018, FR-020, research R6):
 *   - `expectedSeq` comes from the TanStack cache (max settled seq + 1), not
 *     from re-downloading the timeline before every send.
 *   - The message appears IMMEDIATELY as a `pending: true` row in the cache
 *     and is reconciled (same seq, real row replaces the echo) when the server
 *     answers; a push or poll landing first is handled the same way by
 *     `mergeEvents`.
 *   - A 409 (expectedSeq stale) drops the echo, refetches the delta with
 *     `sinceSeq`, recomputes and retries ONCE. Any other error drops the echo
 *     and surfaces as `error` — a 400/403 is a real answer, not a race.
 */
export function useComposer(
  slug: string,
  incident: string,
): {
  send: (input: string | ComposerSendInput) => void;
  sending: boolean;
  error: string | null;
  clearError: () => void;
} {
  const queryClient = useQueryClient();
  const key = eventsKey(slug, incident);

  const attempt = async (expectedSeq: number, payload: ChatMessagePayload): Promise<void> => {
    const echo = pendingRow(expectedSeq, payload);
    queryClient.setQueryData<IncidentEvent[]>(key, (prev) => withPending(prev, echo));
    try {
      const real = await appendIncidentEvent(slug, incident, { type: 'chat.message', expectedSeq, payload });
      queryClient.setQueryData<IncidentEvent[]>(key, (prev) => reconcile(prev, confirmedRow(real, echo)));
    } catch (err) {
      queryClient.setQueryData<IncidentEvent[]>(key, (prev) => dropPending(prev, expectedSeq));
      throw err;
    }
  };

  const mutation = useMutation({
    mutationFn: async (input: string | ComposerSendInput): Promise<void> => {
      const payload = buildChatPayload(input);
      try {
        await attempt(nextExpectedSeq(queryClient.getQueryData<IncidentEvent[]>(key)), payload);
      } catch (err) {
        if (!isSeqConflict(err)) throw err;
        const cached = queryClient.getQueryData<IncidentEvent[]>(key);
        const lastSeq = lastSeqOf(cached);
        const fresh =
          lastSeq >= 0
            ? await getIncidentEvents(slug, incident, lastSeq)
            : await getIncidentEvents(slug, incident, undefined, { limit: EVENTS_PAGE_LIMIT });
        queryClient.setQueryData<IncidentEvent[]>(key, (prev) => mergeEvents(prev ?? [], fresh));
        await attempt(nextExpectedSeq(queryClient.getQueryData<IncidentEvent[]>(key)), payload);
      }
    },
  });

  return {
    send: (input) => {
      if (!isSendable(input)) return;
      mutation.mutate(input);
    },
    sending: mutation.isPending,
    error: mutation.error ? mutation.error.message : null,
    clearError: () => mutation.reset(),
  };
}
