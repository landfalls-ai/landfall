// CopyCode: a value a person has to paste somewhere else (a redirect URI, a SCIM
// base URL), shown as selectable code with a Copy button (specs/20261018-ui-overhaul,
// T062). The code stays visible and selectable when the clipboard is not available
// (an insecure origin, a locked-down host): the button then says so instead of
// pretending.
import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@landfall/warroom-ui';
import './settings.css';

interface CopyCodeProps {
  value: string;
  /** What the value is, for the button's accessible name ("Copy redirect URI"). */
  what: string;
}

/** How long "Copied" stays on the button, in ms. */
const COPIED_MS = 1800;

export function CopyCode({ value, what }: CopyCodeProps): React.ReactElement {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy(): Promise<void> {
    let next: 'copied' | 'failed' = 'failed';
    try {
      await navigator.clipboard.writeText(value);
      next = 'copied';
    } catch {
      next = 'failed';
    }
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), COPIED_MS);
  }

  return (
    <div className="st-uri-row">
      <code className="st-code">{value}</code>
      <Button variant="outline" small aria-label={`Copy ${what}`} onClick={() => void copy()}>
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy' : 'Copy'}
      </Button>
    </div>
  );
}
