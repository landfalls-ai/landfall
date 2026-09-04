#!/usr/bin/env ts-node
/**
 * archive-duplicate-alert-incidents — 20260904-090804 (alert dedup and
 * recovery), FR-012. A one-time, idempotent cleanup of the open rooms that the
 * pre-identity Datadog/CloudWatch ingest opened once per notification.
 *
 * ── What it does ──────────────────────────────────────────────────────────
 * Reads the organization's incidents through the public API as the operator,
 * groups the OPEN ones by the title-and-entity fallback identity (rooms opened
 * before this feature carry no `externalRef`), keeps the newest per group, and
 * archives the rest by appending the ordinary human-only
 * `status.changed { status: 'archived', reason: 'duplicate-alert', keptIncidentId }`
 * entry, so the record names the operator and the room it duplicated. A room in
 * which a person or a companion acted (any timeline entry whose actor is
 * `human` or `edge`) is never archived; it is printed for a human instead. An
 * automatic agent run alone does not protect a room.
 *
 * ── Why a script, not an endpoint ─────────────────────────────────────────
 * This is a maintenance action on one organization's backlog, done once; the
 * product behavior that prevents new duplicates lives in the ingest path.
 *
 * ── Token ─────────────────────────────────────────────────────────────────
 * The Go CLI caches the operator's session at
 * `$XDG_CONFIG_HOME/landfall/credentials.json` (default
 * `~/.config/landfall/credentials.json`; keys `access_token`, `expires_at` as a
 * millisecond epoch). `LANDFALL_TOKEN` overrides it. An expired token is refused.
 *
 * ── Run ───────────────────────────────────────────────────────────────────
 *   pnpm exec ts-node -r tsconfig-paths/register \
 *     tools/archive-duplicate-alert-incidents.ts --org landfall --dry-run
 *   pnpm exec ts-node -r tsconfig-paths/register \
 *     tools/archive-duplicate-alert-incidents.ts --org landfall
 *
 * `--api <base>` defaults to https://api-dev.landfalls.ai. The planning logic is
 * `@landfall/triggers`'s `planDuplicateArchives` (unit-tested there).
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { planDuplicateArchives, type DuplicateCandidate } from '@landfall/triggers';

interface Args { org: string; api: string; dryRun: boolean }

function parseArgs(argv: string[]): Args {
  const args: Args = { org: '', api: 'https://api-dev.landfalls.ai', dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--org') args.org = argv[++i] ?? '';
    else if (a === '--api') args.api = (argv[++i] ?? '').replace(/\/+$/, '');
    else if (a === '--dry-run') args.dryRun = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.org) throw new Error('usage: archive-duplicate-alert-incidents --org <slug> [--dry-run] [--api <base>]');
  return args;
}

function readToken(): string {
  const env = process.env.LANDFALL_TOKEN;
  if (env && env.trim()) return env.trim();
  const base = process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config');
  const file = join(base, 'landfall', 'credentials.json');
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`no LANDFALL_TOKEN and no CLI session at ${file} — run \`landfall login\` first`);
  }
  const creds = JSON.parse(raw) as { access_token?: string; expires_at?: number };
  if (!creds.access_token) throw new Error(`${file} carries no access_token`);
  if (typeof creds.expires_at === 'number' && creds.expires_at <= Date.now()) {
    throw new Error(`the CLI session in ${file} has expired — run \`landfall login\` again`);
  }
  return creds.access_token;
}

interface IncidentItem { id: string; title?: string | null; status?: string | null; createdAt?: string; entity?: { kind?: string; id?: string } | null }
interface TimelineEvent { seq: number; type: string; actorType?: string; payload?: Record<string, unknown> }

// The deployed edge limits one IP to 60 requests per 10 s; a sequential sweep
// over a few hundred rooms trips it in under two seconds. Pace every call and
// wait out a 429 instead of failing the whole run.
const MIN_GAP_MS = 220;
let lastCallAt = 0;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function api<T>(base: string, token: string, path: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const wait = lastCallAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
    });
    if (res.status === 429 && attempt < 5) {
      const retryAfter = Number(res.headers.get('retry-after') ?? '') || 10;
      console.error(`429 on ${path}; waiting ${retryAfter}s`);
      await sleep(retryAfter * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }
}

async function listAllIncidents(base: string, token: string, org: string): Promise<IncidentItem[]> {
  const out: IncidentItem[] = [];
  let cursor: string | null = null;
  do {
    const qs: string = cursor ? `?limit=200&cursor=${encodeURIComponent(cursor)}` : '?limit=200';
    const page: { items: IncidentItem[]; nextCursor: string | null } = await api(base, token, `/o/${org}/incidents${qs}`);
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const token = readToken();
  const incidents = await listAllIncidents(args.api, token, args.org);
  console.log(`${incidents.length} incidents in ${args.org}`);

  // Only open rooms need their timeline read (the planner ignores ended ones anyway).
  const candidates: DuplicateCandidate[] = [];
  for (const inc of incidents) {
    const status = inc.status ?? null;
    const ended = /resolv|closed|mitigat|recover|done|archiv/i.test(status ?? '');
    let actorTypes: string[] = [];
    let entity = inc.entity?.kind && inc.entity?.id ? `${inc.entity.kind}:${inc.entity.id}` : '';
    if (!ended) {
      const events = await api<TimelineEvent[]>(args.api, token, `/o/${args.org}/incidents/${inc.id}/events`);
      actorTypes = [...new Set(events.map((e) => String(e.actorType ?? '')).filter(Boolean))];
      if (!entity) {
        const trig = events.find((e) => e.type === 'incident.triggered');
        const ent = (trig?.payload as { entity?: { kind?: string; id?: string } } | undefined)?.entity;
        if (ent?.kind && ent?.id) entity = `${ent.kind}:${ent.id}`;
      }
    }
    candidates.push({ id: inc.id, title: inc.title ?? '', entity, status, createdAt: inc.createdAt ?? '', actorTypes });
  }

  const plan = planDuplicateArchives(candidates);
  for (const k of plan.kept) console.log(`keep   ${k.id}  (${k.siblings} duplicate(s))  ${k.identity}`);
  for (const p of plan.protectedRooms) console.log(`skip   ${p.id}  has ${p.actorTypes.join('+')} activity — review by hand  (duplicates ${p.keptIncidentId})`);
  for (const a of plan.archive) console.log(`${args.dryRun ? 'would archive' : 'archive'} ${a.id}  ${a.title}  (duplicates ${a.keptIncidentId})`);
  console.log(`plan: ${plan.archive.length} to archive, ${plan.protectedRooms.length} protected, ${plan.kept.length} kept`);
  if (args.dryRun || plan.archive.length === 0) return;

  let done = 0;
  for (const a of plan.archive) {
    const events = await api<TimelineEvent[]>(args.api, token, `/o/${args.org}/incidents/${a.id}/events`);
    const expectedSeq = events.length ? Math.max(...events.map((e) => e.seq)) + 1 : 0;
    await api(args.api, token, `/o/${args.org}/incidents/${a.id}/events`, {
      method: 'POST',
      body: JSON.stringify({ type: 'status.changed', expectedSeq, payload: { status: 'archived', reason: 'duplicate-alert', keptIncidentId: a.keptIncidentId } }),
    });
    done += 1;
  }
  console.log(`archived ${done} duplicate room(s); run again to confirm nothing is left`);
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
