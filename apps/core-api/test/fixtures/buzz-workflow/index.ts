// apps/core-api/test/fixtures/buzz-workflow — a LOCALLY REPLAYABLE Buzz
// workflow `call_webhook` delivery (feature 20260905-104436-buzz-acp-integration,
// US4; constitution v1.4.0 item 5). See README.md: the payload is a placeholder
// until T072 replaces it with a redacted capture of a real delivery.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The fixture payloads on disk, by name. */
export type BuzzFixtureName = 'reaction-added';

/** Read one fixture payload and apply per-test overrides (shallow, top level). */
export function buzzFixture(
  name: BuzzFixtureName,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const raw = readFileSync(join(__dirname, `${name}.json`), 'utf8');
  return { ...(JSON.parse(raw) as Record<string, unknown>), ...overrides };
}

/** The same payload as the workflow runner might send it: form-encoded, every
 * value a string. A test that wants to prove both encodings normalize to the
 * same trigger posts THIS with `application/x-www-form-urlencoded`. */
export function buzzFixtureAsForm(
  name: BuzzFixtureName,
  overrides: Record<string, unknown> = {},
): string {
  const payload = buzzFixture(name, overrides);
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(payload)) {
    form.set(key, value === null || value === undefined ? '' : String(value));
  }
  return form.toString();
}
