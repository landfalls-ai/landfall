// notices.ts — the two IN-BAND notices the Full tier owes a Buzz-spawned session
// (feature 20260905-104436-buzz-acp-integration, T033/T038; spec FR-009, FR-010;
// contracts/edge-buzz-attach.md §2).
//
// ⚠️ IN-BAND BECAUSE THIS SESSION HAS NO STDERR A HUMAN READS. `acp-agent/main.ts`
// says "GUARDRAILS ARE OFF" on stderr, which an editor shows in a console. Buzz
// Desktop's `buzz-acp` shows the agent's REPLY in a chat thread and nothing else,
// so a notice that stays on stderr is a notice nobody sees. FR-009 requires the
// investigator be told, once per session, that capture and the guardrail are
// off — so the sentence rides the first prompt as a `resource` block, under the
// same non-instruction boundary every other Landfall block carries.
//
// ⚠️ ONCE PER SESSION, NOT ONCE PER PROMPT. The daemon being absent is a normal
// state (FR-040/SC-012). A block on every turn would spend the context window
// re-saying something that has not changed, and would read to the model as a
// stream of alarms rather than one fact.
import { CONTEXT_FRAMING, type ResourceContentBlock } from './context-block';

export const DAEMON_ABSENT_NOTICE =
  'Landfall Edge is not running on this machine: capture and the guardrail are off for this session. ' +
  'Your Landfall tools still work through the landfall-edge server if it can reach a daemon; otherwise nothing ' +
  'you do here is recorded to the war room until Landfall Edge is started.';

export const HOST_NOT_ATTACHED_NOTICE =
  'Landfall Edge: this machine is not attached to Buzz. Open Landfall Edge → Attach → Buzz Desktop, approve ' +
  'the drafted agent, and try again. Until then this session has no room context, no capture and no guardrail.';

/**
 * Two more, added after PR #2185's review, and PARAMETRISED because their
 * sentence carries a fact the reader needs (which error, which incident):
 *
 *   • `daemon-error` — the daemon answered a turn's rebind read with an ERROR
 *     rather than being absent (a JSON-RPC error from a mismatched daemon, an
 *     exception inside `frame`/`deliveries`). Before this existed the catch in
 *     `acp-agent/main.ts` swallowed it: the cached incident stayed frozen and no
 *     notice fired, so a broken rebind looked exactly like a healthy one.
 *   • `rebound` — the daemon's incident CHANGED under a session that was already
 *     bound to another (a second process on the same daemon joined a different
 *     room). The next prompt would silently carry the new room's context; this
 *     says so, once per change.
 */
export type NoticeKind = 'daemon-absent' | 'host-not-attached' | 'daemon-error' | 'rebound';

export function daemonErrorNotice(message: string): string {
  return (
    `Landfall Edge answered with an error on this turn: ${message}; ` +
    'context and capture may be stale until the daemon is healthy again.'
  );
}

export function reboundNotice(input: { previousSlug: string; previousIncidentId: string; slug: string; incidentId: string }): string {
  const prev = input.previousSlug ? `${input.previousSlug} (${input.previousIncidentId})` : input.previousIncidentId;
  const next = input.slug ? `${input.slug} (${input.incidentId})` : input.incidentId;
  return `This session is now bound to incident ${next}; the previous incident was ${prev}.`;
}

/** The URI a notice block carries — distinct from `contextUri` so a reader can
 * tell a notice from room context without parsing the text. */
export function noticeUri(kind: NoticeKind): string {
  return `landfall://edge/notice/${kind}`;
}

/** A notice block with an explicit sentence — the parametrised kinds above. */
export function noticeBlockFor(kind: NoticeKind, text: string): ResourceContentBlock {
  return {
    type: 'resource',
    resource: {
      uri: noticeUri(kind),
      mimeType: 'text/markdown',
      text: `${CONTEXT_FRAMING}\n\n${text}`,
    },
  };
}

export function noticeBlock(kind: 'daemon-absent' | 'host-not-attached'): ResourceContentBlock {
  return noticeBlockFor(kind, kind === 'daemon-absent' ? DAEMON_ABSENT_NOTICE : HOST_NOT_ATTACHED_NOTICE);
}
