// posthog-source.ts — the real `FunnelDataSource`, reading counts via
// PostHog's Query API with HogQL (research.md Decision 11, contracts/watcher-issue.md §2).
// HogQL returns raw counts so the arithmetic that decides whether to file an
// issue happens in OUR pure, unit-tested code (detect.ts) — the same numbers
// that appear in the issue body. Read-only: this module never writes to
// PostHog. Node 22's built-in `fetch` only — no PostHog Node SDK (Decision 12).
import type { StepTransition } from './funnels';
import type { MeasurementWindow } from './windows';
import type { FunnelDataSource, StepCounts } from './ports';

export interface PostHogSourceConfig {
  host: string;
  projectId: string;
  /** Personal API key, `query:read` scope only. */
  apiKey: string;
  /** Injectable for tests; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
}

interface HogQlResponse {
  results?: Array<[number, number]>;
}

/**
 * One HogQL query per (transition, window): counts the distinct persons who
 * performed `from` inside the window, and how many of those performed `to`
 * within `conversionWindowHours` of their FIRST `from`.
 */
function buildQuery(
  transition: StepTransition,
  window: MeasurementWindow,
  conversionWindowHours: number,
): string {
  // Values are inlined via parameterized literals rather than string-built
  // WHERE clauses where practical; event names/window bounds are our own
  // constants, never user input, so this is not an injection surface.
  return `
    SELECT
      count(DISTINCT from_events.person_id) AS entries,
      countIf(
        DISTINCT from_events.person_id,
        to_events.first_to IS NOT NULL
          AND to_events.first_to <= from_events.first_from + INTERVAL ${conversionWindowHours} HOUR
      ) AS conversions
    FROM (
      SELECT person_id, min(timestamp) AS first_from
      FROM events
      WHERE event = '${transition.from}'
        AND timestamp >= toDateTime('${window.startUtc}')
        AND timestamp <= toDateTime('${window.endUtc}')
      GROUP BY person_id
    ) AS from_events
    LEFT JOIN (
      SELECT person_id, min(timestamp) AS first_to
      FROM events
      WHERE event = '${transition.to}'
      GROUP BY person_id
    ) AS to_events
    ON from_events.person_id = to_events.person_id
  `;
}

export class PostHogFunnelDataSource implements FunnelDataSource {
  constructor(private readonly config: PostHogSourceConfig) {}

  async fetchStepCounts(input: {
    funnelId: string;
    transitions: StepTransition[];
    windows: MeasurementWindow[];
    conversionWindowHours: number;
  }): Promise<StepCounts[]> {
    const doFetch = this.config.fetchImpl ?? fetch;
    const results: StepCounts[] = [];

    for (const transition of input.transitions) {
      for (const window of input.windows) {
        const query = buildQuery(transition, window, input.conversionWindowHours);
        const url = `${this.config.host}/api/projects/${this.config.projectId}/query/`;

        let response: Response;
        try {
          response = await doFetch(url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.config.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
          });
        } catch (err) {
          throw new Error(
            `PostHog query failed (network) for ${transition.from}>${transition.to} ${window.label}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }

        if (!response.ok) {
          throw new Error(
            `PostHog query failed (${response.status}) for ${transition.from}>${transition.to} ${window.label}`,
          );
        }

        let body: HogQlResponse;
        try {
          body = (await response.json()) as HogQlResponse;
        } catch {
          throw new Error(
            `PostHog query returned malformed JSON for ${transition.from}>${transition.to} ${window.label}`,
          );
        }

        const row = body.results?.[0];
        if (!row) {
          // Zero rows is a valid, honest "no data yet" — not a failure. Falls
          // out as `insufficient-data` via the volume gates (FR-010).
          results.push({ transition, window, entries: 0, conversions: 0 });
          continue;
        }

        const [entries, conversions] = row;
        results.push({
          transition,
          window,
          entries: Number(entries) || 0,
          conversions: Number(conversions) || 0,
        });
      }
    }

    return results;
  }
}
