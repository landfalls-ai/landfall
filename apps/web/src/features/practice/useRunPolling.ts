// useRunPolling — follow one demo run while it is being prepared.
//
// `POST runs` answers at once with the run in `preparing`; the sandbox, the
// alert and the room are built behind it. This asks `GET runs/:id` every two
// seconds until the run is `running` or `failed`, and stops when the
// component goes away. It gives up after three minutes (the server fails a
// run stuck in `preparing` after two, so by then something else is wrong)
// and says so; `retry()` starts another three minute watch.
//
// Each request is sent two seconds after the previous ANSWER, never on a
// fixed tick, so a slow answer cannot stack requests. One failed read is not
// the run failing: it is skipped and the next one is tried.
import React from 'react';
import { getPracticeRun, type RunView } from './api';

export const POLL_MS = 2000;
export const GIVE_UP_MS = 3 * 60 * 1000;

export function useRunPolling(
  slug: string,
  run: RunView | null,
  onUpdate: (run: RunView) => void,
): { timedOut: boolean; retry: () => void } {
  const [timedOut, setTimedOut] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const update = React.useRef(onUpdate);
  update.current = onUpdate;

  const runId = run?.id ?? null;
  const preparing = run?.state === 'preparing';

  React.useEffect(() => {
    if (!runId || !preparing) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const deadline = Date.now() + GIVE_UP_MS;
    setTimedOut(false);

    const tick = async (): Promise<void> => {
      if (stopped) return;
      if (Date.now() >= deadline) {
        setTimedOut(true);
        return;
      }
      try {
        const next = await getPracticeRun(slug, runId);
        if (stopped) return;
        update.current(next);
        if (next.state !== 'preparing') return; // the effect ends itself on the state change
      } catch {
        if (stopped) return;
      }
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    timer = setTimeout(() => void tick(), POLL_MS);

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [slug, runId, preparing, attempt]);

  return { timedOut, retry: () => setAttempt((n) => n + 1) };
}
