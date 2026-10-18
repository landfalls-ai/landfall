// voice/browser.ts — drives real Playwright Chromium instances, each with a
// synthetic microphone (Chrome's --use-file-for-fake-audio-capture feeding a
// real speech WAV), into the SAME incident's voice room through the actual
// web app (apps/web). This is the real browser code path a human's browser
// runs (libs/warroom-ui/src/warroom/hooks/useVoice.ts's autoJoin), with real
// audio actually flowing through a real LiveKit SFU — no LiveKit bot SDK, no
// API-level faking of "someone is in the room."
import { chromium, type Browser, type Page } from '@playwright/test';
import type { Investigator } from '../collab/types';

export interface VoiceParticipant {
  investigator: Investigator;
  browser: Browser;
  page: Page;
}

export interface JoinOptions {
  investigator: Investigator;
  webBase: string;
  orgSlug: string;
  incidentId: string;
  audioWavPath: string;
  headless: boolean;
}

/** Launches a fresh browser (fake-audio flags are process-level, so each
 * participant needs its own browser, not just its own context/page), signs
 * in as `investigator` by seeding the session token the way the real app
 * reads it (`landfall.accessToken` in localStorage — apps/web/src/api/client.ts),
 * and opens the incident's war room, where useVoice's autoJoin effect joins
 * the voice room listening; the microphone opens on a click, as for a real user. */
export async function joinVoiceRoomAsBrowser(opts: JoinOptions): Promise<VoiceParticipant> {
  const browser = await chromium.launch({
    headless: opts.headless,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${opts.audioWavPath}`,
    ],
  });
  const context = browser.contexts()[0] ?? (await browser.newContext());
  await context.grantPermissions(['microphone'], { origin: opts.webBase }).catch(() => undefined);
  const page = await context.newPage();
  // Two navigations: the first only to have an origin to write localStorage
  // against, the second is the real entry into the incident.
  await page.goto(opts.webBase);
  await page.evaluate((token: string) => {
    (globalThis as { localStorage: Storage }).localStorage.setItem('landfall.accessToken', token);
  }, opts.investigator.accessToken);
  await page.goto(
    `${opts.webBase}/?warroom=1&slug=${encodeURIComponent(opts.orgSlug)}&incident=${encodeURIComponent(opts.incidentId)}`,
  );
  await page.waitForSelector('[data-testid="room-bar-people"]', { timeout: 20_000 });
  // The room is joined muted. Once the SFU lists this participant the audio
  // connection is up, and the click opens the microphone.
  await page.waitForSelector('[data-testid="crew-voice-people"] .wr-crew-avatar', { timeout: 30_000 });
  await unmute(page);
  return { investigator: opts.investigator, browser, page };
}

/**
 * Opens the microphone. Since specs/20261018-ui-overhaul (follow-ups), a muted microphone is not
 * drawn on the room bar: the People popover's Voice row unmutes it. The bar button is used when it
 * is there (someone is speaking).
 */
async function unmute(page: Page): Promise<void> {
  if ((await page.locator('.wr-crew-voice-btn').count()) > 0) {
    await page.click('.wr-crew-voice-btn');
    return;
  }
  await page.click('[data-testid="room-bar-people"]');
  await page.click('[data-testid="room-bar-voice"]');
}

/** Count of avatars in the "who's in the voice room" strip (CrewFilter's
 * `wr-crew-voice-people`) — 0 until the SFU reports at least one participant. */
export async function voiceParticipantCount(page: Page): Promise<number> {
  return page.locator('[data-testid="crew-voice-people"] .wr-crew-avatar').count();
}

/** Count of participants the SFU currently reports as speaking. */
export async function speakingCount(page: Page): Promise<number> {
  return page.locator('[data-testid="crew-voice-people"] [data-speaking="true"]').count();
}

export async function closeParticipant(p: VoiceParticipant): Promise<void> {
  await p.browser.close().catch(() => undefined);
}

/** Polls `check` until it returns true or `timeoutMs` elapses. Returns
 * whether it succeeded — never throws, so callers turn this into their own
 * pass/fail Check with their own evidence/shortfall. */
export async function waitFor(check: () => Promise<boolean>, timeoutMs: number, intervalMs = 500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check().catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
