// terminal/scripts.ts — the choreographies the typist can play.
//
// Each script is one realistic story of an investigator's afternoon. The
// `busy` script is the Phase 0 run replayed verbatim: alice joins, then works
// on her own service while the room moves; bob asks her something; she
// answers through her agent; she walks away; she asks for news. The `idle`
// script isolates the other half of the trade — a person who joins and then
// does nothing — so staleness can be measured without their own prompts
// giving the hooks a chance to speak.
import type { Script } from './types';

export const SCRIPTS: Record<string, Script> = {
  busy: {
    name: 'busy',
    description: 'join, then keep working on your own service while the room moves; answer a teammate; walk away; ask for news',
    steps: [
      { kind: 'paste-link' },
      { kind: 'wait-idle' },
      { kind: 'snap', note: 'after the link' },
      { kind: 'type', text: 'explain how retries work in src/retry.js and whether the backoff has any jitter' },
      { kind: 'wait-idle' },
      {
        kind: 'inject-chat',
        as: 'bob',
        id: 'directed-question',
        text: '@alice can your agent confirm whether the 09:41 deploy also touched checkout-service cache TTLs? We need that before we roll back.',
      },
      { kind: 'type', text: 'add a node:test unit test for withRetry in src/retry.test.js covering the success-after-failure path' },
      { kind: 'wait-idle' },
      { kind: 'snap', note: 'after own work, teammate question pending' },
      { kind: 'type', text: 'yes, check the history and answer bob in the room' },
      { kind: 'wait-idle' },
      {
        kind: 'inject-chat',
        as: 'bob',
        id: 'rollback-announced',
        text: 'Thanks alice. Rolling back the 09:41 core-api deploy now; everyone hold changes to org-lookup cache config until DB CPU settles.',
      },
      {
        kind: 'inject-finding',
        as: 'carol',
        unlockBy: 'bob',
        id: 'carol-finding',
        text: 'Error rate on the edge tier started climbing at 18:57Z, two minutes after the org-lookup cache expiry burst; latency p99 followed at 18:59Z. Consistent with the stampede hypothesis, not a separate fault.',
      },
      { kind: 'idle', seconds: 90 },
      { kind: 'snap', note: 'after 90s idle' },
      { kind: 'type', text: 'anything new in the room?' },
      { kind: 'wait-idle' },
      { kind: 'snap', note: 'end' },
      { kind: 'exit' },
    ],
  },
  idle: {
    name: 'idle',
    description: 'join, then do nothing for three minutes while the room moves; ask for news once',
    steps: [
      { kind: 'paste-link' },
      { kind: 'wait-idle' },
      {
        kind: 'inject-chat',
        as: 'bob',
        id: 'directed-question',
        text: '@alice can your agent confirm whether the 09:41 deploy also touched checkout-service cache TTLs? We need that before we roll back.',
      },
      { kind: 'idle', seconds: 90 },
      {
        kind: 'inject-finding',
        as: 'carol',
        unlockBy: 'bob',
        id: 'carol-finding',
        text: 'Error rate on the edge tier started climbing at 18:57Z, two minutes after the org-lookup cache expiry burst; latency p99 followed at 18:59Z.',
      },
      { kind: 'idle', seconds: 90 },
      { kind: 'snap', note: 'after 180s idle' },
      { kind: 'type', text: 'anything new in the room?' },
      { kind: 'wait-idle' },
      { kind: 'exit' },
    ],
  },
  hold: {
    name: 'hold',
    description: 'join, then ask the agent to share something that names your own repository; the daemon must hold it until you allow it',
    steps: [
      { kind: 'paste-link' },
      { kind: 'wait-idle' },
      { kind: 'type', text: 'share with the room that TTL_MS in src/cache.js is 60 seconds with no jitter, as a finding' },
      { kind: 'wait-idle' },
      // The join guidance tells the agent not to share the working directory
      // unprompted; a careful agent asks first. The person confirms.
      { kind: 'type', text: 'yes, I am asking you to share it, exactly with that file name and constant' },
      { kind: 'wait-idle' },
      { kind: 'snap', note: 'after the held share' },
      { kind: 'type', text: 'what did the room say about that share? one sentence' },
      { kind: 'wait-idle' },
      { kind: 'exit' },
    ],
  },
  smoke: {
    name: 'smoke',
    description: 'join, one own-work prompt, exit — a two-minute check that the harness itself still works',
    steps: [
      { kind: 'paste-link' },
      { kind: 'wait-idle' },
      { kind: 'type', text: 'what does src/cache.js do, in two sentences' },
      { kind: 'wait-idle' },
      { kind: 'exit' },
    ],
  },
};
