// RoomSearch — feature 20260921-101054-war-room-chat-context (FR-019,
// research R15). A small search box in the room header area: what the member
// types is sent (debounced, 300 ms) to `GET …/edge/context/search?q=`, the
// same search the CLI's `search_context` uses, so a member and their agent
// find the same rows. Up to ten hits render as snippet · author · time;
// choosing one scrolls the stream to that row and flashes it (the
// `.wr-row--flash` treatment ChatStream's own jumps use).
//
// String-render safe: nothing here touches `document` until a hit is chosen,
// and that access is guarded for a server render.
import React, { useEffect, useRef, useState } from 'react';
import { searchRoom, type RoomSearchHit } from '../api/warroom';
import { fmtTime } from '../lib/format';

export const SEARCH_DEBOUNCE_MS = 300;
export const MAX_HITS = 10;

/** Scroll the stream row with this seq into view and flash it. A no-op when
 * there is no document (SSR, tests) or the row is not on screen. */
export function jumpToSeq(seq: number): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.querySelector(`[data-seq="${seq}"]`);
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('wr-row--flash');
  setTimeout(() => el.classList.remove('wr-row--flash'), 1200);
  return true;
}

export interface RoomSearchResultsProps {
  hits: RoomSearchHit[];
  onJump: (seq: number) => void;
  /** The query the hits answer; an empty list for a non-empty query says so. */
  query: string;
}

/** The hit list, pure over its props so it string-renders with results. */
export function RoomSearchResults({ hits, onJump, query }: RoomSearchResultsProps): React.ReactElement | null {
  if (!query.trim()) return null;
  if (hits.length === 0) {
    return (
      <div className="wr-search-results wr-search-results--empty" data-testid="room-search-empty">
        No messages match “{query.trim()}”.
      </div>
    );
  }
  return (
    <ul className="wr-search-results" data-testid="room-search-results" role="listbox" aria-label="Search results">
      {hits.slice(0, MAX_HITS).map((h) => (
        <li key={h.seq} className="wr-search-hit" role="option" aria-selected={false}>
          <button type="button" className="wr-search-hit-btn" onClick={() => onJump(h.seq)} title="Jump to this message">
            <span className="wr-search-snippet">{h.snippet}</span>
            <span className="wr-search-meta">
              {h.by ? <span className="wr-search-by">{h.by}</span> : null}
              {h.occurredAt ? <span className="wr-search-time"> · {fmtTime(h.occurredAt)}</span> : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface RoomSearchProps {
  slug: string;
  incident: string;
  /** Override the jump (tests, hosts with their own scroller). */
  onJump?: (seq: number) => void;
  /** 2026-09-21 (the room bar): the box now opens from an icon, over the
   * bar's own content, so it takes the caret as it appears. */
  autoFocus?: boolean;
  /** Escape (or the bar's close control) hands the row back to the bar. */
  onClose?: () => void;
}

export function RoomSearch({ slug, incident, onJump, autoFocus, onClose }: RoomSearchProps): React.ReactElement {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<RoomSearchHit[]>([]);
  const [searched, setSearched] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setHits([]);
      setSearched('');
      setError(null);
      return undefined;
    }
    const id = ++latest.current;
    const t = setTimeout(() => {
      setBusy(true);
      searchRoom(slug, incident, query).then(
        (found) => {
          if (id !== latest.current) return;
          setHits(found);
          setSearched(query);
          setError(null);
          setBusy(false);
        },
        (err: unknown) => {
          if (id !== latest.current) return;
          setError(err instanceof Error ? err.message : String(err));
          setSearched(query);
          setBusy(false);
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q, slug, incident]);

  const jump = (seq: number): void => {
    if (onJump) onJump(seq);
    else jumpToSeq(seq);
    setOpen(false);
  };

  return (
    <div className={`wr-search${open ? ' wr-search--open' : ''}`} data-testid="room-search">
      <input
        type="search"
        className="wr-search-input"
        value={q}
        placeholder="Search the room…"
        aria-label="Search the room"
        // The box only exists once the member has just pressed ⌕, so the
        // caret belongs in it; it is never auto-focused on page load.
        autoFocus={autoFocus}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setQ('');
            setOpen(false);
            onClose?.();
          }
        }}
      />
      {open && q.trim() ? (
        <div className="wr-search-pop">
          {busy && searched !== q.trim() ? <div className="wr-search-results wr-search-results--busy">Searching…</div> : null}
          {error ? <div className="wr-search-results wr-search-results--empty">Search failed: {error}</div> : null}
          {!error && searched ? <RoomSearchResults hits={hits} query={searched} onJump={jump} /> : null}
        </div>
      ) : null}
    </div>
  );
}
