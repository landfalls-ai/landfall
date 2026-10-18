// idpSteps: where an identity provider is on the way to being usable, as the
// three steps the settings page shows (specs/20261018-ui-overhaul, T062):
// Connect, Test, Activate. Exactly one step is "next" until the provider is
// active, and only the next step carries the primary button.
//
// The order is the server's own rule (FR-005, `TenantIdpService.activate`): a
// provider is usable by everyone only after the administrator has personally
// finished a real sign-in through it. Status names come from `TenantIdpView`:
//   draft     saved, not validated          -> Connect is next
//   verified  validated; no test yet        -> Test is next
//   verified  validated and tested          -> Activate is next
//   active    in use                        -> nothing is next
//   disabled  switched off; the way back is a fresh validation -> Connect is next
// Pure, so the table of states is a unit test.
import type { TenantIdpView } from '../../api';

export type IdpStepId = 'connect' | 'test' | 'activate';
export type IdpStepState = 'done' | 'next' | 'todo';

export interface IdpStep {
  id: IdpStepId;
  label: string;
  state: IdpStepState;
}

const LABELS: Record<IdpStepId, string> = { connect: 'Connect', test: 'Test', activate: 'Activate' };

export function idpSteps(provider: Pick<TenantIdpView, 'status' | 'testedAt'> | null): IdpStep[] {
  const states = ((): [IdpStepState, IdpStepState, IdpStepState] => {
    if (!provider) return ['next', 'todo', 'todo'];
    switch (provider.status) {
      case 'active':
        return ['done', 'done', 'done'];
      case 'verified':
        return provider.testedAt ? ['done', 'done', 'next'] : ['done', 'next', 'todo'];
      case 'draft':
      case 'disabled':
      default:
        return ['next', 'todo', 'todo'];
    }
  })();
  const ids: IdpStepId[] = ['connect', 'test', 'activate'];
  return ids.map((id, i) => ({ id, label: LABELS[id], state: states[i] }));
}

/** True when the connection form is the next thing to do and so is shown open, not behind "Replace". */
export function connectIsNext(provider: Pick<TenantIdpView, 'status' | 'testedAt'> | null): boolean {
  return idpSteps(provider)[0].state === 'next';
}

/** The status badge's words and tone for a provider's status. */
export function idpStatusBadge(status: TenantIdpView['status']): { label: string; tone: 'success' | 'accent' | 'neutral' | 'warning' } {
  switch (status) {
    case 'active':
      return { label: 'Active', tone: 'success' };
    case 'verified':
      return { label: 'Validated', tone: 'accent' };
    case 'disabled':
      return { label: 'Disabled', tone: 'warning' };
    case 'draft':
    default:
      return { label: 'Not validated', tone: 'neutral' };
  }
}
