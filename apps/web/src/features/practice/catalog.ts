// catalog.ts: the pure half of the demo catalog: levels, filters, grouping
// and the few sentences built from a card's fields. No React, no network, so
// it is testable as plain functions.
import type { PracticeLevel, ScenarioCard } from './api';

export interface LevelInfo {
  id: PracticeLevel;
  label: string;
  /** One line that tells a new member what to expect at this level. */
  blurb: string;
}

/** Easy first: the catalog is read top to bottom by someone new. */
export const LEVELS: LevelInfo[] = [
  { id: 'easy', label: 'Easy', blurb: 'Guided step by step, with the reason for each step.' },
  { id: 'medium', label: 'Medium', blurb: 'A briefing, and hints when you ask for them. The first explanation is often wrong.' },
  { id: 'hard', label: 'Hard', blurb: 'More than one cause. Built for two people or more.' },
];

export function levelLabel(level: PracticeLevel): string {
  return LEVELS.find((l) => l.id === level)?.label ?? level;
}

export interface CatalogFilters {
  level: PracticeLevel | null;
  kind: string | null;
  alertSource: string | null;
}

export const NO_FILTERS: CatalogFilters = { level: null, kind: null, alertSource: null };

export function hasFilters(f: CatalogFilters): boolean {
  return f.level !== null || f.kind !== null || f.alertSource !== null;
}

export function filterScenarios(scenarios: ScenarioCard[], f: CatalogFilters): ScenarioCard[] {
  return scenarios.filter(
    (s) =>
      (f.level === null || s.level === f.level) &&
      (f.kind === null || s.kind === f.kind) &&
      (f.alertSource === null || s.alertSource === f.alertSource),
  );
}

/** The levels that have at least one scenario left after filtering, in order. */
export function groupByLevel(scenarios: ScenarioCard[]): Array<{ level: LevelInfo; scenarios: ScenarioCard[] }> {
  return LEVELS.map((level) => ({ level, scenarios: scenarios.filter((s) => s.level === level.id) })).filter(
    (g) => g.scenarios.length > 0,
  );
}

/** Distinct values of one card field, in the order the catalog lists them. */
export function distinct(scenarios: ScenarioCard[], key: 'kind' | 'alertSource'): string[] {
  const seen: string[] = [];
  for (const s of scenarios) if (!seen.includes(s[key])) seen.push(s[key]);
  return seen;
}

/** '1' reads "1 person"; '1 to 2' and '2 or more' read "... people". */
export function peopleLabel(people: string): string {
  return people.trim() === '1' ? '1 person' : `${people} people`;
}

export function guideLabel(guided: boolean): string {
  return guided ? 'Guided step by step, with the reason for each step' : 'A briefing, and hints when you ask for them';
}

/** "just now", "1 minute ago", "12 minutes ago", "2 hours ago". */
export function startedAgo(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return 'a moment ago';
  const minutes = Math.floor(Math.max(0, now - then) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes === 1) return '1 minute ago';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
}

/** A link's expiry as a local clock time, or `null` when the server sent none. */
export function expiryClock(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
