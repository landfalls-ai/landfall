// ContactPrompt — the reminder banner (specs/20261017-oncall-contact-details,
// FR-002, M7). Banner only, never a modal over a live room. Mounted in the web
// shell and in the desktop app's organization pages; the caller passes
// `enabled={false}` for guest and edge-scoped sessions. "Not now" hides it for
// the session; saving the details removes it for good.
import React, { useEffect, useRef, useState } from 'react';
import { Button, LinkButton } from '@landfall/warroom-ui';
import { href } from '../../host';
import { dismissContactReminder, isContactReminderDismissed, shouldRemind, useContactPrompt } from './useContactPrompt';
import './contact.css';

export const REMINDER_TEXT = "Tell us how to reach you when you're on call.";

/** The banner's height, published on the root so a toast can sit above it. */
export const BANNER_HEIGHT_VAR = '--ct-banner-h';

export function ContactBanner({ slug, onDismiss }: { slug: string; onDismiss: () => void }): React.ReactElement {
  const target = href.me(slug, 'contact');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty(BANNER_HEIGHT_VAR, `${el.offsetHeight}px`));
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty(BANNER_HEIGHT_VAR);
    };
  }, []);
  return (
    <div ref={ref} className="ct-banner" role="status" data-testid="contact-banner">
      <span className="ct-banner-text">{REMINDER_TEXT}</span>
      <span className="ct-banner-actions">
        {/* The ds LinkButton hands the click to the host's link handler, as every other in-app link does. */}
        <LinkButton variant="primary" small href={target}>
          Add contact details
        </LinkButton>
        <Button small variant="ghost" onClick={onDismiss}>
          Not now
        </Button>
      </span>
    </div>
  );
}

/** While the banner shows, the page gets room at its bottom so no page action is covered. */
export const BANNER_ROOM_CLASS = 'ct-has-banner';

export function ContactPrompt({ slug, enabled = true, hidden = false }: { slug: string; enabled?: boolean; hidden?: boolean }): React.ReactElement | null {
  const data = useContactPrompt(slug, enabled);
  const [, bump] = useState(0);
  const showing = !hidden && shouldRemind(data, isContactReminderDismissed(slug));
  useEffect(() => {
    if (!showing) return undefined;
    document.documentElement.classList.add(BANNER_ROOM_CLASS);
    return () => document.documentElement.classList.remove(BANNER_ROOM_CLASS);
  }, [showing]);
  if (!showing) return null;
  return (
    <ContactBanner
      slug={slug}
      onDismiss={() => {
        dismissContactReminder(slug);
        bump((n) => n + 1);
      }}
    />
  );
}
