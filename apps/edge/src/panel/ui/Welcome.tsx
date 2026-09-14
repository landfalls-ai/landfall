// Welcome.tsx — the panel's landing page once first-run is done
// (specs/20260911-153730-org-signin-dashboard, revised 2026-09-13, operator
// directive: "a Slack-like multi-page onboarding", not everything on one
// scrolling page).
//
// ⚠️ A HERO, NOT A STATUS BAR. `OrgSessionBar.tsx`'s own header still applies
// to that component — the thin bar it renders inside the signed-in Shell is
// deliberately minimal — but a person who has never signed in sees THIS
// screen first: one clear primary action, full attention, the way Slack's
// own "Sign in to a workspace" screen reads before any channel list exists.
//
// ⚠️ STILL NO NEW CREDENTIAL FAMILY, AND STILL A BROWSER HANDOFF. This screen
// adds no auth mechanism of its own — `onSignIn` is the exact same
// `org.signIn` verb `OrgSessionBar` already called, which opens the user's
// real organization's login page (password or SSO, whichever that org
// configured) in the system browser. Edge stays exactly as credential-free
// as `main.tsx`'s header says it always was; only the PRESENTATION of the
// button that starts that handoff changed.
//
// ⚠️ JOINING BY LINK STAYS REACHABLE WITHOUT AN ACCOUNT (FR-008). A teammate
// who only has a `/j/<code>` link and no Landfall account must still be able
// to paste it here and land in the war room — sign-in unlocks the dashboard
// below, it is never a gate in front of the thing that already worked.
import { useState, type JSX } from 'react';

import { JoinFlow } from './JoinFlow';

export interface WelcomeProps {
  onSignIn(): Promise<void>;
  onJoin(code: string): Promise<void>;
}

export function Welcome({ onSignIn, onJoin }: WelcomeProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const handleSignIn = async (): Promise<void> => {
    setPending(true);
    setError(undefined);
    try {
      await onSignIn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be completed.');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="edge-welcome">
      <div className="edge-welcome__hero">
        <div className="edge-welcome__mark" aria-hidden="true">
          L
        </div>
        <h1 className="edge-welcome__title">Welcome to Landfall</h1>
        <p className="edge-welcome__lede">
          Sign in to see every incident and postmortem your organization has, without opening a
          browser. Your harness and any war room you join by link work the same either way.
        </p>
        <button type="button" className="edge-welcome__primary" disabled={pending} onClick={() => void handleSignIn()}>
          {pending ? 'Opening your browser…' : 'Sign in to your organization'}
        </button>
        {error ? (
          <p className="edge-org-session__error" role="status">
            {error}
          </p>
        ) : null}
      </div>

      <div className="edge-welcome__divider">
        <span>or</span>
      </div>

      <div className="edge-welcome__join">
        <JoinFlow onJoin={onJoin} />
      </div>
    </div>
  );
}
