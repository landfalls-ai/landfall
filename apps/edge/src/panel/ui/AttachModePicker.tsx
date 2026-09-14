// AttachModePicker.tsx — the investigator chooses how Landfall attaches to each
// harness (Landfall Edge T130; FR-033, US5 AS3).
//
// ⚠️ THE COPY AND THE RULES ARE IN `attach-modes.ts`; THIS FILE IS THE VISUAL
// HALF. Same split as `attach-modes.ts`/`guardrail-view.ts` record, for the
// same reason: FR-033's "including loss of the harness's native interface" is
// a requirement, and a requirement that lives only in a JSX string is one a
// refactor deletes without failing anything.
//
// ⚠️ REVISED 2026-09-14 (specs/20260914-090029-edge-desktop-parity, T062;
// panel-navigation §5; senior review F22). This file used to say "TRADEOFFS
// ARE NOT BEHIND A DISCLOSURE" and render every harness's every tier on one
// long page. That rule is now HALF reversed, deliberately: CHOOSING A
// HARNESS is navigation — the Attach page is a grid of tiles
// (`AttachGrid.tsx`), and a tile opens a sheet (`AttachSheet.tsx`) — but the
// CHOSEN harness's tradeoffs stay exactly as unhidden as before: inside the
// sheet, `HarnessCard` below renders every tier with its tradeoffs inline,
// on every tier, including the recommended one (FR-017/FR-018). What a person
// must not have to click to see is the cost of the tier they are about to
// pick; what they should not have to scroll past is eight harnesses' worth of
// it to find their own.
//
// The other visual decisions, unchanged:
//
//   • PER HARNESS, ALWAYS. FR-033 says the choice is per harness, and it has to
//     be: an investigator can reasonably run Claude Code through Landfall and
//     leave Cursor alone. One global switch would force the highest-cost answer
//     onto every tool they own.
//   • AN UNAVAILABLE TIER IS SHOWN, DISABLED, WITH ITS REASON. Hiding it turns
//     "your Codex hooks are switched off" into "Landfall does not support
//     Codex". One of those is a ten-second fix.
//   • THE RECOMMENDED TIER IS MARKED, NOT PRESELECTED. Nothing here is chosen on
//     the investigator's behalf: attaching changes where they work and, at the
//     Default tier, writes to a file they own.
//   • MEASURED CAVEATS SIT WITH THE TIER THEY BELONG TO. "Cursor's adapter does
//     not accept embedded context" is a fact about THIS machine (T002 probed it)
//     and belongs next to the Full option on the Cursor card, not in a footnote
//     about ACP.
//
// `AttachModePicker` itself (the one-long-page composition) is kept for
// `FirstRun`-era callers and tests; the Attach page no longer mounts it.
import { useState, type JSX } from 'react';

import { Card, Chip, SectionLabel } from '@landfall/warroom-ui';

import type { AttachHostView, AttachModeOption, AttachModeView } from './attach-modes';
import type { TierId } from '../../daemon/harness/discover';
import type { ComponentStatus } from '../../daemon/ipc/protocol';
import { HostCard } from './HostCard';

export interface AttachModePickerProps {
  views: AttachModeView[];
  /**
   * Third-party HOSTS that spawn Edge (feature 20260905-104436, T039). Shown
   * after the harness cards, present or not — an absent host is listed with
   * its reason for the same reason an unavailable tier is (Rule 3).
   */
  hosts?: AttachHostView[];
  onAttachHost?(hostId: string, channelId: string): Promise<void>;
  onDetachHost?(hostId: string): Promise<void>;
  /** The tier currently attached per harness, from `status.attach`. Absent means
   * detached, which is the honest first-run state. */
  attached?: Record<string, TierId | 'detached'>;
  /**
   * Attach this harness at this tier. Returns when the daemon has DURABLY
   * accepted the request — not when it has succeeded, which is a different thing
   * and arrives back through `status`.
   */
  onAttach(harnessId: string, tier: TierId): Promise<void>;
}

export function AttachModePicker({
  views,
  hosts,
  attached,
  onAttach,
  onAttachHost,
  onDetachHost,
}: AttachModePickerProps): JSX.Element {
  return (
    <section className="edge-attach">
      <SectionLabel>How Landfall attaches</SectionLabel>
      {views.map((view) => (
        <HarnessCard
          key={view.harnessId}
          view={view}
          attached={attached?.[view.harnessId]}
          onAttach={onAttach}
        />
      ))}
      {hosts && hosts.length > 0 && onAttachHost && onDetachHost ? (
        <>
          <SectionLabel>Through another app</SectionLabel>
          {hosts.map((host) => (
            <HostCard key={host.hostId} view={host} onAttachHost={onAttachHost} onDetachHost={onDetachHost} />
          ))}
        </>
      ) : null}
    </section>
  );
}

export function HarnessCard({
  view,
  attached,
  onAttach,
  cli,
  onInstallCli,
}: {
  view: AttachModeView;
  attached?: TierId | 'detached';
  onAttach: AttachModePickerProps['onAttach'];
  /** The `landfall-cli` row of `components` (self-install §3, T090): the
   * install's progress, read from the daemon, never from the click. */
  cli?: ComponentStatus;
  /** Start the one-click CLI install for this harness. */
  onInstallCli?(): Promise<void>;
}): JSX.Element {
  const [pending, setPending] = useState(false);
  // ⚠️ A REJECTED ATTACH IS NOT A SILENT NO-OP. Found live (2026-09-11) via
  // `FirstRun.tsx`'s identical bug: `App.tsx`'s `onAttachHarness` now THROWS
  // on `{outcome: 'rejected-locally'}` rather than resolving quietly (see its
  // own comment), specifically so a click that the daemon declines is
  // distinguishable from one that is still pending or one that worked. This
  // card used to have no `catch` at all — the click discarded via
  // `void attach(...)` below turned a decline into an unhandled promise
  // rejection nobody could see.
  const [error, setError] = useState<string | undefined>();

  const attach = async (tier: TierId): Promise<void> => {
    setPending(true);
    setError(undefined);
    try {
      await onAttach(view.harnessId, tier);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The attach was declined.');
    } finally {
      // Not cleared on success, for `DecisionsPanel`'s reason: the attached tier
      // arrives back through `status`, and flipping the card optimistically
      // would make this panel a second opinion about what the daemon is doing.
      setPending(false);
    }
  };

  const install = async (): Promise<void> => {
    if (!onInstallCli) return;
    setPending(true);
    setError(undefined);
    try {
      await onInstallCli();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The install was declined.');
    } finally {
      setPending(false);
    }
  };

  return (
    <Card>
      <header className="edge-attach__harness">
        <span className="edge-attach__name">{view.displayName}</span>
        {view.installed ? null : <Chip>not installed</Chip>}
        {attached && attached !== 'detached' ? <Chip tone="success">attached: {attached}</Chip> : null}
      </header>

      {/* T090: a harness that is not here says where it comes from. Edge never
          fetches a third-party harness; the link opens in the browser. */}
      {!view.installed && view.obtainFrom ? (
        <p className="edge-attach__obtain">
          Not installed —{' '}
          <a href={view.obtainFrom.url} target="_blank" rel="noopener noreferrer">
            get it from {view.obtainFrom.vendor}
          </a>
        </p>
      ) : null}

      {/* Shown for every harness, not only the Default tier: an investigator
          deciding whether to let Landfall write anything should be able to see
          WHERE before they agree, not after. */}
      <p className="edge-attach__config">Its configuration: {view.configPath}</p>

      {/* ⚠️ T173 — AN ATTACH PRECONDITION, ABOVE THE TIER CARDS AND NOT BELOW
          THEM. A responder's own `allowedTools` allow-rules auto-approve a tool
          call BEFORE the guardrail is consulted (`FINDINGS.md` §3 measured four
          running unbrokered), so a Full-tier attach on this harness can fail
          OPEN, SILENTLY. Landfall does not edit their configuration — FR-036 —
          so the only honest thing it can do is say so before they choose. */}
      {view.preconditions.length > 0 ? (
        <ul className="edge-attach__preconditions" role="status">
          {view.preconditions.map((precondition) => (
            <li key={precondition}>{precondition}</li>
          ))}
        </ul>
      ) : null}

      {view.noOptionsReason ? (
        <p className="edge-attach__none">{view.noOptionsReason}</p>
      ) : (
        view.options.map((option) => (
          <TierOption
            key={option.tier}
            option={option}
            pending={pending}
            onAttach={() => void attach(option.tier)}
            {...(option.installable === 'landfall-cli' && onInstallCli ? { cli, onInstall: () => void install() } : {})}
          />
        ))
      )}
      {error ? (
        <p className="edge-attach__error" role="status">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

function TierOption({
  option,
  pending,
  onAttach,
  cli,
  onInstall,
}: {
  option: AttachModeOption;
  pending: boolean;
  onAttach: () => void;
  /** Present when this tier's one missing piece is the CLI Edge can install. */
  cli?: ComponentStatus;
  onInstall?: () => void;
}): JSX.Element {
  return (
    <div className={`edge-attach__tier edge-attach__tier--${option.tier}`}>
      <div className="edge-attach__tier-head">
        <span className="edge-attach__tier-label">{option.label}</span>
        {option.recommended ? <Chip tone="accent">best available here</Chip> : null}
        {/* ⚠️ T174 (2) — WHETHER A REFUSAL AT THIS TIER ACTUALLY BLOCKS, READ
            FROM DISCOVERY AND NEVER FROM THE TIER'S NAME. A harness whose hooks
            are advisory-only must not be presented as enforcing, and this is the
            screen where the investigator is told BEFORE an incident rather than
            during one. */}
        {option.guardrailEnforcement === 'blocking' ? (
          <Chip tone="success">guardrails block</Chip>
        ) : option.guardrailEnforcement === 'advisory' ? (
          <Chip tone="warning">guardrails record only</Chip>
        ) : null}
      </div>
      <p className="edge-attach__tier-summary">{option.summary}</p>

      {/* FR-033's clause, rendered inline and never behind a disclosure. */}
      <ul className="edge-attach__tradeoffs">
        {option.tradeoffs.map((tradeoff) => (
          <li key={tradeoff}>{tradeoff}</li>
        ))}
      </ul>

      {/* What THIS machine will actually do (T002's measured matrix, carried
          through discovery). Kept visually distinct from the tradeoffs: one is
          a property of the tier, the other of the laptop it is running on. */}
      {option.measuredCaveats.length > 0 ? (
        <ul className="edge-attach__measured">
          {option.measuredCaveats.map((caveat) => (
            <li key={caveat}>{caveat}</li>
          ))}
        </ul>
      ) : null}

      {option.selectable ? (
        <button type="button" disabled={pending} onClick={onAttach}>
          Attach at this level
        </button>
      ) : onInstall ? (
        /* T090 (self-install §3): the one unavailability Edge resolves itself.
           The button is the offer; the line under it is the daemon's own
           progress (`components`), never this component's guess. The
           registration step is the CLI's, and it may open the browser once to
           sign the CLI in — said before the click, not discovered after. */
        <div className="edge-attach__install" data-state={cli?.state ?? 'absent'}>
          <button type="button" disabled={pending || cli?.state === 'installing'} onClick={onInstall}>
            {cli?.state === 'installing' ? 'Installing the landfall CLI…' : 'Install the landfall CLI'}
          </button>
          <p className="edge-attach__install-note">
            {cli?.state === 'installing'
              ? cli.reason ?? 'working'
              : cli?.state === 'failed'
                ? cli.reason ?? 'the install failed'
                : 'Downloads the pinned release and registers it with this harness; your browser may open once so the CLI can sign in.'}
          </p>
        </div>
      ) : (
        <p className="edge-attach__unavailable">{option.unavailableReason}</p>
      )}
    </div>
  );
}
