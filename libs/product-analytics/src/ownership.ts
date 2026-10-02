// ownership.ts — which side emits which event (feature 102, research R4).
//
// Feature 102 adds server-side emission alongside the browser's. That creates a
// failure mode the codebase did not have before: an event emitted by BOTH sides
// is not an error, it is a number that is quietly twice its true value. Nothing
// crashes, no test goes red on its own, and the chart looks plausible.
//
// So ownership is data, not a convention. `test/ownership.spec.ts` asserts:
//   1. every event in either canon has exactly one owner, and
//   2. no name appears in both canons.
//
// THE RULE: the server owns every fact it can observe. The browser keeps only
// what the server genuinely cannot see — the marketing site, the documentation
// site, a war room being OPENED (viewing leaves no timeline trace), and a
// postmortem being READ.
//
// When an event moves from browser to server, it is DELETED from the browser
// canon in the same change that adds it to the server. There is deliberately no
// window in which both fire "just to compare" — that window is the double count.

import { EVENT_NAMES, type EventName } from './events';
import { SERVER_EVENT_NAMES, type ServerEventName } from './server-events';

export type EventOwner = 'browser' | 'server';

/** Every event in the product, and the one side responsible for emitting it. */
export const EVENT_OWNER: Record<EventName | ServerEventName, EventOwner> = {
  // Browser-owned: the server never sees these.
  'landing.viewed': 'browser', // marketing site
  'landing.section_viewed': 'browser', // marketing site
  'landing.cta_clicked': 'browser', // marketing site
  'docs.page_viewed': 'browser', // documentation site
  'signup.started': 'browser', // intent to submit; the server only sees a completed request
  'onboarding.step_viewed': 'browser', // reaching the org-creation step is a view, not a request
  'session.resumed': 'browser', // the app shell routing a signed-in visitor home; /me alone cannot distinguish this from any other page load
  'demo.step_completed': 'browser', // the wizard's own progressive-disclosure sequence, as seen from the tab rendering it
  'demo.completed': 'browser', // both connections observed live from the wizard's poll
  'demo.skipped': 'browser', // the skip click, with the truthful step count at that moment
  'warroom.opened': 'browser', // a read; leaves no timeline event
  'postmortem.viewed': 'browser', // a read; leaves no timeline event

  // Server-owned: the server knows these with certainty at the moment they happen.
  'signin.attempted': 'server',
  'signin.succeeded': 'server',
  'signin.failed': 'server', // the browser is not told WHY (feature 045)
  'signup.completed': 'server',
  'signup.failed': 'server',
  'org.created': 'server',
  'incident.created': 'server',
  'incident.resolved': 'server', // folded from the timeline's own status change
  'warroom.message_posted': 'server', // timeline `chat.message`
  'agent.finding_posted': 'server', // timeline `agent.finding`
  'widget.rendered': 'server', // timeline `agent.widget.rendered`
  'remediation.applied_externally': 'server', // stamped where the human-only append is recorded
  'invite.sent': 'server', // only the server knows the real recipient count
  'integration.connected': 'server', // fired only after the provider verified + the config persisted
  'edge_agent.joined': 'server', // timeline `edge.participant.joined`
  // Feature 20260921-101054: all folded from the timeline (map-timeline-event.ts).
  'warroom.context_attached': 'server',
  'warroom.context_detached': 'server',
  'warroom.beacon_steered': 'server',
  'warroom.beacon_listening_changed': 'server',
  'warroom.reaction_set': 'server',
  'agent.step_posted': 'server',
  'memory.proposed': 'server',
  'memory.proposal_decided': 'server',
  'related.suggested': 'server',
  'related.judged': 'server',
  'changes.observed': 'server',
  'repo.mapping_confirmed': 'server',
  'memory.learned': 'server',
};

/** Names the browser is allowed to emit. */
export const BROWSER_OWNED: readonly EventName[] = EVENT_NAMES.filter(
  (n) => EVENT_OWNER[n] === 'browser',
);

/** Names the server is allowed to emit. */
export const SERVER_OWNED: readonly ServerEventName[] = SERVER_EVENT_NAMES.filter(
  (n) => EVENT_OWNER[n] === 'server',
);
