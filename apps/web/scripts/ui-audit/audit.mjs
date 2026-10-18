#!/usr/bin/env node
// audit.mjs — measure and screenshot every signed-in route at several widths
// (specs/20261018-ui-overhaul, research R11; usage in that feature's quickstart.md).
// Local only: CI does not run browser suites. Signs in as the local harness
// user through the API and seeds the session tokens the web app reads
// (`apps/web/src/api/client.ts`: landfall.accessToken / landfall.refreshToken).
//
//   node apps/web/scripts/ui-audit/audit.mjs --web http://localhost:5174 \
//     --api http://localhost:3002 --widths 390,1024,1366,1440 --out <dir> [--only home,room]
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, measurePage } from './measure.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const WEB = args.web ?? 'http://localhost:5174';
const API = args.api ?? 'http://localhost:3002';
const WIDTHS = (args.widths ?? '390,1024,1366,1440').split(',').map(Number);
const OUT = args.out ?? join(here, 'out');
const SLUG = args.slug ?? 'local-investigation-harness';
const EMAIL = args.email ?? 'local-harness@landfall.local';
const PASSWORD = args.password ?? 'local-harness-throwaway-password-2026';
const HEIGHT = { 390: 844, 1024: 768, 1366: 768, 1440: 900 };
const routes = JSON.parse(readFileSync(join(here, 'routes.json'), 'utf8'));
const only = args.only ? new Set(args.only.split(',')) : null;

async function login() {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`login failed: ${res.status}`);
  return res.json();
}

async function firstIncident(token) {
  if (args.incident) return args.incident;
  const res = await fetch(`${API}/o/${SLUG}/incidents?limit=50`, { headers: { authorization: `Bearer ${token}` } });
  const body = await res.json();
  const items = body.items ?? [];
  const open = items.find((i) => i.status === 'open');
  return (open ?? items[0])?.id;
}

const tokens = await login();
const incident = await firstIncident(tokens.accessToken);
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const report = [];
for (const width of WIDTHS) {
  const context = await browser.newContext({ viewport: { width, height: HEIGHT[width] ?? 900 }, deviceScaleFactor: 1 });
  await context.addInitScript(([a, r]) => {
    localStorage.setItem('landfall.accessToken', a);
    if (r) localStorage.setItem('landfall.refreshToken', r);
  }, [tokens.accessToken, tokens.refreshToken ?? '']);
  const page = await context.newPage();
  for (const [name, tpl] of Object.entries(routes)) {
    if (only && !only.has(name)) continue;
    if (tpl.includes('{incident}') && !incident) continue;
    const url = WEB + tpl.replace('{slug}', SLUG).replace('{incident}', incident ?? '');
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForTimeout(2500);
      const m = await page.evaluate(measurePage);
      const verdict = judge(m);
      await page.screenshot({ path: join(OUT, `${name}-${width}.png`) });
      report.push({ name, width, ...m, ...verdict });
      process.stdout.write(`${verdict.pass ? 'PASS' : 'FAIL'}  ${String(width).padEnd(5)} ${name.padEnd(22)} helper=${String(m.helperWords).padEnd(4)} buttons=${String(m.buttons).padEnd(3)} titles=${m.titles} ${verdict.failures.join('; ')}\n`);
    } catch (err) {
      report.push({ name, width, error: String(err) });
      process.stdout.write(`ERROR ${width} ${name}: ${err}\n`);
    }
  }
  await context.close();
}
await browser.close();
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
const failed = report.filter((r) => r.error || !r.pass).length;
process.stdout.write(`\n${report.length - failed}/${report.length} passed. Report: ${join(OUT, 'report.json')}\n`);
