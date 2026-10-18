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
//
// specs/20261018-ui-overhaul (T064, T066, FR-019): this is chat behaviour, not governance, so it
// now renders inside Agent instructions. One compact row: an `h2`, an InfoTip that carries the
// paragraph, and the field.
//
// This card is saved on its own, as the field is left (blur or Enter), while the Agent instructions
// card above it waits for the page's Save bar. A visible line under the field says so (review of
// phase 4, finding 32), so nobody types a number and expects a Save to confirm it. If the setting
// cannot be read, the field is not drawn at all (it would show the default as if it were the
// stored value); the reason shows beside a Retry.
import React, { useCallback, useEffect, useState } from 'react';
import { Button, InfoTip, Notice } from '@landfall/warroom-ui';
import { DEFAULT_CHAT_QUESTION_GRACE_MS, getGovernanceSettings, setGovernanceSettings } from '../api';
import { humanizeApiError } from '../features/org/apiErrors';
import { SectionHeader } from '../features/shared/SectionHeader';
import '../features/shared/settings-sections.css';

interface ChatQuestionGraceConfigProps {
  slug: string;
}

export const CHAT_QUESTION_GRACE_LABEL = 'Reply to unanswered questions after';
export const CHAT_QUESTION_GRACE_DEFAULT_LABEL = `Use default (${DEFAULT_CHAT_QUESTION_GRACE_MS / 1000} s)`;
export const CHAT_QUESTION_GRACE_MIN_S = 0;
export const CHAT_QUESTION_GRACE_MAX_S = 600;
/** Said under the field: this card does not use the page's Save bar. */
export const CHAT_QUESTION_GRACE_SAVE_NOTE = 'Saved as you leave the field.';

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
    <div className="card ss-card ss-card--row" data-testid="chat-question-grace-config">
      <SectionHeader
        title="Unanswered questions"
        info={
          <InfoTip label="About unanswered questions">
            The investigator always answers when mentioned. A question to the room gets an answer only if no teammate replies in time. Plain conversation never gets one. Each change is audited.
          </InfoTip>
        }
      />
      {loading ? (
        <p className="ss-form-line">Loading…</p>
      ) : graceMs === undefined ? null : (
        <div className="ss-grace">
          <label htmlFor="chat-question-grace-seconds">{CHAT_QUESTION_GRACE_LABEL}</label>
          <input
            id="chat-question-grace-seconds"
            type="number"
            className="ds-input ss-grace-input"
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
          <span className="ss-state">seconds</span>
          <Button variant="outline" small disabled={saving || graceMs === null} onClick={() => void save(null)}>
            {CHAT_QUESTION_GRACE_DEFAULT_LABEL}
          </Button>
          <span className="ss-state" data-testid="chat-question-grace-status">
            {graceMs === null ? `Default: ${effectiveS} s` : `${effectiveS} s`}
          </span>
        </div>
      )}
      {!loading && graceMs !== undefined && <p className="ss-form-line">{CHAT_QUESTION_GRACE_SAVE_NOTE}</p>}
      {error && (
        <div className="ss-notices">
          <Notice tone="danger">
            {error}
            {!loading && graceMs === undefined && (
              <>
                {' '}
                <Button variant="outline" small onClick={() => void load()}>
                  Retry
                </Button>
              </>
            )}
          </Notice>
        </div>
      )}
    </div>
  );
}
