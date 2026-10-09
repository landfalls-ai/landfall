// terminal/browser.ts — the war room as a second camera.
//
// Optional (`--browser`). A Playwright Chromium, signed in as the
// investigator by placing her token where the web app keeps it, opens the war
// room and records video for the length of the run. The offset between this
// recording's start and the terminal's is kept so the two can be composited on
// one clock. `@playwright/test` is a devDependency of the monorepo already; the
// browser binary is fetched on first use (`pnpm exec playwright install chromium`).
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export interface BrowserRecorder {
  startedAt: number;
  stop: () => Promise<string | null>;
  /** The war room's visible text right now ('' when the page cannot answer). */
  bodyText: () => Promise<string>;
}

export async function startBrowserRecording(opts: {
  webBase: string;
  orgSlug: string;
  incidentId: string;
  accessToken: string;
  outDir: string;
  log: (l: string) => void;
}): Promise<BrowserRecorder | null> {
  let chromium: typeof import('@playwright/test').chromium;
  try {
    ({ chromium } = await import('@playwright/test'));
  } catch (err) {
    opts.log(`browser: @playwright/test not importable (${String(err)}); skipping the war-room camera`);
    return null;
  }
  let browser: import('@playwright/test').Browser;
  try {
    browser = await chromium.launch();
  } catch (err) {
    opts.log(`browser: chromium failed to launch (${String(err).split('\n')[0]}); run \`pnpm exec playwright install chromium\``);
    return null;
  }
  const videoDir = join(opts.outDir, 'browser-video');
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, recordVideo: { dir: videoDir, size: { width: 1280, height: 900 } } });
  // A string, not a function: this file is compiled without DOM types, and the
  // script runs in the page anyway.
  await context.addInitScript(
    `window.localStorage.setItem('landfall.accessToken', ${JSON.stringify(opts.accessToken)});` +
      `window.localStorage.setItem('landfall.theme', 'dark');`,
  );
  const page = await context.newPage();
  const startedAt = Date.now();
  // The SPA's war-room route is the query form (`apps/web/src/app/routes.ts`);
  // the `/o/<slug>/incidents/<id>` path the harness prints lands on the org overview.
  await page.goto(`${opts.webBase}/?warroom=1&slug=${encodeURIComponent(opts.orgSlug)}&incident=${encodeURIComponent(opts.incidentId)}`, {
    waitUntil: 'domcontentloaded',
  });
  opts.log('browser: war room open, recording');
  return {
    startedAt,
    bodyText: async () => {
      try {
        return String(await page.evaluate('document.body ? document.body.innerText : ""'));
      } catch {
        return '';
      }
    },
    stop: async () => {
      await context.close();
      await browser.close();
      if (!existsSync(videoDir)) return null;
      const file = readdirSync(videoDir).find((f) => f.endsWith('.webm'));
      if (!file) return null;
      const finalPath = join(opts.outDir, 'warroom.webm');
      renameSync(join(videoDir, file), finalPath);
      return finalPath;
    },
  };
}
