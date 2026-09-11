// FirstRun.tsx — the first-launch harness setup screen (operator directive,
// 2026-09-11).
//
// ⚠️ NO NEW DISCOVERY OR ATTACH LOGIC LIVES HERE. Every fact on screen —
// whether a harness is installed on this machine, which tier is recommended,
// whether attaching actually succeeded — is exactly what `attach-modes.ts`
// (T130, FR-033) and the daemon's real `attach` verb already compute for the
// ongoing `AttachModePicker`. This file is a SECOND, SIMPLER PRESENTATION of
// that same data for the one-time setup moment: one tile per harness, one
// button, the recommended tier only — not a second source of truth for
// whether a harness is actually attached. `App.tsx` passes it the same
// `attachViews`/`attached`/`onAttach` it already threads to
// `AttachModePicker`, so there is exactly one place either screen could ever
// disagree with the daemon, and it isn't this file.
//
// "Installed" (green) is read from `attached`, which mirrors
// `state.status.attach` — the daemon's OWN durable record of what it
// accepted, refreshed by the same `refresh()` `onAttach` already calls. A
// tile therefore never claims installed optimistically; it claims it once the
// daemon has said so back, the same guarantee `DecisionsPanel`'s vote buttons
// rely on for the same reason (`App.tsx`'s own comment on `onVote`).
import { useState, type JSX } from 'react';

import { Chip } from '@landfall/warroom-ui';

import { autoInstallTier, type AttachModeView } from './attach-modes';
import type { TierId } from '../../daemon/harness/discover';

/** One fixed color per harness, not a hash of its name — a hash would
 * reassign colors the moment a ninth harness is added to the registry, which
 * is exactly the kind of silent drift `attach-modes.ts`'s own header warns
 * against for its copy. An id missing from this map (a new harness, added to
 * `discover.ts` before this file catches up) gets the same neutral tone
 * every unmapped id gets — never a crash, never a blank tile. */
const MONOGRAM_TONE: Record<string, string> = {
  'claude-code': '#da7756',
  cursor: '#6e56cf',
  vscode: '#2f7dc4',
  codex: '#10a37f',
  'claude-desktop': '#da7756',
  windsurf: '#00b4a6',
  'gemini-cli': '#4285f4',
  copilot: '#8957e5',
};

function monogram(displayName: string): string {
  // First letter of up to two words — "Claude Code" -> "CC", "Cursor" -> "C".
  const words = displayName.split(' ').filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}


/** The registry's current size (`discover.ts`'s `HARNESSES.length`), copied
 * as a literal rather than imported: `discover.ts` reads `node:fs`/`node:os`/
 * `node:path`, none of which exist in this sandboxed browser renderer, so
 * only ITS TYPES may cross into this file (`TierId`, above) — never its
 * runtime code. Used only to size the skeleton grid while discovery is still
 * running; a harness added to the registry without updating this constant
 * shows one skeleton tile short for one release, never a crash. */
const HARNESS_COUNT = 8;

interface FirstRunProps {
  views: AttachModeView[];
  /** Present once discovery has answered at least once — distinguishes "still
   * looking" from "looked, and found nothing", which read very differently on
   * a blank screen. */
  ready: boolean;
  attached?: Record<string, TierId | 'detached'>;
  /** A harness's own icon, as a `data:` URL, keyed by harness id — absent for
   * a harness with no GUI app bundle to read one from (see
   * `daemon/harness/icons.ts`'s header on why that is a real, accepted limit
   * rather than something to fill in with a guess). */
  icons?: Record<string, string>;
  onAttach(harnessId: string, tier: TierId): Promise<void>;
  onDone(): void;
}

export function FirstRun({ views, ready, attached, icons, onAttach, onDone }: FirstRunProps): JSX.Element {
  return (
    <div className="edge-firstrun">
      <h1 className="edge-firstrun__title">Looking for AI harnesses</h1>
      <p className="edge-firstrun__lede">
        Landfall attaches to the coding agents already on this machine. Install the ones you use — you
        can change or add more any time from the main panel.
      </p>
      {!ready ? (
        <SkeletonGrid />
      ) : (
        <div className="edge-firstrun__grid">
          {views.map((view) => (
            <HarnessTile
              key={view.harnessId}
              view={view}
              installedTier={attached?.[view.harnessId]}
              iconUrl={icons?.[view.harnessId]}
              onAttach={onAttach}
            />
          ))}
        </div>
      )}
      <button type="button" className="edge-firstrun__next" onClick={onDone}>
        Next
      </button>
    </div>
  );
}

/**
 * A skeleton grid, not a spinner — this session's research into how mature
 * Electron apps (Slack/Discord/VS Code-class) present a bounded wait found
 * skeleton/shimmer to be the named, current-best-practice pattern
 * specifically for the case that applies here: the SHAPE of what's arriving
 * is already known (exactly `HARNESS_COUNT` tiles), only the CONTENT of each
 * one is pending. A spinner communicates "something is happening"; a
 * skeleton communicates "this specific thing is arriving" — the truer
 * statement when the shape is known. `aria-hidden` on each block: the
 * meaningful state for a screen reader is the "Searching this machine…"
 * label below, not eight identical decorative rectangles.
 */
function SkeletonGrid(): JSX.Element {
  return (
    <>
      <p className="edge-empty" role="status">
        Searching this machine…
      </p>
      <div className="edge-firstrun__grid" aria-hidden="true">
        {Array.from({ length: HARNESS_COUNT }, (_, i) => (
          <div key={i} className="edge-firstrun__skeleton-tile">
            <div className="edge-firstrun__skeleton-block" style={{ width: 40, height: 40 }} />
            <div className="edge-firstrun__skeleton-block" style={{ width: '70%', height: 14 }} />
            <div className="edge-firstrun__skeleton-block" style={{ width: '45%', height: 22 }} />
          </div>
        ))}
      </div>
    </>
  );
}

/** The monogram fallback, or a harness's own extracted icon when one exists
 * (`daemon/harness/icons.ts`) — one fixed-size box, two possible contents,
 * so a tile never resizes depending on which it got (`panel.css`'s shared
 * `.edge-firstrun__monogram, .edge-firstrun__icon` sizing rule). */
function HarnessIcon({ harnessId, displayName, iconUrl }: {
  harnessId: string;
  displayName: string;
  iconUrl: string | undefined;
}): JSX.Element {
  if (iconUrl) {
    return <img className="edge-firstrun__icon" src={iconUrl} alt="" aria-hidden="true" />;
  }
  return (
    <span
      className="edge-firstrun__monogram"
      style={{ background: MONOGRAM_TONE[harnessId] ?? 'var(--fg-muted, #9aa1ac)' }}
      aria-hidden="true"
    >
      {monogram(displayName)}
    </span>
  );
}

function HarnessTile({
  view,
  installedTier,
  iconUrl,
  onAttach,
}: {
  view: AttachModeView;
  installedTier: TierId | 'detached' | undefined;
  iconUrl: string | undefined;
  onAttach(harnessId: string, tier: TierId): Promise<void>;
}): JSX.Element {
  const [installing, setInstalling] = useState(false);
  // ⚠️ NOT SILENT ANYMORE. Found live (2026-09-11): clicking Install when the
  // daemon rejects the attach (`onAttach` throws — see `App.tsx`'s
  // `onAttachHarness`, which turns a `{outcome: 'rejected-locally', reason}`
  // WriteAck into a real exception specifically so this can't happen again)
  // used to revert the button to "Install" with zero indication anything was
  // tried, let alone why it failed. A person watching that has no way to
  // distinguish "nothing happened" from "it failed for a reason" from "it's
  // about to happen" — this state is what tells them apart.
  const [error, setError] = useState<string | undefined>();
  const isInstalled = installedTier != null && installedTier !== 'detached';
  const tier = autoInstallTier(view);

  const install = async (): Promise<void> => {
    if (!tier || installing) return;
    setInstalling(true);
    setError(undefined);
    try {
      await onAttach(view.harnessId, tier);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not install — try again from the main panel.');
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="edge-firstrun__tile" data-found={view.installed}>
      <HarnessIcon harnessId={view.harnessId} displayName={view.displayName} iconUrl={iconUrl} />
      <span className="edge-firstrun__name">{view.displayName}</span>
      {!view.installed ? (
        <span className="edge-firstrun__status edge-empty">Not found on this machine</span>
      ) : isInstalled ? (
        <Chip tone="success">✓ Installed</Chip>
      ) : tier ? (
        <>
          <button
            type="button"
            className="edge-firstrun__install"
            disabled={installing}
            onClick={() => void install()}
          >
            {installing ? 'Installing…' : 'Install'}
          </button>
          {error ? <span className="edge-firstrun__status edge-firstrun__error">{error}</span> : null}
        </>
      ) : view.options.some((o) => o.tier === 'full' && o.selectable) ? (
        // Found is true, but the ONLY selectable tier is Full — which, per
        // `autoInstallTier`'s own header, this screen cannot one-click
        // install (it needs a live ACP session from the investigator's own
        // editor). Say that plainly rather than "Unavailable", which would
        // be a real, avoidable lie: the harness IS attachable, just not from
        // here.
        <span className="edge-firstrun__status edge-empty">Set up from the main panel</span>
      ) : (
        <span className="edge-firstrun__status edge-empty">{view.noOptionsReason ?? 'Unavailable'}</span>
      )}
    </div>
  );
}
