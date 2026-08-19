// github-repo-mapping.service.ts — feature 20260818-202035 (US5, T032). The
// automatic repo→service mapping pass: the moment an organization's GitHub
// connection completes, read-only-explore what repositories the installation
// has and match them against the organization's own known services, writing
// confident matches into the SAME ConfigStore-backed `repoMappings` array the
// existing manual mapping UI already writes — closing research D15 (the
// GitHub integration's live agent path had no way to learn a service's repo,
// only the incident-trigger direction did) for real, using the actual
// mechanism D15 itself named, not a parallel store.
//
// See specs/20260818-202035-beacon-chat-code-context/research.md D6 and
// contracts/repo-mapping-automatic.md for the full design record, including
// three corrections made mid-implementation: (1) the snippet/repo-listing
// capability needed a genuinely new plugin operation (T031, still added to
// GithubPlugin and tested, though this service ends up NOT using it — see
// (3) below); (2) T034's Org Memory mirror is honestly deferred — a real
// structural mismatch (Org Memory's write path requires a genuine incident
// claim to cite, which an automatic connection-triggered pass doesn't have),
// not fabricated; (3) this service calls `GithubAppAuth` directly rather than
// going through `SignalsService`/`TenantPluginRegistry` — a first attempt
// wiring `IntegrationsModule` back to `SignalsModule` (even with forwardRef
// on both ends) still failed `app-module-graph.spec.ts`'s real DI-graph
// compile: the cycle runs through THREE modules (SignalsModule →
// TenantSignalsModule → IntegrationsModule → SignalsModule), not the
// two-module shape forwardRef cleanly resolves. `GithubAppAuth` is already a
// plain, non-circular provider inside `IntegrationsModule`, so calling it
// directly (mirroring `github.plugin.ts`'s own installation-token + fetch
// pattern) sidesteps the cycle entirely instead of fighting it.
import { Injectable, Logger, Inject } from '@nestjs/common';
import type { ConfigStore } from '@landfall/integrations';
import { GithubAppAuth } from '@landfall/integrations';
import { tracedFetch } from '@landfall/observability';
import { CONFIG_STORE } from './config-store.token';
import { IntegrationsService } from './integrations.service';
import { IncidentsService } from '../incidents/incidents.service';

const GITHUB_API_BASE = 'https://api.github.com';

/** T030's decision: candidate service names come from the tenant's own
 * recent incident history — the distinct `entity.id` values of kind
 * 'service' seen on each incident's own `incident.triggered` event (read at
 * throughSeq:0 — bounded to the first event, never a full-timeline scan).
 * A service with zero incident history isn't a mapping candidate yet. */
interface KnownService {
  name: string;
}

interface RepoMappingEntry {
  service: string;
  owner: string;
  repo: string;
  path?: string;
  provenance?: 'manual' | 'automatic';
  status?: 'confirmed' | 'pending-confirmation';
  confidence?: number;
}

interface GithubRepoInfo {
  name: string;
  owner: { login: string };
}

/** T032's confidence-scoring cutoff — an exact (case-insensitive) service↔repo
 * name match is CONFIRMED; anything weaker (substring match either
 * direction) is PENDING-CONFIRMATION, never silently promoted (FR-015). */
const CONFIDENT_MATCH_THRESHOLD = 0.9;

@Injectable()
export class GithubRepoMappingService {
  private readonly logger = new Logger(GithubRepoMappingService.name);

  constructor(
    private readonly githubAppAuth: GithubAppAuth,
    private readonly incidents: IncidentsService,
    private readonly integrations: IntegrationsService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
  ) {}

  /**
   * Fire-and-forget, best-effort — called right after a GitHub connection
   * completes (T033). Never throws to the caller; a failure here must not
   * disturb the connection flow that already succeeded.
   */
  async run(slug: string, tenantId: string): Promise<void> {
    try {
      const services = await this.knownServices(slug);
      if (!services.length) {
        this.logger.debug(`no known services with incident history for ${slug} — nothing to map yet`);
        return;
      }

      const entry = await this.store.get(tenantId, 'github', 'default');
      const nonSecrets = entry?.nonSecrets as { installationId?: string; repoMappings?: RepoMappingEntry[] } | undefined;
      const installationId = nonSecrets?.installationId;
      if (!installationId) {
        this.logger.debug(`no installationId on record for ${slug}'s GitHub connection — nothing to map yet`);
        return;
      }

      const repos = await this.installationRepos(installationId);
      if (!repos.length) {
        this.logger.debug(`GitHub installation for ${slug} reports no accessible repositories`);
        return;
      }

      const existing = (nonSecrets?.repoMappings ?? []) as RepoMappingEntry[];
      const byService = new Map(existing.map((m) => [m.service, m]));

      const next = [...existing];
      let changed = false;
      for (const service of services) {
        const current = byService.get(service.name);
        // FR-016: never overwrite a manual (or legacy, provenance-less —
        // treated as manual for safety) entry.
        if (current && current.provenance !== 'automatic') continue;

        const match = this.bestMatch(service.name, repos);
        if (!match) continue;

        const mapping: RepoMappingEntry = {
          service: service.name,
          owner: match.owner,
          repo: match.repo,
          provenance: 'automatic',
          status: match.confidence >= CONFIDENT_MATCH_THRESHOLD ? 'confirmed' : 'pending-confirmation',
          confidence: match.confidence,
        };
        const idx = next.findIndex((m) => m.service === service.name);
        if (idx >= 0) next[idx] = mapping;
        else next.push(mapping);
        changed = true;
      }

      if (changed) {
        await this.integrations.patchConfig(slug, 'github', 'default', { repoMappings: next });
        this.logger.log(`automatic repo mapping updated for ${slug}: ${next.filter((m) => m.provenance === 'automatic').length} automatic entr(y/ies)`);
      }
    } catch (e) {
      this.logger.warn(`automatic repo mapping failed for ${slug}: ${(e as Error).message}`);
    }
  }

  private async knownServices(slug: string): Promise<KnownService[]> {
    const { items } = await this.incidents.listIncidents(slug, { limit: 100 });
    const names = new Set<string>();
    for (const item of items) {
      try {
        const rows = await this.incidents.getTimeline(slug, item.id, 0); // throughSeq:0 — first event only
        const triggered = rows.find((r) => r.type === 'incident.triggered');
        const entity = (triggered?.payload as Record<string, unknown> | undefined)?.entity as Record<string, unknown> | undefined;
        if (entity && typeof entity === 'object' && entity.kind === 'service' && typeof entity.id === 'string' && entity.id) {
          names.add(entity.id);
        }
      } catch (e) {
        // one unreadable incident must not abort the whole enumeration
        this.logger.debug(`skipping incident ${item.id} while enumerating known services: ${(e as Error).message}`);
      }
    }
    return [...names].map((name) => ({ name }));
  }

  /** Mirrors `github.plugin.ts`'s own installation-token + fetch pattern
   * (GithubAppAuth.installationToken() → GET /installation/repositories) —
   * deliberately NOT routed through SignalsService/GithubPlugin, to avoid the
   * cross-module cycle documented in this file's header comment. */
  private async installationRepos(installationId: string): Promise<GithubRepoInfo[]> {
    const token = await this.githubAppAuth.installationToken(installationId);
    const r = await tracedFetch(`${GITHUB_API_BASE}/installation/repositories?per_page=100`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!r.ok) throw new Error(`GitHub installation/repositories HTTP ${r.status}`);
    const body = (await r.json()) as { repositories?: GithubRepoInfo[] };
    return Array.isArray(body.repositories) ? body.repositories : [];
  }

  /**
   * A deliberately simple, honest heuristic — not a claim of sophisticated
   * matching. Exact (case-insensitive) name match is the only case that
   * reaches CONFIDENT_MATCH_THRESHOLD; a substring match either direction
   * (e.g. service "checkout" vs. repo "checkout-service") is a real but
   * weaker signal, always PENDING-CONFIRMATION (FR-015) — never silently
   * promoted to confirmed just because nothing better was found.
   */
  private bestMatch(service: string, repos: GithubRepoInfo[]): { owner: string; repo: string; confidence: number } | null {
    const s = service.toLowerCase();
    let best: { owner: string; repo: string; confidence: number } | null = null;
    for (const r of repos) {
      const name = r.name.toLowerCase();
      let confidence = 0;
      if (name === s) confidence = 1;
      else if (name.includes(s) || s.includes(name)) confidence = 0.5;
      if (confidence > (best?.confidence ?? 0)) {
        best = { owner: r.owner.login, repo: r.name, confidence };
      }
    }
    return best;
  }
}
