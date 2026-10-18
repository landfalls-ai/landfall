// The chat composer: a multi-line box, circular send, and one dashed "try:"
// hint chip. Messages are appended to the incident timeline as chat.message
// events.
//
// Feature 20260921-101054 (US2, T027):
//   - FR-013: a `<textarea>` that grows to six rows; Enter sends, Shift+Enter
//     inserts a newline.
//   - FR-015: `replyTo` renders a "replying to <name>: <preview>" line with a
//     cancel, and the message carries `inReplyToSeq`. ChatStream/RoomPanel set
//     it; this component only displays and forwards it.
//   - FR-014: pasting an image, or a block of text (long or log-like), shares
//     it as an incident artifact (`POST …/artifacts`, base64) and attaches it
//     to the message as `attachments[]`; the text may then be empty. The
//     upload policy is pre-checked here for a friendly inline error; the
//     server (`libs/artifacts/src/policy.ts`) stays the source of truth.
//   - FR-012: `@` opens `MentionPicker`; the chosen name is inserted as
//     `@Name` and recorded in `mentions[]` on the payload.
//   - FR-034: `readOnly` renders nothing (RoomPanel already skips it; the
//     component is safe on its own too).
//
// Guidance (FR-021's addressing policy replaces feature 20260818-202035's
// "Beacon answers every message here"): mention @Beacon to ask; a question no
// one answers gets a reply; past incidents live in the Company second brain.
// specs/20261018-ui-overhaul (T042): that sentence used to be a two-line footer
// under every composer; it moved to an InfoTip beside the + button, and from there into
// the Beacon popover of the room bar (`BEACON_ADDRESSING_TIP`), which already holds how
// Beacon listens, so the empty room stays within SC-005's fifteen controls. The "try"
// suggestion shows only while the stream is empty, the second collapse chevron is gone
// (the room bar holds the one), and the placeholder fits a phone.
//
// Feature 20260921-101054 (US3, T039/T049):
//   - FR-022: a `+` control opens the attach menu — Repository, Component,
//     Source, Time window (presets and a custom range), Artifact, Past
//     incident — and choosing one calls `onAttach`; the `@` picker's
//     `entities` are the same components, repositories and sources, and
//     picking one both inserts the mention AND attaches it (`onPickEntity`).
//   - FR-027: `parseSteering` recognises "@Beacon focus on …" (and look at /
//     check / start with) so `RoomPanel` can record `steer.recorded`
//     alongside the message. The composer itself renders nothing extra.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Chip, Tooltip } from '../ds';
import { shareArtifact } from '../api/artifacts';
import type { ContextAttachInput } from '../api/warroom';
import { useWarroomStore } from './state/warroomStore';
import type { ComposerAttachment, ComposerMention, ComposerSendInput } from './hooks/useComposer';
import type { ContextEntities, ContextEntity } from './hooks/useContextEntities';
import { ATTACHMENT_KIND_LABEL, ATTACHMENT_KIND_MARK } from './ContextStrip';
import {
  MentionPicker,
  activeMentions,
  insertMention,
  mentionCandidates,
  mentionQueryAt,
  stepIndex,
  type MentionCandidateSource,
  type PlacedMention,
} from './MentionPicker';
import './composer.css';

// Design revision 2026-09-03: one hint, not a row of chips plus a paragraph.
export const HINT = 'What changed in the last hour?';

/** The textarea grows with the draft up to this many rows (FR-013). */
export const COMPOSER_MAX_ROWS = 6;

/**
 * Paste thresholds (FR-014): text this long, or with this many lines, is a
 * block (a log excerpt, a stack trace, a config) and becomes an artifact
 * rather than a wall of chat.
 */
export const PASTE_TEXT_MAX_CHARS = 1200;
export const PASTE_TEXT_MAX_LINES = 8;

/**
 * The client-side mirror of `libs/artifacts/src/policy.ts` (5 MiB, the
 * allowlisted types). Mirrored rather than imported: this lib ships in the
 * Edge bundle and takes no server-side lib dependency for two constants; the
 * server enforces the real policy on every upload regardless.
 */
export const PASTE_MAX_BYTES = 5 * 1024 * 1024;
export const PASTE_ALLOWED_TYPES: ReadonlySet<string> = new Set([
  'text/html',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
]);

export interface ComposerReplyTo {
  seq: number;
  name: string;
  preview: string;
}

// --- steering (FR-027, research R14) ---------------------------------------

/** `steer.recorded.focus` is capped at 500 chars (`contracts/events.md`). */
export const STEER_FOCUS_MAX = 500;

/** "@Beacon focus on the 13:58 deploy" / "@agent, look at …" / "check …" /
 * "start with …". Group 3 is the focus. The server re-validates that the
 * message is directed; this is the client's reading only. */
export const STEERING_PATTERN = /^@(beacon|agent)\b[\s,:]*(focus on|look at|check|start with)\s+([\s\S]+)/i;

/** The focus a sent message gives the investigator, or null when it is not
 * a steering message. Trimmed, one line, ≤ 500 chars. */
export function parseSteering(text: string): string | null {
  const m = STEERING_PATTERN.exec(text.trim());
  if (!m) return null;
  const focus = m[3].replace(/\s+/g, ' ').trim().slice(0, STEER_FOCUS_MAX).trim();
  return focus.length > 0 ? focus : null;
}

// --- the attach menu (FR-022) ----------------------------------------------

export type WindowPreset = 'last-30m' | 'last-2h' | 'since-trigger';

export const WINDOW_PRESETS: Array<{ id: WindowPreset; label: string }> = [
  { id: 'last-30m', label: 'Last 30 minutes' },
  { id: 'last-2h', label: 'Last 2 hours' },
  { id: 'since-trigger', label: 'Since the trigger' },
];

/** The absolute window a preset means right now (the spec stores absolute
 * bounds; "since the trigger" needs the room's first event time and is
 * unavailable without it). */
export function windowPreset(preset: WindowPreset, now: Date = new Date(), triggeredAt?: string): ContextAttachInput | null {
  const until = now.toISOString();
  switch (preset) {
    case 'last-30m':
      return { kind: 'window', ref: { since: new Date(now.getTime() - 30 * 60_000).toISOString(), until }, label: 'Last 30 minutes' };
    case 'last-2h':
      return { kind: 'window', ref: { since: new Date(now.getTime() - 2 * 3_600_000).toISOString(), until }, label: 'Last 2 hours' };
    case 'since-trigger': {
      if (!triggeredAt) return null;
      const t = new Date(triggeredAt);
      if (Number.isNaN(t.getTime()) || t.getTime() > now.getTime()) return null;
      return { kind: 'window', ref: { since: t.toISOString(), until }, label: 'Since the trigger' };
    }
  }
}

/** A custom range from two `datetime-local` values; null unless ordered. */
export function customWindow(sinceLocal: string, untilLocal: string): ContextAttachInput | null {
  const since = new Date(sinceLocal);
  const until = new Date(untilLocal);
  if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime()) || since.getTime() >= until.getTime()) return null;
  return { kind: 'window', ref: { since: since.toISOString(), until: until.toISOString() } };
}

export const ATTACH_MENU_MAX = 12;

/** Case-insensitive name filter, prefix matches first, capped. */
export function filterEntities(list: readonly ContextEntity[], query: string, max: number = ATTACH_MENU_MAX): ContextEntity[] {
  const q = query.trim().toLowerCase();
  const matched = q ? list.filter((e) => e.name.toLowerCase().includes(q)) : [...list];
  matched.sort((a, b) => {
    const ap = q && a.name.toLowerCase().startsWith(q) ? 0 : 1;
    const bp = q && b.name.toLowerCase().startsWith(q) ? 0 : 1;
    return ap - bp;
  });
  return matched.slice(0, max);
}

type AttachMenuLevel = 'root' | ContextAttachInput['kind'];

const ATTACH_MENU_ROOT: Array<{ kind: ContextAttachInput['kind']; hint: (c: ContextEntities) => string }> = [
  { kind: 'repo', hint: (c) => `${c.repos.length}` },
  { kind: 'component', hint: (c) => `${c.components.length}` },
  { kind: 'source', hint: (c) => `${c.sources.length}` },
  { kind: 'window', hint: () => '' },
  { kind: 'artifact', hint: (c) => `${c.artifacts.length}` },
  { kind: 'past_incident', hint: (c) => `${c.pastIncidents.length}` },
];

interface AttachMenuProps {
  context: ContextEntities;
  onAttach: (input: ContextAttachInput) => void;
  onClose: () => void;
  /** Opens directly on one kind (the tests, and a keyboard shortcut later). */
  initialLevel?: AttachMenuLevel;
}

/** The `+` menu: six kinds at the root; a kind lists its items (filterable),
 * the window kind its presets and a custom range. */
export function AttachMenu({ context, onAttach, onClose, initialLevel = 'root' }: AttachMenuProps): React.ReactElement {
  const [level, setLevel] = useState<AttachMenuLevel>(initialLevel);
  const [query, setQuery] = useState('');
  const [since, setSince] = useState('');
  const [until, setUntil] = useState('');

  const choose = (input: ContextAttachInput | null): void => {
    if (!input) return;
    onAttach(input);
    onClose();
  };

  const listFor = (kind: ContextAttachInput['kind']): readonly ContextEntity[] => {
    switch (kind) {
      case 'repo':
        return context.repos;
      case 'component':
        return context.components;
      case 'source':
        return context.sources;
      case 'artifact':
        return context.artifacts;
      case 'past_incident':
        return context.pastIncidents;
      default:
        return [];
    }
  };

  if (level === 'root') {
    return (
      <div className="wr-attach-menu" role="menu" aria-label="Attach context" data-testid="attach-menu">
        <div className="wr-attach-menu-head">Add to the incident&apos;s context</div>
        {ATTACH_MENU_ROOT.map((item) => (
          <button
            type="button"
            key={item.kind}
            role="menuitem"
            className="wr-attach-item"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery('');
              setLevel(item.kind);
            }}
          >
            <span>
              <span className="wr-attach-item-mark" aria-hidden="true">
                {ATTACHMENT_KIND_MARK[item.kind]}
              </span>
              {ATTACHMENT_KIND_LABEL[item.kind]}
            </span>
            <span className="wr-attach-item-hint">{item.hint(context)}</span>
          </button>
        ))}
      </div>
    );
  }

  const head = (
    <div className="wr-attach-menu-head">
      <button type="button" className="wr-attach-menu-back" onClick={() => setLevel('root')} aria-label="Back" title="Back">
        ‹
      </button>
      {ATTACHMENT_KIND_LABEL[level]}
    </div>
  );

  if (level === 'window') {
    return (
      <div className="wr-attach-menu" role="menu" aria-label="Attach a time window" data-testid="attach-menu-window">
        {head}
        {WINDOW_PRESETS.map((p) => {
          const input = windowPreset(p.id, new Date(), context.triggeredAt);
          return (
            <button
              type="button"
              key={p.id}
              role="menuitem"
              className="wr-attach-item"
              disabled={!input}
              title={input ? undefined : 'The room has no trigger time yet'}
              onClick={() => choose(windowPreset(p.id, new Date(), context.triggeredAt))}
            >
              <span>{p.label}</span>
            </button>
          );
        })}
        <div className="wr-attach-custom">
          <label htmlFor="wr-attach-since">since</label>
          <input id="wr-attach-since" className="wr-attach-when" type="datetime-local" value={since} onChange={(e) => setSince(e.target.value)} />
          <label htmlFor="wr-attach-until">until</label>
          <input id="wr-attach-until" className="wr-attach-when" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
          <Button small variant="outline" disabled={!customWindow(since, until)} onClick={() => choose(customWindow(since, until))}>
            Attach range
          </Button>
        </div>
      </div>
    );
  }

  const items = filterEntities(listFor(level), query);
  const searchable = level === 'past_incident' || level === 'component' || listFor(level).length > ATTACH_MENU_MAX;
  return (
    <div className="wr-attach-menu" role="menu" aria-label={`Attach a ${ATTACHMENT_KIND_LABEL[level].toLowerCase()}`} data-testid={`attach-menu-${level}`}>
      {head}
      {searchable && (
        <input
          className="wr-attach-filter"
          type="search"
          value={query}
          placeholder={level === 'past_incident' ? 'Search by title…' : 'Filter…'}
          aria-label={level === 'past_incident' ? 'Search past incidents by title' : 'Filter'}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
      )}
      {items.length === 0 ? (
        <div className="wr-attach-empty">{query ? 'No match.' : `Nothing to attach: no ${ATTACHMENT_KIND_LABEL[level].toLowerCase()} is available.`}</div>
      ) : (
        items.map((e) => (
          <button type="button" key={e.id} role="menuitem" className="wr-attach-item" title={e.name} onClick={() => choose(e.attach)}>
            <span className="wr-ctxstrip-text">{e.name}</span>
          </button>
        ))
      )}
    </div>
  );
}

interface ComposerProps {
  /**
   * Always called with a `ComposerSendInput` object. Declared as a METHOD
   * over the union on purpose (method parameters are bivariant): `RoomPanel`
   * still passes the pre-feature `(text: string) => void` and forwards it to
   * `useComposer().send`, which accepts both shapes at runtime; a
   * property-typed callback would fail that call site until it is widened.
   */
  onSend(input: string | ComposerSendInput): void;
  sending: boolean;
  /** FR-015: set by ChatStream/RoomPanel when a reply is being composed. */
  replyTo?: ComposerReplyTo;
  onCancelReply?: () => void;
  /** FR-034: a read-only viewer gets no composer at all. */
  readOnly?: boolean;
  /** Needed for pastes (the artifact upload route); without them a paste is plain text. */
  slug?: string;
  incident?: string;
  /** FR-012 mention candidates; Beacon is always offered. */
  people?: MentionCandidateSource['people'];
  agents?: MentionCandidateSource['agents'];
  /** FR-012 (US3): components, repositories and sources for the `@` picker.
   * Derived from `context.mentionable` when `context` is given. */
  entities?: MentionCandidateSource['entities'];
  /** FR-022: what the `+` menu offers. Without it the control is not shown. */
  context?: ContextEntities;
  /** FR-022: a menu choice or an entity mention attaches this to the room. */
  onAttach?: (input: ContextAttachInput) => void;
  /** Another room error (a reaction, a steer, a mapping), shown inline. */
  error?: string | null;
  /** The send path's own error (`useComposer().error`): shown inline, and a
   * send that ends with it puts its text back. */
  sendError?: string | null;
  /**
   * Show the "try" suggestion. It belongs to an EMPTY stream only (T042): once the room has
   * talked, a canned question under the box is noise. The caller knows the stream; absent
   * means hidden.
   */
  showTry?: boolean;
}

/** The composer's placeholder: short enough for a 390px phone (T042). */
export const COMPOSER_PLACEHOLDER = 'Message the room, @ to mention';

/** Rows for the textarea: one per line of the draft, clamped to the max (FR-013). */
export function rowsFor(draft: string, max: number = COMPOSER_MAX_ROWS): number {
  const lines = draft.split('\n').length;
  return Math.max(1, Math.min(max, lines));
}

export type PasteKind = 'image' | 'text-block' | null;

/** What a paste becomes: an image artifact, a text artifact, or plain typing. */
export function classifyPaste(
  text: string,
  files: ReadonlyArray<{ type: string }>,
  limits: { maxChars?: number; maxLines?: number } = {},
): PasteKind {
  if (files.some((f) => f.type.startsWith('image/'))) return 'image';
  const maxChars = limits.maxChars ?? PASTE_TEXT_MAX_CHARS;
  const maxLines = limits.maxLines ?? PASTE_TEXT_MAX_LINES;
  if (text.length > maxChars) return 'text-block';
  if (text.split('\n').length > maxLines) return 'text-block';
  return null;
}

/** The composer's pre-check of the upload policy; the server re-checks. */
export function checkPastePolicy(contentType: string, size: number): string | null {
  const ct = contentType.split(';')[0].trim().toLowerCase();
  if (size <= 0) return 'Nothing to attach: the paste was empty.';
  if (size > PASTE_MAX_BYTES) return `That paste is over the ${PASTE_MAX_BYTES / (1024 * 1024)} MiB attachment limit.`;
  if (!PASTE_ALLOWED_TYPES.has(ct)) return `"${ct || 'unknown'}" is not an attachable type.`;
  return null;
}

/**
 * FR-014: which of a pasted clipboard's image files pass the paste policy —
 * screened BEFORE any of them is read into memory. Generic over anything
 * File-shaped (`type`/`size`) so it is unit-testable with a plain object,
 * no DOM/File API needed.
 *
 * 2026-09-21 review (non-blocking): `onPaste` used to call every image
 * file's `file.arrayBuffer()` unconditionally and only run `checkPastePolicy`
 * afterward, inside `attachBytes` — so an oversized or disallowed image was
 * buffered into memory before the paste was found out to be refused anyway.
 */
export function screenPastedImages<F extends { type: string; size: number }>(
  files: readonly F[],
): { accepted: F[]; problem: string | null } {
  const accepted: F[] = [];
  let problem: string | null = null;
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    const p = checkPastePolicy(file.type, file.size);
    if (p) {
      if (!problem) problem = p;
      continue;
    }
    accepted.push(file);
  }
  return { accepted, problem };
}

/** `paste-<timestamp>.<ext>`; the timestamp is filesystem-safe. */
export function pasteArtifactName(contentType: string, at: Date = new Date()): string {
  const stamp = at.toISOString().replace(/[:.]/g, '-').replace(/Z$/, '');
  const ext = contentType === 'image/png' ? 'png'
    : contentType === 'image/jpeg' ? 'jpg'
    : contentType === 'image/gif' ? 'gif'
    : contentType === 'image/webp' ? 'webp'
    : 'txt';
  return `paste-${stamp}.${ext}`;
}

/** Base64 of raw bytes, chunked so a multi-MiB image does not blow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

/** Truncates a reply preview to one short line. */
/** What a send carried, kept until it settles so a refused one can be put back. */
export interface LastSend {
  text: string;
  attachments: ComposerAttachment[];
}

/**
 * After a send this composer started has settled: what to put back in the box,
 * or null. Only when it failed and the person has not started typing again.
 * The draft used to be cleared the moment Enter was pressed, so a refused send
 * (the edge's rate limit, a dropped connection) took the message with it and
 * nothing said so.
 */
export function draftToRestore(
  wasSending: boolean,
  sending: boolean,
  sendError: string | null | undefined,
  draft: string,
  last: LastSend | null,
): LastSend | null {
  if (!wasSending || sending || !sendError || !last) return null;
  return draft.trim() === '' ? last : null;
}

export function replyPreview(text: string, max = 80): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

interface PendingUpload {
  key: number;
  name: string;
  contentType: string;
}

export function Composer({
  onSend,
  sending,
  replyTo,
  onCancelReply,
  readOnly,
  slug,
  incident,
  people,
  agents,
  entities,
  context,
  onAttach,
  error,
  sendError,
  showTry = false,
}: ComposerProps): React.ReactElement | null {
  const [draft, setDraft] = useState('');
  const [caret, setCaret] = useState(0);
  // BLOCKING 4 (2026-09-21 review): each pick's position, not just the
  // mention itself — see `PlacedMention`'s own doc comment in MentionPicker.tsx.
  const [placedMentions, setPlacedMentions] = useState<PlacedMention[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const uploadKey = useRef(0);
  const lastSend = useRef<LastSend | null>(null);
  const wasSending = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachRef = useRef<HTMLDivElement>(null);
  // Feature 20260921-092354 (FR-022): a widget's "Ask Beacon about this widget"
  // places a reference here without sending. Consumed on MOUNT as well as on
  // change: when the chat was collapsed this component did not exist, so the
  // request may predate it (design review finding 10).
  // Merge note (20260921-101054): the input this used to focus is now the
  // textarea below, so the ref and the caret state are this feature's; the
  // prefill behaviour itself is unchanged.
  const prefill = useWarroomStore((s) => s.composerPrefill);
  const consumedNonce = useRef(0);
  useEffect(() => {
    if (!prefill || prefill.nonce === consumedNonce.current) return;
    consumedNonce.current = prefill.nonce;
    setDraft(prefill.text);
    const end = prefill.text.length;
    setCaret(end);
    const el = textareaRef.current;
    if (el) {
      el.focus();
      try {
        el.setSelectionRange(end, end);
      } catch {
        /* a detached or unsupported element simply keeps the caret it had */
      }
    }
  }, [prefill]);

  // FR-012: the picker's entities come from the room's context lists when
  // given, else from the explicit prop (the pre-US3 shape).
  const pickerEntities = useMemo<MentionCandidateSource['entities']>(
    () => (context ? context.mentionable.map((e) => ({ id: e.id, name: e.name, kind: e.kind })) : entities),
    [context, entities],
  );

  const open = useMemo(() => mentionQueryAt(draft, caret), [draft, caret]);
  const candidates = useMemo(
    () => (open ? mentionCandidates({ people, agents, entities: pickerEntities }, open.query) : []),
    [open, people, agents, pickerEntities],
  );

  // The attach menu closes on Escape or a click outside it.
  useEffect(() => {
    if (!attachOpen) return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setAttachOpen(false);
    };
    const onPointerDown = (e: MouseEvent): void => {
      if (attachRef.current && !attachRef.current.contains(e.target as Node)) setAttachOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [attachOpen]);
  useEffect(() => {
    setActiveIndex(0);
  }, [open?.query]);

  // A reply target arriving from the stream should land the cursor here.
  useEffect(() => {
    if (replyTo) textareaRef.current?.focus();
  }, [replyTo?.seq]);

  // A send that ends refused puts its text and attachments back.
  useEffect(() => {
    if (sending) {
      wasSending.current = true;
      return;
    }
    const back = draftToRestore(wasSending.current, sending, sendError, draft, lastSend.current);
    wasSending.current = false;
    lastSend.current = null;
    if (!back) return;
    setDraft(back.text);
    setCaret(back.text.length);
    setAttachments(back.attachments);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when a send settles, not on each keystroke
  }, [sending, sendError]);

  // Something to send: text or an attachment, or an upload in flight.
  const hasContent = draft.trim().length > 0 || attachments.length > 0 || uploads.length > 0;
  const canSend = !sending && uploads.length === 0 && (draft.trim().length > 0 || attachments.length > 0);

  const submit = (): void => {
    if (!canSend) return;
    const text = draft.trim();
    const input: ComposerSendInput = { text };
    if (replyTo) input.inReplyToSeq = replyTo.seq;
    if (attachments.length > 0) input.attachments = attachments;
    const active = activeMentions(text, placedMentions);
    if (active.length > 0) input.mentions = active;
    lastSend.current = { text, attachments };
    onSend(input);
    setDraft('');
    setCaret(0);
    setPlacedMentions([]);
    setAttachments([]);
    setPasteError(null);
    onCancelReply?.();
  };

  const pick = (mention: ComposerMention): void => {
    if (!open) return;
    const next = insertMention(draft, open.start, mention);
    setDraft(next.text);
    setCaret(next.caret);
    setPlacedMentions((prev) => [...prev, { mention, start: open.start }]);
    // FR-022: an entity mention is one action with two effects — the mention
    // text, and the attachment the entity stands for.
    if (mention.kind === 'entity' && context && onAttach) {
      const entity = context.mentionable.find((e) => e.id === mention.id);
      if (entity) onAttach(entity.attach);
    }
    const el = textareaRef.current;
    if (el) {
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(next.caret, next.caret);
      });
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (open && candidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => stepIndex(i, 1, candidates.length));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => stepIndex(i, -1, candidates.length));
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(candidates[Math.min(activeIndex, candidates.length - 1)]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setCaret(open.start); // closes the picker without touching the text
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Escape' && replyTo) {
      onCancelReply?.();
    }
  };

  const attachBytes = useCallback(
    async (bytes: Uint8Array, contentType: string): Promise<void> => {
      if (!slug || !incident) return;
      const problem = checkPastePolicy(contentType, bytes.byteLength);
      if (problem) {
        setPasteError(problem);
        return;
      }
      const name = pasteArtifactName(contentType);
      const key = ++uploadKey.current;
      setPasteError(null);
      setUploads((u) => [...u, { key, name, contentType }]);
      try {
        const shared = await shareArtifact(slug, incident, { name, contentType, base64: bytesToBase64(bytes) });
        setAttachments((a) => [...a, { artifactId: shared.artifactId, name: shared.filename || name, contentType: shared.contentType || contentType }]);
      } catch (err) {
        setPasteError(err instanceof Error ? err.message : 'Could not attach the paste.');
      } finally {
        setUploads((u) => u.filter((x) => x.key !== key));
      }
    },
    [slug, incident],
  );

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    if (!slug || !incident) return; // no upload route known: plain paste
    const files = Array.from(e.clipboardData?.files ?? []);
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const kind = classifyPaste(text, files);
    if (!kind) return;
    e.preventDefault();
    if (kind === 'image') {
      // 2026-09-21 review (non-blocking): screened BEFORE any read.
      const { accepted, problem } = screenPastedImages(files);
      if (problem) setPasteError(problem);
      for (const file of accepted) {
        void file.arrayBuffer().then((buf) => attachBytes(new Uint8Array(buf), file.type));
      }
      return;
    }
    void attachBytes(new TextEncoder().encode(text), 'text/plain');
  };

  if (readOnly) return null;

  const inlineError = pasteError ?? sendError ?? error ?? null;

  return (
    <div className="wr-composer">
      {replyTo && (
        <div className="wr-reply-line" data-testid="composer-reply">
          <span className="wr-reply-label">replying to</span>
          <b>{replyTo.name}</b>
          <span className="wr-reply-preview">: {replyPreview(replyTo.preview)}</span>
          <button type="button" className="wr-reply-cancel" onClick={onCancelReply} aria-label="Cancel reply" title="Cancel reply">
            ×
          </button>
        </div>
      )}
      {(attachments.length > 0 || uploads.length > 0) && (
        <div className="wr-attach-row">
          {attachments.map((a) => (
            <span key={a.artifactId} className="wr-attach-chip">
              <span className="wr-attach-name">{a.name}</span>
              <button
                type="button"
                className="wr-attach-remove"
                aria-label={`Remove ${a.name}`}
                title="Remove attachment"
                onClick={() => setAttachments((prev) => prev.filter((x) => x.artifactId !== a.artifactId))}
              >
                ×
              </button>
            </span>
          ))}
          {uploads.map((u) => (
            <span key={u.key} className="wr-attach-chip is-pending" aria-busy="true">
              <span className="wr-attach-name">{u.name}</span>
              <span className="wr-attach-state">attaching…</span>
            </span>
          ))}
        </div>
      )}
      <div className="wr-composer-box">
        {open && candidates.length > 0 && (
          <MentionPicker candidates={candidates} activeIndex={activeIndex} onPick={pick} onHover={setActiveIndex} />
        )}
        <div className="wr-composer-row">
          {context && onAttach && (
            <div className="wr-attach" ref={attachRef}>
              <Tooltip content="Add context" side="top">
                <button
                  type="button"
                  className="wr-attach-btn"
                  aria-label="Add context"
                  aria-haspopup="menu"
                  aria-expanded={attachOpen}
                  onClick={() => setAttachOpen((v) => !v)}
                >
                  +
                </button>
              </Tooltip>
              {attachOpen && <AttachMenu context={context} onAttach={onAttach} onClose={() => setAttachOpen(false)} />}
            </div>
          )}
          <textarea
            ref={textareaRef}
            className="wr-textarea"
            rows={rowsFor(draft)}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
            }}
            onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={
              attachments.length > 0
                ? 'Add a caption, or just send'
                : COMPOSER_PLACEHOLDER
            }
            aria-label="Message"
          />
          {/* Nothing to send: the button holds its place but is not drawn or reachable (`hidden`, with the
              space kept in warroom.css), so an empty room has no inert control; Enter still sends. */}
          <button type="button" className="wr-send" onClick={submit} disabled={!canSend} hidden={!hasContent} title="Send (Enter)">
            ↑
          </button>
        </div>
      </div>
      {inlineError && (
        <div className="wr-composer-error" role="alert">
          {inlineError}
        </div>
      )}
      {showTry && (
        <div className="wr-composer-try">
          <Chip dashed onClick={() => setDraft(HINT)}>
            try: "{HINT}"
          </Chip>
        </div>
      )}
    </div>
  );
}
