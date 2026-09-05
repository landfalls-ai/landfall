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

/** The URI a notice block carries — distinct from `contextUri` so a reader can
 * tell a notice from room context without parsing the text. */
export function noticeUri(kind: 'daemon-absent' | 'host-not-attached'): string {
  return `landfall://edge/notice/${kind}`;
}

export function noticeBlock(kind: 'daemon-absent' | 'host-not-attached'): ResourceContentBlock {
  const text = kind === 'daemon-absent' ? DAEMON_ABSENT_NOTICE : HOST_NOT_ATTACHED_NOTICE;
  return {
    type: 'resource',
    resource: {
      uri: noticeUri(kind),
      mimeType: 'text/markdown',
      text: `${CONTEXT_FRAMING}\n\n${text}`,
    },
  };
}
