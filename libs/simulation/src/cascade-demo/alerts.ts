// cascade-demo alerts: the two alarms the host acts on, as a pure step over one
// closed minute. The live process prints what this returns; nothing here does I/O.
//
//   5xx       Global 5xx above 5% for 2 minutes: the outage.
//   payments  authorizations below 50% for 2 minutes while Global 5xx is 15% or
//             less: checkout is serving and payments are failing (the aftershock,
//             or fix B applied before fix A). In that band it takes precedence over
//             the 5xx rule, so the degraded state is announced as what it is.

import { CASCADE } from './refs';

export type AlertKey = '5xx' | 'payments';

export interface AlertCounters {
  over5xx: number;
  under5xx: number;
  authLow: number;
  authOk: number;
}

export const FRESH_COUNTERS: AlertCounters = { over5xx: 0, under5xx: 0, authLow: 0, authOk: 0 };

export interface AlertAction {
  kind: 'raise' | 'clear';
  key: AlertKey;
  text: string;
}

/** Fold one closed minute into the counters and say what to raise or clear. `firing` is updated in place. */
export function stepAlerts(counters: AlertCounters, firing: Set<string>, minute: { global5xx: number; authSuccessPct: number }): { counters: AlertCounters; actions: AlertAction[] } {
  const next: AlertCounters = {
    over5xx: minute.global5xx > 5 ? counters.over5xx + 1 : 0,
    under5xx: minute.global5xx < 5 ? counters.under5xx + 1 : 0,
    authLow: minute.authSuccessPct < 50 ? counters.authLow + 1 : 0,
    authOk: minute.authSuccessPct > 90 ? counters.authOk + 1 : 0,
  };
  const actions: AlertAction[] = [];
  const degradedBand = minute.global5xx <= 15;
  if (next.authLow >= 2 && degradedBand && !firing.has('payments')) {
    firing.add('payments');
    actions.push({
      kind: 'raise',
      key: 'payments',
      text: `[SEV3] payments AuthorizationSuccessRate ${minute.authSuccessPct.toFixed(0)}% below 50% for 2 minutes. Checkout is serving; card payments are failing.`,
    });
  } else if (next.over5xx >= 2 && !firing.has('5xx') && !(degradedBand && firing.has('payments'))) {
    firing.add('5xx');
    actions.push({
      kind: 'raise',
      key: '5xx',
      text: `[SEV2] CloudFront ${CASCADE.distributionId} Global 5xxErrorRate ${minute.global5xx.toFixed(1)}% above 5% for 2 minutes, every edge region. Runbook: web-edge 5xx at the CDN.`,
    });
  }
  if (next.under5xx >= 3 && firing.delete('5xx')) actions.push({ kind: 'clear', key: '5xx', text: 'Global 5xx back under 5% for 3 minutes' });
  if (next.authOk >= 3 && firing.delete('payments')) actions.push({ kind: 'clear', key: 'payments', text: 'payment authorizations back above 90% for 3 minutes' });
  return { counters: next, actions };
}
