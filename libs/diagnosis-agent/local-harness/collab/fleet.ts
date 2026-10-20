// collab/fleet.ts — the people and the agents.
//
// Investigators are REAL org members with their own sessions: the owner
// registers (or logs in) and creates/reuses the org; every other investigator
// registers (or logs in), is invited by the owner through the real invitation
// route with the role the users file asked for (default responder), has the
// single-use token read out of MailHog exactly as a browser would, and accepts.
// A user whose entry names an `org` owns a SECOND organization instead and is
// never invited into the harness one. Nothing is written to the database directly.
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

/** The roles seeded for every organization (`DEFAULT_SYSTEM_ROLE_KEYS` in
 * libs/persistence). A role is chosen at invite time and cannot be changed
 * afterwards: there is no role-change route. */
export const USER_ROLES = ['owner', 'admin', 'responder', 'viewer', 'billing_admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

// Same pattern as `slugPattern` in @landfall/contracts; the harness does not import contracts.
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;

export const RUNS_DIR = join(__dirname, '..', '.runs', 'collab');
/** Before 2026-10-19 one file held ONE organization's sessions, so two runs against
 * different orgs overwrote each other's tokens. It is still read when an org has
 * no file of its own yet (the first run after the change); nothing writes it. */
const LEGACY_SESSION_PATH = join(RUNS_DIR, 'session.json');

/** The sessions cached for one organization. Org slugs are `[a-z0-9-]`, so the
 * slug is safe in a file name. */
export function sessionCachePath(orgSlug: string): string {
  return join(RUNS_DIR, `session-${orgSlug}.json`);
}

/** One person the harness brings in, after a users file (or the built-in list)
 * has been read and its defaults filled. */
export interface UserSpec {
  /** Handle used in labels and directories. */
  name: string;
  email: string;
  password: string;
  /** True when the harness derived the password (nothing secret in the file),
   * which also means it may register the account when the login fails. A
   * password a file supplied belongs to an account that already exists. */
  derivedPassword: boolean;
  role: UserRole;
  /** Slug of a second organization this user owns; such a user is not invited
   * into the harness org. */
  org?: string;
}

interface CachedSessions {
  baseUrl: string;
  orgSlug: string;
  users: Array<{ name: string; email: string; password?: string; accessToken: string; role: string; org?: string }>;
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

function readCacheFile(path: string): CachedSessions | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as CachedSessions;
  } catch {
    return null;
  }
}

/** The org's own file; else the legacy file when it happens to hold THIS org
 * (a legacy file for another org is not this org's sessions). */
function loadCache(orgSlug: string): CachedSessions | null {
  const own = readCacheFile(sessionCachePath(orgSlug));
  if (own) return own;
  const legacy = readCacheFile(LEGACY_SESSION_PATH);
  return legacy && legacy.orgSlug === orgSlug ? legacy : null;
}

function saveCache(cache: CachedSessions): void {
  mkdirSync(RUNS_DIR, { recursive: true });
  writeFileSync(sessionCachePath(cache.orgSlug), JSON.stringify(cache, null, 2), 'utf8');
}

/** Read a users file: a JSON array of `{ email, name?, password?, role?, org? }`.
 * A committed personas file holds no secret, so `password` is optional and
 * derived the way a harness-generated user's is. Entry 0 founds the harness org
 * and so is `owner` unless it says `admin`; an entry with `org` founds that
 * second organization and is its `owner`; everyone else defaults to `responder`. */
export function parseUsersFile(raw: unknown, source: string): UserSpec[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${source}: expected a non-empty JSON array of {email, name?, password?, role?, org?}`);
  }
  const specs = raw.map((entry, i): UserSpec => {
    const where = `${source}[${i}]`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error(`${where}: expected an object`);
    const u = entry as Record<string, unknown>;
    const optionalString = (key: string): string | undefined => {
      const v = u[key];
      if (v === undefined) return undefined;
      if (typeof v !== 'string' || v.trim() === '') throw new Error(`${where}: ${key} must be a non-empty string when present`);
      return v;
    };
    const email = optionalString('email');
    if (!email || !email.includes('@')) throw new Error(`${where}: email is required`);
    const name = optionalString('name') ?? email.split('@')[0];
    const password = optionalString('password');
    const org = optionalString('org');
    if (org !== undefined && !SLUG_PATTERN.test(org)) throw new Error(`${where}: org "${org}" is not a valid organization slug`);
    const askedRole = optionalString('role');
    if (askedRole !== undefined && !(USER_ROLES as readonly string[]).includes(askedRole)) {
      throw new Error(`${where}: role must be one of ${USER_ROLES.join(', ')}, got "${askedRole}"`);
    }
    const role = (askedRole ?? (i === 0 || org ? 'owner' : 'responder')) as UserRole;
    if (i === 0 && org) throw new Error(`${where}: the first entry founds the harness org, so it cannot name a second org`);
    if (i === 0 && role !== 'owner' && role !== 'admin') throw new Error(`${where}: the first entry must own or admin the harness org, got role "${role}"`);
    if (org && role !== 'owner') throw new Error(`${where}: a user with org "${org}" owns that organization, so role must be owner, got "${role}"`);
    return { name, email, password: password ?? localPassword(name), derivedPassword: password === undefined, role, ...(org ? { org } : {}) };
  });
  const seen = new Map<string, number>();
  for (const [i, spec] of specs.entries()) {
    const claims: Array<[string, string]> = [['email', spec.email.toLowerCase()], ['name', spec.name], ...(spec.org ? [['org', spec.org] as [string, string]] : [])];
    for (const [kind, value] of claims) {
      const first = seen.get(`${kind} ${value}`);
      if (first !== undefined) throw new Error(`${source}[${i}]: ${kind} "${value}" repeats entry ${first}`);
      seen.set(`${kind} ${value}`, i);
    }
  }
  return specs;
}

export function loadUsersFile(path: string): UserSpec[] {
  return parseUsersFile(JSON.parse(readFileSync(path, 'utf8')) as unknown, path);
}

/** `--users=N` with a file takes the first N entries; no `--users` takes them all. */
export function pickUsers(specs: UserSpec[], count: number | undefined, source: string): UserSpec[] {
  if (count === undefined) return specs;
  if (specs.length < count) throw new Error(`--users=${count} but ${source} lists only ${specs.length} user(s)`);
  return specs.slice(0, count);
}

/** Sign in; with `orgSlug` the session is PINNED to that organization. A
 * session pinned elsewhere (a member of one org signs in without naming one
 * and is auto-pinned to it) is refused on every `/o/<other-org>/...` route,
 * so once the harness org exists every investigator signs in pinned to it.
 *
 * /auth/login allows 10 per minute and a first run with a six-person roster
 * spends more than that, so a 429 is waited out (the response says how long)
 * a few times before it is reported. Later runs ride the session cache. */
async function login(email: string, password: string, orgSlug?: string): Promise<string | null> {
  for (let attempt = 0; ; attempt += 1) {
    const res = await api('/auth/login', { method: 'POST', body: { email, password, ...(orgSlug ? { orgSlug } : {}) } });
    if (res.status === 429) {
      const waitS = Math.min(Math.ceil(Number(res.headers.get('retry-after')) || 15), 65);
      if (attempt >= 3) throw new Error(`rate limited on /auth/login for ${email}: wait a few minutes and retry`);
      process.stdout.write(`${new Date().toISOString()} /auth/login is rate limited (10 per minute); waiting ${waitS}s before signing in ${email}\n`);
      await new Promise((r) => setTimeout(r, waitS * 1000));
      continue;
    }
    if (!res.ok) return null;
    const body = (await res.json()) as { accessToken?: string };
    return body.accessToken ?? null;
  }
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
    throw new Error(`${email} exists but the harness password was refused: delete the user locally, or give its real password in --users-file`);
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
  const hint =
    res.status === 429
      ? ' (core-api lets a person own only ORGS_MAX_PER_USER organizations, 2 by default, and the limit is permanent: ' +
        'point --org at an organization this user already owns, or give the file another founder)'
      : '';
  throw new Error(`organization ${orgSlug} could not be created: ${res.status} ${await res.text()}${hint}`);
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

async function inviteAndAccept(ownerToken: string, orgSlug: string, email: string, role: UserRole): Promise<string> {
  const invitedAt = Date.now();
  const invite = await api(`/o/${orgSlug}/invitations`, { method: 'POST', token: ownerToken, body: { email, role } });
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
  /** Without a users file, how many generated users to create (default 3).
   * With one, how many of its entries to take from the top; leave it out to
   * take every entry. */
  count?: number;
  orgSlug: string;
  orgName: string;
  usersFile?: string;
  log: (line: string) => void;
}

export interface Fleet {
  /** Members of the harness org in file order; the first owns (or admins) it. */
  members: Investigator[];
  /** Owners of a second organization (users-file `org`): not members of the
   * harness org, so no agent and no play walks them. */
  outsiders: Investigator[];
}

interface Listed {
  userId: string;
  displayName: string;
  role: string;
}

/** The `sub` of a session JWT, which is the user's id (core-api signs sessions with
 * `signSession(user.id, ...)`). The payload is only read, never verified: the server issued
 * the token and this names who it is for. Undefined when the token is not a JWT. */
export function jwtSubject(token: string): string | undefined {
  const part = token.split('.')[1];
  if (!part) return undefined;
  try {
    const sub = (JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { sub?: unknown }).sub;
    return typeof sub === 'string' && sub !== '' ? sub : undefined;
  } catch {
    return undefined;
  }
}

/** The members listing as `token` sees `orgSlug`; empty when it cannot be read. */
async function listMembers(token: string, orgSlug: string): Promise<Listed[]> {
  const res = await api(`/o/${orgSlug}/members`, { token });
  if (!res.ok) return [];
  return ((await res.json()) as { items: Listed[] }).items;
}

/**
 * Resolve the people of a run: members of `orgSlug`, the first being its
 * owner/admin, and the owners of any second organization the users file names.
 * Idempotent across runs: sessions are cached under `.runs/collab/session-<org>.json`
 * and re-validated before reuse; users and memberships created by an earlier
 * run are reused, never duplicated, so a member keeps the role it was invited
 * with (reported here when it is not the one asked for).
 */
export async function ensureFleet(opts: FleetOptions): Promise<Fleet> {
  const specs: UserSpec[] = opts.usersFile
    ? pickUsers(loadUsersFile(opts.usersFile), opts.count, opts.usersFile)
    : Array.from({ length: opts.count ?? 3 }, (_, i) => {
        const name = localName(i);
        return { name, email: localEmail(name), password: localPassword(name), derivedPassword: true, role: i === 0 ? ('owner' as const) : ('responder' as const) };
      });
  for (const spec of specs) {
    if (spec.org === opts.orgSlug) throw new Error(`${spec.email} names org "${spec.org}", which is the harness org; a second org needs another slug`);
  }

  const cache = loadCache(opts.orgSlug);
  const cacheUsable = cache && cache.baseUrl === CORE_API_BASE_URL && cache.orgSlug === opts.orgSlug;
  const cached = new Map((cacheUsable ? cache!.users : []).map((u) => [u.email, u]));

  const built: Array<{ spec: UserSpec; inv: Investigator }> = [];
  for (const [i, spec] of specs.entries()) {
    const targetOrg = spec.org ?? opts.orgSlug;
    // Entry 0 founds the harness org; a user with `org` founds its own. Both
    // sign in, create the org when it is missing, and own it. Anyone else is
    // invited into the harness org by entry 0.
    const founder = i === 0 || spec.org !== undefined;
    const make = (accessToken: string, role: string): Investigator => ({
      name: spec.name,
      email: spec.email,
      password: spec.password,
      accessToken,
      role,
      ...(spec.org ? { org: spec.org } : {}),
    });

    // A cached session that still holds member access needs no sign-in at all
    // (/auth/login allows 10 per minute; a fleet must not spend them on reruns).
    const prior = cached.get(spec.email);
    if (prior && (await isMember(prior.accessToken, targetOrg))) {
      built.push({ spec, inv: make(prior.accessToken, prior.role || spec.role) });
      opts.log(`investigator ${spec.name} (${spec.email}): ${founder ? 'owner' : 'member'} of ${targetOrg} (cached session)`);
      continue;
    }

    // Sign in PINNED to the org: a session auto-pinned to the user's other
    // organization is refused on this one. A pinned sign-in fails while the org
    // does not exist yet or the user is not a member, so fall back to an
    // unpinned sign-in (registering on the first run) for the bootstrap steps.
    let token = await login(spec.email, spec.password, targetOrg);
    if (founder) {
      // A user who already belongs to another org is given a session by a pinned
      // sign-in even when the org it names does not exist (the session is pinned
      // to their own), so "not a member" is the cue to create, not "no session".
      if (!token || !(await isMember(token, targetOrg))) {
        const bootstrap = token ?? (spec.derivedPassword ? await registerOrLogin(spec.email, spec.password) : await login(spec.email, spec.password));
        if (!bootstrap) throw new Error(`login failed for ${spec.email} (users-file password refused)`);
        await createOrReuseOrg(bootstrap, targetOrg, targetOrg === opts.orgSlug ? opts.orgName : `${opts.orgName} (${targetOrg})`);
        token = (await login(spec.email, spec.password, targetOrg)) ?? bootstrap;
      }
      if (!(await isMember(token, targetOrg))) {
        throw new Error(`${spec.email} is not a member of ${targetOrg}: with --users-file ${spec.org ? 'a user with org must be able to create it' : 'the first user must own or admin the org'}`);
      }
      built.push({ spec, inv: make(token, 'owner') });
      opts.log(`investigator ${spec.name} (${spec.email}): owner of ${targetOrg}`);
      continue;
    }
    if (!token || !(await isMember(token, targetOrg))) {
      if (spec.derivedPassword) {
        // Make sure the account exists with the harness password before inviting.
        await registerOrLogin(spec.email, spec.password);
      }
      opts.log(`investigator ${spec.name} (${spec.email}): not a member yet, inviting as ${spec.role} through the real invitation flow`);
      const accepted = await inviteAndAccept(built[0].inv.accessToken, opts.orgSlug, spec.email, spec.role);
      // The accept answers with a session already scoped to this org; sign in
      // again only when it is not (a sign-in is one of the 10 a minute).
      token = (await isMember(accepted, targetOrg)) ? accepted : await login(spec.email, spec.password, targetOrg);
      if (!token || !(await isMember(token, targetOrg))) throw new Error(`${spec.email} accepted the invitation but still has no member access`);
    }
    built.push({ spec, inv: make(token, spec.role) });
    opts.log(`investigator ${spec.name} (${spec.email}): member of ${targetOrg}`);
  }

  // The members listing is the truth about roles and ids. A role is set only at
  // invite time, so a member an earlier run created keeps the role it got; say
  // so when that is not the one asked for, and carry on with the actual one.
  const listings = new Map<string, Listed[]>();
  for (const { spec, inv } of built) {
    const targetOrg = spec.org ?? opts.orgSlug;
    if (!listings.has(targetOrg)) listings.set(targetOrg, await listMembers((spec.org ? inv : built[0].inv).accessToken, targetOrg));
    // By the id in the session token. The listing shows a display name a person has set in
    // preference to the email's local part, so matching on the local part loses anyone who ever
    // set one; it stays as the fallback for a token that is not a JWT.
    const listed = listings.get(targetOrg)!;
    const sub = jwtSubject(inv.accessToken);
    const hit = (sub ? listed.find((m) => m.userId === sub) : undefined) ?? listed.find((m) => m.displayName === inv.email.split('@')[0]);
    if (!hit) {
      opts.log(`investigator ${spec.name}: not found in the ${targetOrg} members listing; keeping role ${inv.role}`);
      continue;
    }
    inv.userId = hit.userId;
    if (hit.role !== spec.role) {
      opts.log(`WARNING: ${spec.name} (${spec.email}) was asked to be ${spec.role} in ${targetOrg} but already is ${hit.role}; continuing as ${hit.role} (a role is set only at invite time)`);
    }
    inv.role = hit.role;
  }

  saveCache({
    baseUrl: CORE_API_BASE_URL,
    orgSlug: opts.orgSlug,
    users: built.map(({ spec, inv }) => ({
      name: inv.name,
      email: inv.email,
      password: spec.derivedPassword ? inv.password : undefined,
      accessToken: inv.accessToken,
      role: inv.role,
      ...(inv.org ? { org: inv.org } : {}),
    })),
  });
  const all = built.map((b) => b.inv);
  return { members: all.filter((inv) => !inv.org), outsiders: all.filter((inv) => inv.org) };
}

/** The members of the harness org, for the harnesses that have no use for a
 * second organization's owners. */
export async function ensureInvestigators(opts: FleetOptions): Promise<Investigator[]> {
  return (await ensureFleet(opts)).members;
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
