// parts.tsx: the small pieces the catalog dialog and the room's guide card
// share: the level pill, a value with a Copy button, a person's own agent
// link, and the inline "are you sure" that ends a demo.
import React from 'react';
import { Badge, Button } from '@landfall/warroom-ui';
import { createMyAgentLink, endPracticeRun, type AgentShareLink, type PracticeLevel } from './api';
import { expiryClock, levelLabel } from './catalog';

/** Level is the one place color carries meaning: easy green, medium amber, hard red. */
export function LevelPill({ level, guided }: { level: PracticeLevel; guided?: boolean }): React.ReactElement {
  return (
    <span className={`pr-pill pr-pill--${level}`} data-level={level}>
      {levelLabel(level)}
      {guided ? ' · guided' : ''}
    </span>
  );
}

export function DemoPill({ children = 'Demo' }: { children?: React.ReactNode }): React.ReactElement {
  return <Badge tone="accent">{children}</Badge>;
}

/** Copy to the clipboard, with a "Copied" that clears itself. The value stays
 * selectable when the clipboard is unavailable. */
export function useCopy(): { copied: boolean; copy: (text: string) => Promise<void> } {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = React.useCallback(async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return; // clipboard unavailable: the text is still on screen to select
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  }, []);
  return { copied, copy };
}

/**
 * One thing to copy: a label, the value, a Copy button. `block` shows several
 * lines (the sandbox access block, a prompt). Nothing makes the page scroll
 * sideways on a phone: prose wraps, shell lines scroll inside their own box.
 */
export function CopyField({
  label,
  value,
  block = false,
  code = false,
  testId,
  hideLabel = false,
}: {
  label: string;
  value: string;
  block?: boolean;
  /** Shell lines: kept whole, scrolling inside their own box when too long. Prose (a prompt) wraps. */
  code?: boolean;
  testId?: string;
  /** Keep the label for assistive technology only (a heading above already says it). */
  hideLabel?: boolean;
}): React.ReactElement {
  const { copied, copy } = useCopy();
  const id = React.useId();
  return (
    <div className={`pr-copy${block ? ' pr-copy--block' : ''}`} data-testid={testId}>
      <label className={hideLabel ? 'pr-sr' : 'ds-label'} htmlFor={block ? undefined : id} id={`${id}-label`}>
        {label}
      </label>
      <div className="pr-copy-row">
        {block ? (
          <pre className={`pr-code${code ? ' pr-code--lines' : ''}`} tabIndex={0} aria-labelledby={`${id}-label`}>
            {value}
          </pre>
        ) : (
          <input
            id={id}
            className="pr-copy-input"
            readOnly
            value={value}
            onFocus={(e) => e.currentTarget.select()}
          />
        )}
        <Button
          small
          variant="outline"
          onClick={() => void copy(value)}
          aria-label={`Copy ${label.toLowerCase()}`}
          data-testid={testId ? `${testId}-copy` : undefined}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <span className="pr-sr" role="status">
        {copied ? `${label} copied` : ''}
      </span>
    </div>
  );
}

/** Why each person makes their own: said once, wherever the link is offered. */
export const AGENT_LINK_WHY =
  'Each person creates their own link, because a link works once and joins the room as the person who created it.';

/**
 * A person's own join link for their coding agent, made when they ask for it
 * through the room's existing share-link route. Never made on mount: a link
 * is a single-use credential with a 15 minute life.
 */
export function AgentLinkBox({
  slug,
  incidentId,
  buttonLabel = 'Create my link',
}: {
  slug: string;
  incidentId: string;
  buttonLabel?: string;
}): React.ReactElement {
  const [link, setLink] = React.useState<AgentShareLink | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    // StrictMode mounts, cleans up and mounts again in development. Without this
    // reset the flag stays false and every async result is dropped.
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const create = async (): Promise<void> => {
    if (creating) return;
    setCreating(true);
    setFailed(false);
    try {
      const next = await createMyAgentLink(slug, incidentId);
      if (alive.current) setLink(next);
    } catch {
      if (alive.current) setFailed(true);
    } finally {
      if (alive.current) setCreating(false);
    }
  };

  const expires = expiryClock(link?.expiresAt);
  return (
    <div className="pr-agent" data-testid="practice-agent-link">
      <p className="pr-note">
        Paste it into your own coding agent (Claude Code, Codex, or any agent with MCP) and it joins this room as you.{' '}
        {AGENT_LINK_WHY}
      </p>
      {link && (
        <>
          <CopyField label="Your agent link" value={link.shareUrl} testId="practice-agent-link-value" hideLabel />
          <p className="pr-note" data-testid="practice-agent-link-expiry">
            Works once.{expires ? ` Expires at ${expires}.` : ''}
          </p>
        </>
      )}
      {failed && (
        <p className="pr-error" role="alert">
          The link could not be created. Try again.
        </p>
      )}
      <div>
        <Button
          small
          variant={link ? 'outline' : 'primary'}
          onClick={() => void create()}
          disabled={creating}
          data-testid="practice-agent-link-create"
        >
          {creating ? 'Creating' : link ? 'Create a new link' : buttonLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * "End demo", with the confirmation inline: ending closes the room for
 * everyone in it, so it takes a second, deliberate press. No browser dialog.
 */
export function EndDemoControl({
  slug,
  runId,
  onEnded,
  small = true,
}: {
  slug: string;
  runId: string;
  onEnded: () => void;
  small?: boolean;
}): React.ReactElement {
  const [confirming, setConfirming] = React.useState(false);
  const [ending, setEnding] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    // StrictMode mounts, cleans up and mounts again in development. Without this
    // reset the flag stays false and every async result is dropped.
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const end = async (): Promise<void> => {
    if (ending) return;
    setEnding(true);
    setFailed(false);
    try {
      await endPracticeRun(slug, runId);
      if (alive.current) setConfirming(false);
      onEnded();
    } catch {
      if (alive.current) setFailed(true);
    } finally {
      if (alive.current) setEnding(false);
    }
  };

  if (!confirming) {
    return (
      <Button small={small} variant="outline" onClick={() => setConfirming(true)} data-testid="practice-end">
        End demo
      </Button>
    );
  }
  return (
    <div className="pr-confirm" role="group" aria-label="End this demo" data-testid="practice-end-confirm">
      <span className="pr-confirm-text">
        End this demo for everyone? The sandbox is removed and the room is closed and kept as a record.
      </span>
      <span className="pr-confirm-actions">
        <Button small variant="danger" onClick={() => void end()} disabled={ending} data-testid="practice-end-yes">
          {ending ? 'Ending' : 'Yes, end the demo'}
        </Button>
        <Button small variant="outline" onClick={() => setConfirming(false)} disabled={ending} data-testid="practice-end-no">
          Keep it running
        </Button>
      </span>
      {failed && (
        <span className="pr-error" role="alert">
          The demo could not be ended. Try again.
        </span>
      )}
    </div>
  );
}
