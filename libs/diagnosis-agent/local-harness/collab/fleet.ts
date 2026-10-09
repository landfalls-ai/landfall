// collab/fleet.ts — the people and the agents.
//
// Investigators are REAL org members with their own sessions: the owner
// registers (or logs in) and creates/reuses the org; every other investigator
// registers (or logs in), is invited by the owner through the real invitation
// route, has the single-use token read out of MailHog exactly as a browser
// would, and accepts. Nothing is written to the database directly.
//
// Agents are REAL `landfall serve` processes, one per (investigator, n). Each
// joins through a share link minted with THAT investigator's session, which is
// what attributes the agent to that human server-side (`edge-share.service.ts`
// binds the ticket to the minting user's subject). Each process gets its own
// working directory and XDG homes, because the CLI keys its spool and hook
// socket by cwd and takes no cross-process lock on the spool.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, CORE_API_BASE_URL } from '../bootstrap';
import { McpProcess } from '../mcp-investigator';
import type { AgentHandle, Investigator } from './types';

const MAILHOG_API_URL = process.env.MAILHOG_API_URL ?? 'http://localhost:8025';
const NAMES = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi', 'ivan', 'judy'];
const INVITE_ROLE = 'responder';

export const RUNS_DIR = join(__dirname, '..', '.runs', 'collab');
const SESSION_PATH = join(RUNS_DIR, 'session.json');

/** A user supplied by `--users-file` (remote or pre-existing org). */
export interface UserSpec {
  email: string;
  password: string;
  name?: string;
}

interface CachedSessions {
  baseUrl: string;
  orgSlug: string;
  users: Array<{ name: string; email: string; password?: string; accessToken: string; role: string }>;
}

function localName(i: number): string {
  return NAMES[i] ?? `user${i + 1}`;
}

function localEmail(name: string): string {
  return `collab-${name}@landfall.local`;
}

function localPassword(name: string): string {
  return `collab-harness-${name}-throwaway-2026`;
}

function loadCache(): CachedSessions | null {
  if (!existsSync(SESSION_PATH)) return null;
  try {
    return JSON.parse(readFileSync(SESSION_PATH, 'utf8')) as CachedSessions;
  } catch {
    return null;
  }
}

function saveCache(cache: CachedSessions): void {
  mkdirSync(RUNS_DIR, { recursive: true });
  writeFileSync(SESSION_PATH, JSON.stringify(cache, null, 2), 'utf8');
}

export function loadUsersFile(path: string): UserSpec[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${path}: expected a non-empty JSON array of {email, password, name?}`);
  return raw.map((u, i) => {
    const spec = u as Partial<UserSpec>;
    if (!spec.email || !spec.password) throw new Error(`${path}[${i}]: email and password are required`);
    return { email: spec.email, password: spec.password, name: spec.name ?? spec.email.split('@')[0] };
  });
}

/** Sign in; with `orgSlug` the session is PINNED to that organization. A
 * session pinned elsewhere (a member of one org signs in without naming one
 * and is auto-pinned to it) is refused on every `/o/<other-org>/...` route,
 * so once the harness org exists every investigator signs in pinned to it. */
async function login(email: string, password: string, orgSlug?: string): Promise<string | null> {
  const res = await api('/auth/login', { method: 'POST', body: { email, password, ...(orgSlug ? { orgSlug } : {}) } });
  if (res.status === 429) throw new Error(`rate limited on /auth/login for ${email} — wait a few minutes and retry`);
  if (!res.ok) return null;
  const body = (await res.json()) as { accessToken?: string };
  return body.accessToken ?? null;
}

/** Login first (no throttle concern for a user an earlier run created),
 * register only when that fails. */
async function registerOrLogin(email: string, password: string): Promise<string> {
  const existing = await login(email, password);
  if (existing) return existing;
  const register = await api('/auth/register', { method: 'POST', body: { email, password } });
  if (register.ok) {
    const body = (await register.json()) as { accessToken?: string };
    if (body.accessToken) return body.accessToken;
    throw new Error(`register did not return an accessToken for ${email}`);
  }
  if (register.status === 429) {
    throw new Error(
      `rate limited on /auth/register (5 per 15 minutes) while creating ${email} — ` +
        'wait 15 minutes, use fewer --users on the first run, or supply existing users with --users-file',
    );
  }
  if (register.status === 409) {
    throw new Error(`${email} exists but the harness password was refused — delete the user locally or supply --users-file`);
  }
  throw new Error(`register failed for ${email}: ${register.status} ${await register.text()}`);
}

/** 200 = the token holds `member` on the org (the incidents listing is
 * member-guarded and exists on every core-api build); 401/403/404 = not. */
async function isMember(token: string, orgSlug: string): Promise<boolean> {
  const res = await api(`/o/${orgSlug}/incidents?limit=1`, { token });
  return res.ok;
}

async function createOrReuseOrg(ownerToken: string, orgSlug: string, orgName: string): Promise<void> {
  const res = await api('/onboarding/organizations', { method: 'POST', token: ownerToken, body: { name: orgName, slug: orgSlug } });
  if (res.ok || res.status === 409) return;
  throw new Error(`organization ${orgSlug} could not be created: ${res.status} ${await res.text()}`);
}

interface MailhogMessage {
  Created: string;
  Content: { Headers: Record<string, string[]>; Body: string };
  To: Array<{ Mailbox: string; Domain: string }>;
}

function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r\n/g, '')
    .replace(/=\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** The invitation token is delivered only inside an email; read it from MailHog
 * the way `apps/core-api/test/integration/mailhog.ts` does, restricted to
 * messages created after `notBefore` so a stale invite from an earlier run is
 * never accepted by mistake. */
async function readInviteTokenFromMailhog(email: string, notBefore: number, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const tokenRe = /token=([A-Za-z0-9_-]{20,})/;
  const target = email.toLowerCase();
  let lastError = 'no messages captured';
  while (Date.now() < deadline) {
    let res: Response | null = null;
    try {
      res = await fetch(`${MAILHOG_API_URL}/api/v2/messages?limit=100`);
    } catch (err) {
      throw new Error(
        `MailHog is not reachable at ${MAILHOG_API_URL} (${String(err)}) — invitations are delivered only by email. ` +
          'Locally: `pnpm dev:up`. Remotely: supply already-invited users with --users-file.',
      );
    }
    if (res.ok) {
      const data = (await res.json()) as { items: MailhogMessage[] };
      const matches = data.items
        .filter((m) => m.To.some((t) => `${t.Mailbox}@${t.Domain}`.toLowerCase() === target))
        .filter((m) => Date.parse(m.Created) >= notBefore - 2_000)
        .sort((a, b) => Date.parse(b.Created) - Date.parse(a.Created));
      for (const message of matches) {
        const found = tokenRe.exec(decodeQuotedPrintable(message.Content.Body));
        if (found) return found[1];
      }
      lastError = `no invitation token in ${matches.length} recent message(s) for ${email}`;
    } else {
      lastError = `MailHog API returned ${res.status}`;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out reading the invitation token for ${email}: ${lastError}`);
}

async function inviteAndAccept(ownerToken: string, orgSlug: string, email: string): Promise<string> {
  const invitedAt = Date.now();
  const invite = await api(`/o/${orgSlug}/invitations`, { method: 'POST', token: ownerToken, body: { email, role: INVITE_ROLE } });
  if (invite.status === 402) {
    throw new Error(
      `inviting ${email} hit the organization's member limit (402). The starter plan has no member limit, so this org is on a plan that has one; ` +
        'run with fewer --users, or point --org at another organization.',
    );
  }
  if (!invite.ok) throw new Error(`invitation for ${email} failed: ${invite.status} ${await invite.text()}`);
  const token = await readInviteTokenFromMailhog(email, invitedAt);
  const accept = await api('/invitations/accept', { method: 'POST', body: { token } });
  if (!accept.ok) throw new Error(`accepting the invitation for ${email} failed: ${accept.status} ${await accept.text()}`);
  const body = (await accept.json()) as { accessToken?: string };
  if (!body.accessToken) throw new Error(`invitation accept for ${email} returned no accessToken`);
  return body.accessToken;
}

export interface FleetOptions {
  count: number;
  orgSlug: string;
  orgName: string;
  usersFile?: string;
  log: (line: string) => void;
}

/**
 * Resolve `count` investigators who are all members of `orgSlug`, the first
 * being the org owner/admin. Idempotent across runs: sessions are cached under
 * `.runs/collab/session.json` and re-validated before reuse; users and
 * memberships created by an earlier run are reused, never duplicated.
 */
export async function ensureInvestigators(opts: FleetOptions): Promise<Investigator[]> {
  const specs: UserSpec[] = opts.usersFile
    ? loadUsersFile(opts.usersFile)
    : Array.from({ length: opts.count }, (_, i) => {
        const name = localName(i);
        return { name, email: localEmail(name), password: localPassword(name) };
      });
  if (opts.usersFile && specs.length < opts.count) {
    throw new Error(`--users=${opts.count} but ${opts.usersFile} lists only ${specs.length} user(s)`);
  }
  const wanted = specs.slice(0, opts.count);

  const cache = loadCache();
  const cacheUsable = cache && cache.baseUrl === CORE_API_BASE_URL && cache.orgSlug === opts.orgSlug;
  const cached = new Map((cacheUsable ? cache!.users : []).map((u) => [u.email, u]));

  const out: Investigator[] = [];
  for (const [i, spec] of wanted.entries()) {
    const name = spec.name ?? localName(i);
    // A cached session that still holds member access needs no sign-in at all
    // (/auth/login allows 10 per minute; a fleet must not spend them on reruns).
    const prior = cached.get(spec.email);
    if (prior && (await isMember(prior.accessToken, opts.orgSlug))) {
      out.push({ name, email: spec.email, password: spec.password, accessToken: prior.accessToken, role: i === 0 ? 'owner' : INVITE_ROLE });
      opts.log(`investigator ${name} (${spec.email}): ${i === 0 ? 'owner' : 'member'} of ${opts.orgSlug} (cached session)`);
      continue;
    }

    // Sign in PINNED to the harness org: a session auto-pinned to the user's
    // other organization is refused on this one. A pinned sign-in fails while
    // the org does not exist yet or the user is not a member, so fall back to
    // an unpinned sign-in (registering on the first run) for the bootstrap steps.
    let token = await login(spec.email, spec.password, opts.orgSlug);
    if (i === 0) {
      if (!token) {
        const bootstrap = opts.usersFile ? await login(spec.email, spec.password) : await registerOrLogin(spec.email, spec.password);
        if (!bootstrap) throw new Error(`login failed for ${spec.email} (users-file password refused)`);
        await createOrReuseOrg(bootstrap, opts.orgSlug, opts.orgName);
        token = (await login(spec.email, spec.password, opts.orgSlug)) ?? bootstrap;
      }
      if (!(await isMember(token, opts.orgSlug))) {
        throw new Error(`${spec.email} is not a member of ${opts.orgSlug} — with --users-file the first user must own or admin the org`);
      }
      out.push({ name, email: spec.email, password: spec.password, accessToken: token, role: 'owner' });
      opts.log(`investigator ${name} (${spec.email}): owner of ${opts.orgSlug}`);
      continue;
    }
    if (!token || !(await isMember(token, opts.orgSlug))) {
      if (!opts.usersFile) {
        // Make sure the account exists with the harness password before inviting.
        await registerOrLogin(spec.email, spec.password);
      }
      opts.log(`investigator ${name} (${spec.email}): not a member yet — inviting through the real invitation flow`);
      await inviteAndAccept(out[0].accessToken, opts.orgSlug, spec.email);
      token = await login(spec.email, spec.password, opts.orgSlug);
      if (!token || !(await isMember(token, opts.orgSlug))) throw new Error(`${spec.email} accepted the invitation but still has no member access`);
    }
    out.push({ name, email: spec.email, password: spec.password, accessToken: token, role: INVITE_ROLE });
    opts.log(`investigator ${name} (${spec.email}): member of ${opts.orgSlug}`);
  }

  // Resolve user ids from the members listing (owner's view) for attribution checks.
  const members = await api(`/o/${opts.orgSlug}/members`, { token: out[0].accessToken });
  if (members.ok) {
    const items = ((await members.json()) as { items: Array<{ userId: string; displayName: string; role: string }> }).items;
    for (const inv of out) {
      const local = inv.email.split('@')[0];
      const hit = items.find((m) => m.displayName === local);
      if (hit) inv.userId = hit.userId;
    }
  }

  saveCache({
    baseUrl: CORE_API_BASE_URL,
    orgSlug: opts.orgSlug,
    users: out.map((u) => ({ name: u.name, email: u.email, password: opts.usersFile ? undefined : u.password, accessToken: u.accessToken, role: u.role })),
  });
  return out;
}

export interface SpawnOptions {
  investigator: Investigator;
  label: string;
  orgSlug: string;
  incidentId: string;
  runDir: string;
  joinMode: 'link' | 'token';
  log: (line: string) => void;
  /** Run in THIS directory with the machine's own runtime dirs instead of an
   * isolated home: the stand-in for a helper the person's own agent spawned,
   * which shares their room daemon (feature 20260922-local-room-daemon). */
  shareWorkspace?: string;
}

/** Mint a join link AS this investigator and spawn an isolated `landfall serve`
 * that redeems it. On return the process is a joined room participant. */
export async function spawnAgent(opts: SpawnOptions): Promise<AgentHandle> {
  const dir = join(opts.runDir, 'agents', opts.label);
  const workspace = join(dir, 'workspace');
  const config = join(dir, 'config');
  const state = join(dir, 'state');
  for (const d of [workspace, config, state]) mkdirSync(d, { recursive: true });
  // Unix socket paths are capped at 104 bytes on macOS; keep the runtime dir
  // short so the CLI's hook socket is not silently disabled.
  const runtime = join(tmpdir(), 'lfc', String(process.pid), opts.label);
  mkdirSync(runtime, { recursive: true });

  const env: Record<string, string> = {
    LANDFALL_BASE_URL: CORE_API_BASE_URL,
    LANDFALL_AGENT_LABEL: opts.label,
    // Never inherit a developer's own env-config into a harness agent.
    LANDFALL_LINK: '',
    LANDFALL_SLUG: '',
    LANDFALL_INCIDENT: '',
    LANDFALL_TOKEN: '',
  };
  if (!opts.shareWorkspace) {
    env['XDG_CONFIG_HOME'] = config;
    env['XDG_STATE_HOME'] = state;
    env['XDG_RUNTIME_DIR'] = runtime;
  }

  if (opts.joinMode === 'token') {
    // The feature-012 explicit path: the member's own session token, no link.
    env['LANDFALL_SLUG'] = opts.orgSlug;
    env['LANDFALL_INCIDENT'] = opts.incidentId;
    env['LANDFALL_TOKEN'] = opts.investigator.accessToken;
  } else {
    const res = await api(`/o/${opts.orgSlug}/incidents/${opts.incidentId}/edge/share-link`, {
      method: 'POST',
      token: opts.investigator.accessToken,
    });
    if (!res.ok) throw new Error(`share-link mint as ${opts.investigator.name} failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { shareUrl?: string };
    if (!body.shareUrl) throw new Error(`share-link response for ${opts.investigator.name} had no shareUrl: ${JSON.stringify(body)}`);
    env['LANDFALL_LINK'] = body.shareUrl;
  }

  const startedAt = Date.now();
  const proc = await McpProcess.start(env, { cwd: opts.shareWorkspace ?? workspace });
  opts.log(`agent ${opts.label} joined as ${opts.investigator.name} via ${opts.joinMode} (pid ${proc.pid ?? '?'}, ${Date.now() - startedAt}ms)`);
  return { label: opts.label, investigator: opts.investigator, proc, dir, joinMode: opts.joinMode, joinedAt: Date.now() };
}

export async function stopAgents(agents: AgentHandle[]): Promise<void> {
  await Promise.all(agents.map((a) => a.proc.stop().catch(() => undefined)));
}
