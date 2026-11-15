// roomLinks.tsx — the room's links to things outside Landfall, as timeline rows.
//
// Two sources, both generic: the links the alert that opened the room carried
// (`incident.triggered.links`: a runbook, a dashboard, the alert's own page, a view another
// product rendered for it) and a view somebody linked later (`external.view.linked`). Landfall
// never embeds the page: each link opens in a new tab, and only http(s) ever becomes a link.
import React from 'react';
import type { IncidentEvent } from '../api/incidents';
import { isSafeHref } from './markdownNodes';

export interface RoomLink {
  url: string;
  label: string;
  /** `runbook` | `dashboard` | `alert` | `link` for a trigger link; absent for a linked view. */
  kind?: string;
}

/** The most links one row shows (the server caps a trigger at ten). */
const MAX_LINKS = 10;

function linkOf(raw: unknown): RoomLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const url = typeof r['url'] === 'string' ? r['url'].trim() : '';
  if (!isSafeHref(url)) return null;
  const label = typeof r['label'] === 'string' && r['label'].trim() ? r['label'].trim() : hostOf(url);
  const kind = typeof r['kind'] === 'string' && r['kind'] ? r['kind'] : undefined;
  return { url, label, ...(kind ? { kind } : {}) };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The safe links an `incident.triggered` row carried; `[]` for any other event. */
export function triggerLinksOf(e: Pick<IncidentEvent, 'type' | 'payload'>): RoomLink[] {
  if (e.type !== 'incident.triggered') return [];
  const links = (e.payload as { links?: unknown } | undefined)?.links;
  if (!Array.isArray(links)) return [];
  const out: RoomLink[] = [];
  for (const raw of links) {
    const link = linkOf(raw);
    if (link) out.push(link);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

/** The view an `external.view.linked` row points at, or null when its URL is not http(s). */
export function externalViewOf(e: Pick<IncidentEvent, 'type' | 'payload'>): (RoomLink & { source?: string }) | null {
  if (e.type !== 'external.view.linked') return null;
  const link = linkOf(e.payload);
  if (!link) return null;
  const source = (e.payload as { source?: unknown } | undefined)?.source;
  return { ...link, ...(typeof source === 'string' && source.trim() ? { source: source.trim() } : {}) };
}

/** Whether the event is one of the room's link rows (so the feed keeps it). */
export function isRoomLinkRow(e: Pick<IncidentEvent, 'type' | 'payload'>): boolean {
  return triggerLinksOf(e).length > 0 || externalViewOf(e) !== null;
}

const KIND_PREFIX: Record<string, string> = { runbook: 'Runbook', dashboard: 'Dashboard', alert: 'Alert' };

/** One outside link: opens in a new tab, never inside the room. */
export function RoomLinkAnchor({ link }: { link: RoomLink }): React.ReactElement {
  const prefix = link.kind ? KIND_PREFIX[link.kind] : undefined;
  const text = prefix && !link.label.toLowerCase().startsWith(prefix.toLowerCase()) ? `${prefix}: ${link.label}` : link.label;
  return (
    <a className="wr-sysline-link" href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
      {text} ↗
    </a>
  );
}

/** The anchors, separated by middle dots. */
export function RoomLinkList({ links }: { links: RoomLink[] }): React.ReactElement {
  return (
    <>
      {links.map((link, i) => (
        <React.Fragment key={link.url}>
          {i > 0 ? ' · ' : null}
          <RoomLinkAnchor link={link} />
        </React.Fragment>
      ))}
    </>
  );
}
