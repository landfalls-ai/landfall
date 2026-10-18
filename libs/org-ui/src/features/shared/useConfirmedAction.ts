// useConfirmedAction: the state a confirm dialog needs while the thing it asks about happens.
//
// A destructive or approving action asked from a dialog (archive a schedule or a policy, delete a
// rule, approve auto-paging) used to close the dialog and fire the mutation, so a failure showed up
// as a page-level notice somewhere else. This keeps the dialog in charge: `run` awaits the action,
// reports whether it succeeded, and holds the reason when it did not, so the caller closes the
// dialog only on success and passes `busy` and `error` straight to `ConfirmDialog`. One hook for
// every confirm that does real work: the on-call panels, Connected assistants and API keys
// (specs/20261018-ui-overhaul review of phase 4).
import { useCallback, useEffect, useRef, useState } from 'react';
import { humanizeApiError } from '../org/apiErrors';

export interface ConfirmedAction {
  busy: boolean;
  error: string | null;
  /** Runs `action`; true when it resolved. A rejection becomes `error` (humanized, else `fallback`). */
  run: (action: () => unknown, fallback: string) => Promise<boolean>;
  /** Forget a previous failure: the question is being asked again, or dropped. */
  reset: () => void;
}

export function useConfirmedAction(): ConfirmedAction {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(async (action: () => unknown, fallback: string): Promise<boolean> => {
    setError(null);
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e) {
      if (alive.current) setError(humanizeApiError(e, fallback));
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);

  const reset = useCallback(() => setError(null), []);
  return { busy, error, run, reset };
}
