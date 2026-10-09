// checks/collaboration.ts — User Story 4 (feature 119, T030/T031): drive the real
// landfall serve process (mcp-investigator.ts) to read Beacon's prior findings and
// post its own contribution, then verify both directions via the real API.
//
// Tool argument shapes and event types below are grounded directly against the
// real installed `landfall-cli` package (node_modules/.pnpm/landfall-cli@.../src/
// tools.mjs, client.mjs) and core-api's edge-consolidation library
// (libs/edge-consolidation/src/events.ts), not guessed — a first live run
// (2026-08-19) caught two real mistakes this rewrite fixes: `post_finding`'s real
// arg is `{text, resource?}` (not `{summary, evidence}`), and a contributed
// finding lands as an `edge.finding` event with `payload.text` (not
// `finding.posted`/`payload.summary`) — while Beacon's OWN findings land as
// `agent.finding`, also with `payload.text`. `get_brief` returns a narrated
// summary string, not the raw events `read_timeline` returns — the latter is what
// this check's substring matching needs.
import { getTimeline } from './investigation';
import type { McpProcess } from '../mcp-investigator';
import { makeCheck, type Check } from '../report';

interface TimelineEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

/** T030: after joining, assert Beacon's own findings are visible to the
 * investigator via read_timeline (FR-010). */
export async function runInvestigatorReadsFindingsCheck(
  proc: McpProcess,
  accessToken: string,
  orgSlug: string,
  incidentId: string,
): Promise<Check> {
  const start = Date.now();

  const priorFindings = (await getTimeline(accessToken, orgSlug, incidentId)).filter((e) => e.type === 'agent.finding');
  if (priorFindings.length === 0) {
    return makeCheck({
      id: 'investigator-reads-findings',
      verdict: 'fail',
      evidence: {},
      shortfall: 'no prior Beacon findings (agent.finding events) exist on the timeline to check visibility of — run the investigation check first',
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  let raw: string;
  try {
    // read_timeline (not get_brief, which returns a narrated count/summary
    // string) — its handler literally does JSON.stringify(events).
    raw = await proc.call('read_timeline', {});
  } catch (err) {
    return makeCheck({
      id: 'investigator-reads-findings',
      verdict: 'fail',
      evidence: {},
      shortfall: `read_timeline failed: ${String(err)}`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  // FR-018: genuine only if a specific, scenario-derived finding string is
  // present in the raw response — not merely a non-empty response.
  const findingTexts = priorFindings.map((f) => String(f.payload?.text ?? '')).filter((t) => t.length > 8);
  const matched = findingTexts.find((t) => raw.includes(t.slice(0, Math.min(40, t.length))));

  return makeCheck({
    id: 'investigator-reads-findings',
    verdict: matched ? 'pass' : 'fail',
    evidence: matched ? { seq: priorFindings[priorFindings.length - 1]?.seq } : {},
    shortfall: matched ? null : 'read_timeline response did not contain any prior finding text (FR-018)',
    durationMs: Date.now() - start,
    genuineEvidence: Boolean(matched),
  });
}

/** T031: post a finding via the spawned investigator, then verify it's visible on
 * the real timeline via the real API (FR-011). */
export async function runInvestigatorContributionVisibleCheck(
  proc: McpProcess,
  accessToken: string,
  orgSlug: string,
  incidentId: string,
): Promise<Check> {
  const start = Date.now();
  const marker = `local-harness-investigator-contribution-${Date.now()}`;
  // Since the background bridge (CLI 20260822-092836), a joined `landfall serve`
  // exposes ONE publish verb, `share_with_room`, and no `post_finding`; the worker
  // classifies and publishes the finding shortly after. Older CLIs still expose
  // `post_finding`. Use whichever this CLI actually has.
  const tools = await proc.listTools();
  const viaShare = tools.includes('share_with_room') && !tools.includes('post_finding');

  try {
    // Real tool schema (landfall-cli src/tools.mjs): { text: string, resource?: string }.
    if (viaShare) {
      await proc.call('share_with_room', { text: `finding: ${marker} — origin 502s concentrated in eu-west-1 (local harness investigator)` });
    } else {
      await proc.call('post_finding', { text: marker, resource: 'local-harness-investigator' });
    }
  } catch (err) {
    return makeCheck({
      id: 'investigator-contribution-visible',
      verdict: 'fail',
      evidence: {},
      shortfall: `post_finding failed: ${String(err)}`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  // The bridge worker publishes asynchronously; give it a real minute.
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const timeline: TimelineEvent[] = await getTimeline(accessToken, orgSlug, incidentId);
    // A finding contributed via the Edge Bridge lands as `edge.finding`
    // (libs/edge-consolidation/src/events.ts's contributionEvent), distinct
    // from Beacon's own `agent.finding` — both use payload.text.
    const posted = timeline.find((e) => e.type === 'edge.finding' && String(e.payload?.text ?? '').includes(marker));
    if (posted) {
      return makeCheck({
        id: 'investigator-contribution-visible',
        verdict: 'pass',
        evidence: { seq: posted.seq },
        shortfall: null,
        durationMs: Date.now() - start,
        genuineEvidence: true,
      });
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }

  return makeCheck({
    id: 'investigator-contribution-visible',
    verdict: 'fail',
    evidence: {},
    shortfall: `posted finding (marker "${marker}") did not appear on the real timeline as an edge.finding event within 60s`,
    durationMs: Date.now() - start,
    genuineEvidence: false,
  });
}
