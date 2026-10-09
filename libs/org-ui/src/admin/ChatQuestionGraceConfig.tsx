// ChatQuestionGraceConfig — the org admin field "Reply to unanswered questions
// after" (specs/20260921-101054-war-room-chat-context, FR-021 / T034;
// research.md R7). The investigator takes a turn on a human question nobody
// addressed to it only when no human answers within this window; a direct
// mention (`@agent`, a leading "Beacon") is answered at once regardless. The
// stored value is milliseconds (`chatQuestionGraceMs`, `null` = the product
// default of 20 s); the field is edited in whole seconds, 0..600. A change is
// audited as `governance.settings.changed` by the same route the other
// governance settings use. Optimistic update with revert on failure, the
// `AdminAdmitConfig` pattern.
import React, { useCallback, useEffect, useState } from 'react';
import { DEFAULT_CHAT_QUESTION_GRACE_MS, getGovernanceSettings, setGovernanceSettings } from '../api';
import { humanizeApiError } from '../features/org/apiErrors';

interface ChatQuestionGraceConfigProps {
  slug: string;
}

export const CHAT_QUESTION_GRACE_LABEL = 'Reply to unanswered questions after';
export const CHAT_QUESTION_GRACE_DEFAULT_LABEL = `use default (${DEFAULT_CHAT_QUESTION_GRACE_MS / 1000} s)`;
export const CHAT_QUESTION_GRACE_MIN_S = 0;
export const CHAT_QUESTION_GRACE_MAX_S = 600;

/** Whole seconds typed by an admin → milliseconds the server stores, clamped to
 * the field's range. Empty or non-numeric input is `null` (the default). */
export function parseGraceSeconds(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  const s = Math.max(CHAT_QUESTION_GRACE_MIN_S, Math.min(CHAT_QUESTION_GRACE_MAX_S, Math.round(n)));
  return s * 1000;
}

/** Milliseconds from the server → the seconds the field shows ('' for the default). */
export function formatGraceSeconds(ms: number | null | undefined): string {
  return typeof ms === 'number' ? String(Math.round(ms / 1000)) : '';
}

export function ChatQuestionGraceConfig({ slug }: ChatQuestionGraceConfigProps): React.ReactElement {
  // `null` = the organization uses the product default; `undefined` = not loaded yet.
  const [graceMs, setGraceMs] = useState<number | null | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const r = await getGovernanceSettings(slug);
      const ms = r.chatQuestionGraceMs ?? null;
      setGraceMs(ms);
      setDraft(formatGraceSeconds(ms));
    } catch (err) {
      setError(humanizeApiError(err, 'Could not load the question grace setting.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    async (next: number | null): Promise<void> => {
      const prev = graceMs ?? null;
      if (next === prev) {
        setDraft(formatGraceSeconds(prev));
        return;
      }
      setSaving(true);
      setError(null);
      setGraceMs(next); // optimistic
      setDraft(formatGraceSeconds(next));
      try {
        const r = await setGovernanceSettings(slug, { chatQuestionGraceMs: next });
        const stored = r.chatQuestionGraceMs ?? null;
        setGraceMs(stored);
        setDraft(formatGraceSeconds(stored));
      } catch (err) {
        setGraceMs(prev); // revert on failure
        setDraft(formatGraceSeconds(prev));
        setError(humanizeApiError(err, 'Could not change the question grace setting.'));
      } finally {
        setSaving(false);
      }
    },
    [graceMs, slug],
  );

  const commit = (): void => void save(parseGraceSeconds(draft));
  const effectiveS = (graceMs ?? DEFAULT_CHAT_QUESTION_GRACE_MS) / 1000;

  return (
    <div className="card" data-testid="chat-question-grace-config">
      <h1>Questions nobody answers</h1>
      <p className="muted">
        The investigator always answers when it is mentioned. A question addressed to the room gets
        its answer only if no teammate replies within this window; plain conversation between
        teammates never gets one. Each change is audited.
      </p>
      {loading ? (
        <p className="muted small">Loading…</p>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <label htmlFor="chat-question-grace-seconds">{CHAT_QUESTION_GRACE_LABEL}</label>
          <input
            id="chat-question-grace-seconds"
            type="number"
            className="ds-input"
            style={{ width: 80 }}
            min={CHAT_QUESTION_GRACE_MIN_S}
            max={CHAT_QUESTION_GRACE_MAX_S}
            step={1}
            placeholder={String(DEFAULT_CHAT_QUESTION_GRACE_MS / 1000)}
            aria-label={CHAT_QUESTION_GRACE_LABEL}
            value={draft}
            disabled={saving}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit();
              }
            }}
          />
          <span className="muted small">seconds</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={saving || graceMs === null} onClick={() => void save(null)}>
            {CHAT_QUESTION_GRACE_DEFAULT_LABEL}
          </button>
          <span className="muted small" data-testid="chat-question-grace-status">
            {graceMs === null ? `Default — ${effectiveS} s` : `${effectiveS} s`}
          </span>
        </div>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
