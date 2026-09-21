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
// Guidance line (FR-021's addressing policy replaces feature 20260818-202035's
// "Beacon answers every message here"): mention @Beacon to ask; a question no
// one answers gets a reply; past incidents live in Org Memory, not here.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chip } from '../ds';
import { shareArtifact } from '../api/artifacts';
import { useWarroomStore } from './state/warroomStore';
import type { ComposerAttachment, ComposerMention, ComposerSendInput } from './hooks/useComposer';
import {
  MentionPicker,
  activeMentions,
  insertMention,
  mentionCandidates,
  mentionQueryAt,
  stepIndex,
  type MentionCandidateSource,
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
  /** US3 will supply components/repositories/sources. Empty by default. */
  entities?: MentionCandidateSource['entities'];
  /** An error from the send path (`useComposer().error`), shown inline. */
  error?: string | null;
}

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
  error,
}: ComposerProps): React.ReactElement | null {
  const [draft, setDraft] = useState('');
  const [caret, setCaret] = useState(0);
  const [mentions, setMentions] = useState<ComposerMention[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const uploadKey = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);

  const open = useMemo(() => mentionQueryAt(draft, caret), [draft, caret]);
  const candidates = useMemo(
    () => (open ? mentionCandidates({ people, agents, entities }, open.query) : []),
    [open, people, agents, entities],
  );
  useEffect(() => {
    setActiveIndex(0);
  }, [open?.query]);

  // A reply target arriving from the stream should land the cursor here.
  useEffect(() => {
    if (replyTo) textareaRef.current?.focus();
  }, [replyTo?.seq]);

  const canSend = !sending && uploads.length === 0 && (draft.trim().length > 0 || attachments.length > 0);

  const submit = (): void => {
    if (!canSend) return;
    const text = draft.trim();
    const input: ComposerSendInput = { text };
    if (replyTo) input.inReplyToSeq = replyTo.seq;
    if (attachments.length > 0) input.attachments = attachments;
    const active = activeMentions(text, mentions);
    if (active.length > 0) input.mentions = active;
    onSend(input);
    setDraft('');
    setCaret(0);
    setMentions([]);
    setAttachments([]);
    setPasteError(null);
    onCancelReply?.();
  };

  const pick = (mention: ComposerMention): void => {
    if (!open) return;
    const next = insertMention(draft, open.start, open.query, mention);
    setDraft(next.text);
    setCaret(next.caret);
    setMentions((prev) => [...prev, mention]);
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
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue;
        void file.arrayBuffer().then((buf) => attachBytes(new Uint8Array(buf), file.type));
      }
      return;
    }
    void attachBytes(new TextEncoder().encode(text), 'text/plain');
  };

  if (readOnly) return null;

  const inlineError = pasteError ?? error ?? null;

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
                : 'Tell the room, @Beacon to ask, or reshape the canvas…'
            }
            aria-label="Message"
          />
          <button type="button" className="wr-send" onClick={submit} disabled={!canSend} title="Send (Enter)">
            ↑
          </button>
          <button
            type="button"
            className="wr-collapse-btn"
            onClick={toggleRoom}
            title="Collapse the chat panel"
            aria-label="Collapse the chat panel"
          >
            ›
          </button>
        </div>
      </div>
      {inlineError && (
        <div className="wr-composer-error" role="alert">
          {inlineError}
        </div>
      )}
      <div className="wr-composer-guidance">
        <Chip dashed onClick={() => setDraft(HINT)}>
          try: "{HINT}"
        </Chip>
        <span>
          Mention <b>@Beacon</b> to ask; a question no one answers gets a reply; past incidents live in{' '}
          <b>Org Memory</b>, not here.
        </span>
      </div>
    </div>
  );
}
