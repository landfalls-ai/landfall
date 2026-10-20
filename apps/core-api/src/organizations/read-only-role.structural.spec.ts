// read-only-role.structural.spec.ts: issue #2408, specs/20261020-viewer-read-only.
//
// Read from source, in the style of settings-routes.structural.spec.ts, so a
// new incident controller added without the read-only role check fails here
// and not in production:
//
//   1. Every controller declared under an `incidents` path (and the Demo
//      sandbox, which creates incidents) lists `ReadOnlyRoleGuard` in its
//      `@UseGuards`, after SessionAuthGuard and PoliciesGuard.
//   2. A controller that is deliberately left out is named below with a reason,
//      and the reason is checked: the writes it is allowed to have are listed,
//      and any other write route fails the spec.
//   3. `@AllowReadOnlyRole()` appears on exactly the three reviewed handlers.
//   4. The human share routes carry the full guard chain, and redeem stays open.
//   5. The session routes that open an incident from outside an incident path
//      (the manual trigger and the declared intent) carry the guard too.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC_ROOT = join(__dirname, '..');

function code(path: string): string {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function controllerFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      controllerFiles(full, out);
    } else if (full.endsWith('.controller.ts')) {
      out.push(full);
    }
  }
  return out;
}

function rel(path: string): string {
  return relative(SRC_ROOT, path).replace(/\\/g, '/');
}

interface ControllerDeclaration {
  file: string;
  className: string;
  path: string;
  guards: string[];
}

/** Every `@Controller('path') ... export class Name` in a source, with the guards listed at class level. */
function declarations(file: string, source: string): ControllerDeclaration[] {
  const out: ControllerDeclaration[] = [];
  const re = /@Controller\(([^)]*)\)([\s\S]*?)export class (\w+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const path = /['"`]([^'"`]*)['"`]/.exec(m[1])?.[1] ?? '';
    const guardList = /@UseGuards\(([^)]*)\)/.exec(m[2])?.[1] ?? '';
    out.push({
      file,
      className: m[3],
      path,
      guards: guardList.split(',').map((g) => g.trim()).filter(Boolean),
    });
  }
  return out;
}

/** The route handlers of a source: the verb, the path argument and the decorators around it. */
function routes(source: string): Array<{ verb: string; path: string; decorators: string }> {
  const out: Array<{ verb: string; path: string; decorators: string }> = [];
  const re = /((?:\s*@[A-Za-z]+\([^)]*\)\s*)*)\s*@(Get|Post|Put|Patch|Delete)\(([^)]*)\)((?:\s*@[A-Za-z]+\([^)]*\)\s*)*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    out.push({ verb: m[2], path: m[3].replace(/['"`]/g, '').trim(), decorators: `${m[1]} ${m[4]}` });
  }
  return out;
}

const WRITE_VERBS = new Set(['Post', 'Put', 'Patch', 'Delete']);

function writesOf(source: string): string[] {
  return routes(source)
    .filter((r) => WRITE_VERBS.has(r.verb))
    .map((r) => `${r.verb.toUpperCase()} ${r.path}`)
    .sort();
}

/**
 * Controllers that touch incident paths and do NOT carry the guard, with the
 * reason and the exact writes each is allowed to have. A new write route in
 * one of these files fails the spec and has to be decided on.
 */
const LEFT_OUT: Record<string, { reason: string; writes: string[] }> = {
  'edge/edge-join.controller.ts': {
    reason: 'a share-link ticket is the credential; the redeem route has no session and no user to hold a role',
    writes: ['POST redeem'],
  },
  'oncall/ack-redeem.controller.ts': {
    reason: 'a page acknowledgement ticket is the credential; the route has no session',
    writes: [],
  },
  'oncall/chat-bridge.controller.ts': {
    reason: 'every write is administrator-only at class level; only the status read is a member route',
    writes: ['DELETE approval', 'POST ', 'POST approval'],
  },
  'voice/voice-retention.controller.ts': {
    reason: 'administrator-only at class level (voice retention settings and expiring a recording)',
    writes: ['PATCH o/:slug/voice/retention', 'POST o/:slug/incidents/:incidentId/voice/recordings/:recordingId/expire'],
  },
  'triggers/multi-source.controller.ts': {
    reason: 'the incident-scoped controller (similar incidents, page draft) only reads; the POST is a dry-run normalizer under /triggers/:source, not an incident route',
    writes: ['POST normalize'],
  },
  'vetting/governance.controller.ts': { reason: 'reads only', writes: [] },
  'org-memory/org-memory-summary.controller.ts': { reason: 'reads only (the incident memory history and the org memory summary)', writes: [] },
  'org-memory/org-learning.controller.ts': { reason: 'reads only', writes: [] },
  'live-metrics/live-metrics.controller.ts': { reason: 'reads only', writes: [] },
  'signals/signals.controller.ts': {
    reason: 'the one incident write route is the signal proxy, a read of a telemetry source through a live proxy grant, not a change to the incident',
    writes: ['POST incidents/:id/plugins/:source/invoke'],
  },
};

/**
 * Guarded route by route instead of on the class, because the same controller
 * also holds an unauthenticated route (the ticket redeem). The last describe
 * block below checks each of its routes.
 */
const GUARDED_PER_ROUTE = new Set(['incidents/incident-share.controller.ts']);

/** Declared under a path that is an incident, or that creates one (the Demo sandbox). */
const isIncidentScoped = (path: string): boolean => /(^|\/)incidents(\/|$)/.test(path) || /(^|\/)practice(\/|$)/.test(path);

/**
 * Session controllers outside an incident path that still open an incident, so
 * the path rule above cannot find them. Each must carry the guard.
 *
 * The token-authenticated ways to open an incident are deliberately not here:
 * `POST /triggers` (ingest token), the provider webhooks and the generic trigger
 * endpoint run under their own guards with no `req.user`, and a viewer cannot
 * hold those credentials.
 */
const OPENS_AN_INCIDENT: Array<{ file: string; className: string; route: string; reason: string }> = [
  {
    file: 'edge/declared-intent.controller.ts',
    className: 'DeclaredIntentController',
    route: 'POST o/:slug/edge/declared-intent',
    reason: 'opens an incident',
  },
  {
    file: 'triggers/triggers.controller.ts',
    className: 'TriggersController',
    route: 'POST o/:slug/triggers',
    reason: 'opens an incident',
  },
];

const FILES = controllerFiles(SRC_ROOT).filter((f) => !f.endsWith('.spec.ts'));

describe('ReadOnlyRoleGuard is on every incident controller (issue #2408)', () => {
  const decls = FILES.flatMap((f) => declarations(rel(f), code(f)));
  const scoped = decls.filter((d) => isIncidentScoped(d.path));
  const attached = scoped.filter((d) => d.guards.includes('ReadOnlyRoleGuard'));

  it('finds the incident controllers (guards against a silently empty sweep)', () => {
    expect(scoped.length).toBeGreaterThanOrEqual(25);
    expect(attached.map((d) => d.className)).toEqual(
      expect.arrayContaining([
        'IncidentsController',
        'EdgeController',
        'ArtifactsController',
        'ArtifactGrantsController',
        'AdmissionController',
        'VettingController',
        'RoomContextController',
        'CommsController',
        'RemediationController',
        'PracticeController',
        'DashboardsController',
        'OnCallController',
        'ScribeController',
        'DiagnosisController',
        'FollowUpsController',
        'ClusterInvolvementController',
        'BusinessImpactController',
        'VoiceController',
        'VoiceRecordingController',
        'GuardrailDecisionsController',
      ]),
    );
  });

  it('every incident controller lists ReadOnlyRoleGuard, or is named in the left-out list', () => {
    const missing = scoped
      .filter((d) => !d.guards.includes('ReadOnlyRoleGuard') && !(d.file in LEFT_OUT) && !GUARDED_PER_ROUTE.has(d.file))
      .map((d) => `${d.file} ${d.className} (${d.path})`);
    expect(missing).toEqual([]);
  });

  it('runs it after SessionAuthGuard and PoliciesGuard', () => {
    for (const d of attached) {
      expect({ file: d.file, guards: d.guards }).toEqual({
        file: d.file,
        guards: expect.arrayContaining(['SessionAuthGuard', 'PoliciesGuard', 'ReadOnlyRoleGuard']),
      });
      expect(d.guards.indexOf('SessionAuthGuard')).toBeLessThan(d.guards.indexOf('PoliciesGuard'));
      expect(d.guards.indexOf('PoliciesGuard')).toBeLessThan(d.guards.indexOf('ReadOnlyRoleGuard'));
    }
  });

  it('every left-out file exists, and its reason still holds: it has exactly the writes listed', () => {
    for (const [file, { writes }] of Object.entries(LEFT_OUT)) {
      const source = code(join(SRC_ROOT, file));
      expect({ file, writes: writesOf(source) }).toEqual({ file, writes: [...writes].sort() });
    }
  });

  it('a controller with a route on an incident path is either guarded or left out', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      const source = code(f);
      const touchesIncidents = routes(source).some((r) => /(^|\/)incidents\//.test(r.path));
      if (!touchesIncidents) continue;
      const fileDecls = declarations(rel(f), source);
      const guarded = fileDecls.length > 0 && fileDecls.every((d) => d.guards.includes('ReadOnlyRoleGuard'));
      if (!guarded && !(rel(f) in LEFT_OUT) && !GUARDED_PER_ROUTE.has(rel(f))) offenders.push(rel(f));
    }
    expect(offenders).toEqual([]);
  });

  it('the left-out controllers are not also guarded (a stale entry would hide a decision)', () => {
    const stale = scoped.filter((d) => d.file in LEFT_OUT && d.guards.includes('ReadOnlyRoleGuard')).map((d) => d.file);
    expect(stale).toEqual([]);
  });
});

describe('session routes that open an incident from outside an incident path (issue #2408)', () => {
  it.each(OPENS_AN_INCIDENT.map((c) => [c.route, c] as const))('%s lists ReadOnlyRoleGuard after the other two', (_route, entry) => {
    const declaration = declarations(entry.file, code(join(SRC_ROOT, entry.file))).find((d) => d.className === entry.className);
    expect(declaration).toBeDefined();
    const { guards } = declaration!;
    expect(guards).toEqual(expect.arrayContaining(['SessionAuthGuard', 'PoliciesGuard', 'ReadOnlyRoleGuard']));
    expect(guards.indexOf('SessionAuthGuard')).toBeLessThan(guards.indexOf('PoliciesGuard'));
    expect(guards.indexOf('PoliciesGuard')).toBeLessThan(guards.indexOf('ReadOnlyRoleGuard'));
    expect(entry.reason).toBe('opens an incident');
  });
});

describe('@AllowReadOnlyRole() is used only where it was reviewed', () => {
  it('appears on exactly the web presence heartbeat and leave, and the batch widget data read', () => {
    const uses: string[] = [];
    for (const f of FILES) {
      const source = code(f);
      const re = /@AllowReadOnlyRole\(\)\s*(?:@[A-Za-z]+\([^)]*\)\s*)*(?:async\s+)?(\w+)\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(source)) !== null) uses.push(`${rel(f)}#${m[1]}`);
    }
    expect(uses.sort()).toEqual([
      'dashboards/dashboards.controller.ts#widgetsData',
      'edge/edge.controller.ts#webPresenceHeartbeat',
      'edge/edge.controller.ts#webPresenceLeave',
    ]);
  });

  it('is never applied to a whole controller', () => {
    for (const f of FILES) {
      expect({ file: rel(f), classLevel: /@AllowReadOnlyRole\(\)\s*(?:@[A-Za-z]+\([^)]*\)\s*)*export class/.test(code(f)) }).toEqual({
        file: rel(f),
        classLevel: false,
      });
    }
  });

  it('is used only on POST handlers that read (a body-carried batch) or write ephemeral presence', () => {
    const verbOf = (file: string, name: string): string | undefined => {
      const source = code(join(SRC_ROOT, file));
      const before = source.slice(0, source.indexOf(`${name}(`));
      return [...before.matchAll(/@(Get|Post|Put|Patch|Delete)\(/g)].pop()?.[1];
    };
    expect(verbOf('dashboards/dashboards.controller.ts', 'widgetsData')).toBe('Post');
    expect(verbOf('edge/edge.controller.ts', 'webPresenceHeartbeat')).toBe('Post');
    expect(verbOf('edge/edge.controller.ts', 'webPresenceLeave')).toBe('Post');
  });
});

describe('the human share routes (issue #2408)', () => {
  const source = code(join(SRC_ROOT, 'incidents/incident-share.controller.ts'));
  const byPath = (path: string) => routes(source).find((r) => r.verb === 'Post' && r.path === path);

  it.each(['', 'invite'])('POST %j needs a session, organization membership and a role that may write', (path) => {
    const route = byPath(path);
    expect(route).toBeDefined();
    expect(route!.decorators).toMatch(/@UseGuards\(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard\)/);
    expect(route!.decorators).toMatch(/@RequirePermission\('member'/);
  });

  it('POST redeem stays open: the ticket is the credential', () => {
    const route = byPath('redeem');
    expect(route).toBeDefined();
    expect(route!.decorators).not.toMatch(/@UseGuards/);
  });
});
