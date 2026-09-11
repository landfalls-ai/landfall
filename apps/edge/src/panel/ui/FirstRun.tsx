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

import type { AttachModeView } from './attach-modes';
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

/** The tier a one-click Install uses: the same `recommended` tier
 * `AttachModePicker` marks (never preselects — Rule 4 of `attach-modes.ts`),
 * chosen FOR the person here because a first-run wizard asking someone who
 * has never seen the product to pick a tier by name is not "no documentation
 * needed" (SC-015) — it is documentation, inline. They can change it later in
 * the ongoing picker, which this screen never replaces or hides. */
function recommendedTier(view: AttachModeView): TierId | undefined {
  return view.options.find((o) => o.recommended && o.selectable)?.tier;
}

interface FirstRunProps {
  views: AttachModeView[];
  /** Present once discovery has answered at least once — distinguishes "still
   * looking" from "looked, and found nothing", which read very differently on
   * a blank screen. */
  ready: boolean;
  attached?: Record<string, TierId | 'detached'>;
  onAttach(harnessId: string, tier: TierId): Promise<void>;
  onDone(): void;
}

export function FirstRun({ views, ready, attached, onAttach, onDone }: FirstRunProps): JSX.Element {
  return (
    <div className="edge-firstrun">
      <h1 className="edge-firstrun__title">Looking for AI harnesses</h1>
      <p className="edge-firstrun__lede">
        Landfall attaches to the coding agents already on this machine. Install the ones you use — you
        can change or add more any time from the main panel.
      </p>
      {!ready ? (
        <p className="edge-empty">Searching this machine…</p>
      ) : (
        <div className="edge-firstrun__grid">
          {views.map((view) => (
            <HarnessTile
              key={view.harnessId}
              view={view}
              installedTier={attached?.[view.harnessId]}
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

function HarnessTile({
  view,
  installedTier,
  onAttach,
}: {
  view: AttachModeView;
  installedTier: TierId | 'detached' | undefined;
  onAttach(harnessId: string, tier: TierId): Promise<void>;
}): JSX.Element {
  const [installing, setInstalling] = useState(false);
  const isInstalled = installedTier != null && installedTier !== 'detached';
  const tier = recommendedTier(view);

  const install = async (): Promise<void> => {
    if (!tier || installing) return;
    setInstalling(true);
    try {
      await onAttach(view.harnessId, tier);
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="edge-firstrun__tile" data-found={view.installed}>
      <span
        className="edge-firstrun__monogram"
        style={{ background: MONOGRAM_TONE[view.harnessId] ?? 'var(--fg-muted, #9aa1ac)' }}
        aria-hidden="true"
      >
        {monogram(view.displayName)}
      </span>
      <span className="edge-firstrun__name">{view.displayName}</span>
      {!view.installed ? (
        <span className="edge-firstrun__status edge-empty">Not found on this machine</span>
      ) : isInstalled ? (
        <Chip tone="success">✓ Installed</Chip>
      ) : tier ? (
        <button
          type="button"
          className="edge-firstrun__install"
          disabled={installing}
          onClick={() => void install()}
        >
          {installing ? 'Installing…' : 'Install'}
        </button>
      ) : (
        <span className="edge-firstrun__status edge-empty">{view.noOptionsReason ?? 'Unavailable'}</span>
      )}
    </div>
  );
}
