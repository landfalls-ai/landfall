// friendlyTime.ts — 2026-09-28 readable record. A timestamp as a reader
// wants it on the post-incident record ("Jul 23, 10:00 AM" in their own
// locale and zone), where the page used to print the raw ISO string.
//
// The date is kept, unlike the war room's clock-only `fmtTime`: a record is
// read after the fact, and an incident can run past midnight.

export interface FriendlyTimeOptions {
  /** Defaults to the reader's own locale. */
  locale?: string;
  /** Defaults to the reader's own zone. */
  timeZone?: string;
}

/** Empty for a missing or unparseable value, so a caller omits the time
 * rather than printing something that is not one. */
export function friendlyTime(iso: string | null | undefined, opts: FriendlyTimeOptions = {}): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(opts.locale ?? [], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(opts.timeZone ? { timeZone: opts.timeZone } : {}),
  });
}
