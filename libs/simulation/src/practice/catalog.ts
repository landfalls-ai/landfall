// The scenario catalog: every card the Demo sandbox shows, playable or coming soon,
// and the definitions behind the playable ones.
//
// Adding a playable scenario is one file under scenarios/ and one line in SCENARIOS
// below. A card without a definition is listed as coming soon and cannot be started.

import { egressCascade } from './scenarios/cascade';
import { oneBadValue } from './scenarios/one-bad-value';
import type { PracticeScenario, PracticeState, ScenarioCard, ScenarioLevel } from './types';

/** A scenario whose state type the caller does not need to know: it stores the state as JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyPracticeScenario = PracticeScenario<any>;

/** The playable scenarios, by key. */
const SCENARIOS: Readonly<Record<string, AnyPracticeScenario>> = {
  [oneBadValue.card.key]: oneBadValue,
  [egressCascade.card.key]: egressCascade,
};

function soon(card: Omit<ScenarioCard, 'guided' | 'available' | 'exercises'> & { exercises?: string[] }): ScenarioCard {
  return { ...card, exercises: card.exercises ?? [], guided: card.level === 'easy', available: false };
}

/** Every card, in catalog order: easy, then medium, then hard. */
export const CATALOG: readonly ScenarioCard[] = [
  oneBadValue.card,
  soon({
    key: 'the-queue-that-stopped-moving',
    title: 'The queue that stopped moving',
    premise: 'Orders are being paid for and not confirmed. Nothing is erroring. A queue is getting older by the minute.',
    level: 'easy',
    kind: 'Queue',
    alertSource: 'Datadog monitor',
    minutes: 15,
    people: '1 to 2',
    needs: 'A browser. A terminal is optional.',
    exercises: ['Telling "slow" from "stopped"', 'Following one message through the system', 'Counting who is affected for the stakeholder update'],
  }),
  soon({
    key: 'who-turned-that-on',
    title: 'Who turned that on?',
    premise: 'A new error appeared for some customers and not others. No deploy happened today.',
    level: 'easy',
    kind: 'Feature flag',
    alertSource: 'Sentry issue',
    minutes: 10,
    people: '1 to 2',
    needs: 'A browser. A terminal is optional.',
    exercises: ['Finding a change that is not a deploy', 'Reading who is affected from the errors themselves', 'The smallest reversible fix'],
  }),
  soon({
    key: 'expired-overnight',
    title: 'Expired overnight',
    premise: 'The site is unreachable for some clients since midnight. Every dashboard is green.',
    level: 'easy',
    kind: 'Expiry',
    alertSource: 'PagerDuty page',
    minutes: 10,
    people: '1',
    needs: 'A browser.',
  }),
  soon({
    key: 'slow-not-down',
    title: 'Slow, not down',
    premise: 'Payments take twelve seconds. Your own release went out an hour ago and everyone is looking at it.',
    level: 'medium',
    kind: 'Dependency',
    alertSource: 'PagerDuty page',
    minutes: 25,
    people: '2',
    needs: 'A browser. A terminal helps.',
    exercises: ["Separating your change from someone else's outage", 'Contesting the obvious suspect', 'Routing around a dependency'],
  }),
  soon({
    key: 'after-the-cache-flush',
    title: 'After the cache flush',
    premise: 'A routine cache flush finished cleanly. Ten minutes later the database is on its knees and it is not getting better.',
    level: 'medium',
    kind: 'Capacity',
    alertSource: 'Alertmanager',
    minutes: 25,
    people: '2',
    needs: 'A browser. A terminal helps.',
    exercises: ['Reading a load that feeds itself', 'Why the first fix is not always enough', 'Choosing between waiting and acting'],
  }),
  soon({
    key: 'the-pool-that-ran-dry',
    title: 'The pool that ran dry',
    premise: 'Errors climb slowly for two hours after a release, then everything stops at once.',
    level: 'medium',
    kind: 'Deploy and config',
    alertSource: 'Sentry issue',
    minutes: 25,
    people: '2',
    needs: 'A browser.',
  }),
  soon({
    key: 'the-record-that-pointed-nowhere',
    title: 'The record that pointed nowhere',
    premise: 'One customer in five cannot reach the API. The other four see nothing wrong.',
    level: 'medium',
    kind: 'DNS',
    alertSource: 'Grafana alert',
    minutes: 20,
    people: '2',
    needs: 'A terminal with the AWS CLI.',
  }),
  soon({
    key: 'noisy-neighbour',
    title: 'Noisy neighbour',
    premise: 'Every customer is slow. One customer is very, very busy.',
    level: 'medium',
    kind: 'Capacity',
    alertSource: 'Datadog monitor',
    minutes: 20,
    people: '2',
    needs: 'A browser.',
  }),
  egressCascade.card,
  soon({
    key: 'the-loudest-alarm-is-lying',
    title: 'The loudest alarm is lying',
    premise: 'One alarm is screaming and has an obvious fix. Applying it changes nothing.',
    level: 'hard',
    kind: 'Misleading signals',
    alertSource: 'Coralogix alert',
    minutes: 35,
    people: '2',
    needs: 'A browser. A terminal helps.',
    exercises: ['Testing a hypothesis before acting on it', 'Voting "not relevant" and saying why', 'Finding the quiet signal'],
  }),
  soon({
    key: 'quiet-exfiltration',
    title: 'Quiet exfiltration',
    premise: 'Nothing is down. A security tool says a key that should be idle is very busy.',
    level: 'hard',
    kind: 'Security',
    alertSource: 'Security finding',
    minutes: 40,
    people: '2 or more',
    needs: 'A terminal with the AWS CLI.',
  }),
  soon({
    key: 'two-primaries',
    title: 'Two primaries',
    premise: 'A failover worked. Half the fleet did not get the message.',
    level: 'hard',
    kind: 'Data',
    alertSource: 'Opsgenie alert',
    minutes: 40,
    people: '2 or more',
    needs: 'A terminal with the AWS CLI.',
  }),
  soon({
    key: 'it-was-the-deploy-tool',
    title: 'It was the deploy tool',
    premise: 'Three unrelated services broke within an hour. They share nothing, except how they are shipped.',
    level: 'hard',
    kind: 'Source control',
    alertSource: 'GitHub deployment',
    minutes: 30,
    people: '2',
    needs: 'A browser.',
  }),
];

export const SCENARIO_LEVELS: readonly ScenarioLevel[] = ['easy', 'medium', 'hard'];

/** The playable scenario behind a card, or undefined for an unknown or coming-soon key. */
export function scenarioByKey(key: string): AnyPracticeScenario | undefined {
  return Object.prototype.hasOwnProperty.call(SCENARIOS, key) ? SCENARIOS[key] : undefined;
}

/** The card for a key, playable or not. */
export function cardByKey(key: string): ScenarioCard | undefined {
  return CATALOG.find((card) => card.key === key);
}

/** What the catalog says before the list: what is about to happen, in plain words. */
export const GENERAL_EXPLANATION: string[] = [
  'Pick a scenario and a sandbox is built for your team, loaded with that incident and an hour of its history.',
  'An alert fires and a real incident room opens, with Beacon already investigating.',
  'Everyone in your organization can join the same room and work on it together.',
  'Nothing real can break and nobody is paged.',
];

/** The stored state of any scenario, as the caller holds it. */
export type AnyPracticeState = PracticeState;
