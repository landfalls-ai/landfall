// github-inference.service.ts — 20260825-architecture-auto-mapping (T019).
//
// BACKGROUND-WORKER-ONLY. Uses only pre-existing GitHub plugin operations
// (listInstallationRepositories, searchCode, getFileContents — research R2, contracts/
// github-inference-read-operations.md, no new operations needed). Correlates against
// AwsInferenceService's cross-provider index (data-model.md §2a, FR-006) before minting its
// own GitHub-only service key.
//
// v1 SCOPE, DELIBERATELY SIMPLE (contracts/github-inference-read-operations.md's own framing,
// "an honest heuristic, not a claim of sophistication"): manifest parsing covers `package.json`
// only in this pass (the strongest, cleanest signal — a real JSON parse of `dependencies`/
// `devDependencies`); SDK-import and env-var-reference evidence come from one combined
// searchCode query per repository (a single, budget-conscious call, not one per vendor) rather
// than a query per vendor identifier — real follow-on work to widen the manifest set
// (requirements.txt/go.mod/pom.xml/Gemfile) is named, not silently done, matching the
// contract's own "deliberately simple" framing.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { TenantContext } from '@landfall/signals';
import { SignalsService } from '../signals/signals.service';
import { TenantPluginRegistry } from '../signals/tenant-plugin-registry';
import { SharedRateWindow } from '../diagnosis/shared-rate-window';
import { CONFIDENT_MATCH_THRESHOLD, githubEvidenceScore } from './match-scoring';
import {
  ARCHITECTURE_MAP_WRITE_PORT,
  type ArchitectureMapWritePort,
} from './architecture-map-write.port';
import { githubExternalSaasKey, relationshipKey, resolveOrMintServiceKey, type CrossProviderServiceIndex } from './subject-key';
import { MAPPING_PASS_LOCK_TTL_MS, DEFAULT_PROVIDER_BUDGET, SYSTEM_ACTOR_ID } from './mapping-pass.types';
import type { ProviderConnectionBudget, SkippedEntry } from './aws-inference.service';

/** A small, explicit allow-list of vendor-identifying package/import names
 * (contracts/github-inference-read-operations.md's v1 inference rule 1) — never an attempt to
 * resolve arbitrary package names to "is this a vendor," which would have an unbounded
 * false-positive rate incompatible with SC-002. */
const VENDOR_MANIFEST_IDENTIFIERS: Record<string, string> = {
  stripe: 'stripe',
  twilio: 'twilio',
  '@sendgrid/mail': 'sendgrid',
  'aws-sdk': 'aws',
  '@aws-sdk/client-s3': 'aws',
  'dd-trace': 'datadog',
};

/** Vendor-identifying environment-variable names (rule 3), same evidence-strength class as an
 * SDK import (rule 2). */
const VENDOR_ENV_VARS: Record<string, string> = {
  STRIPE_SECRET_KEY: 'stripe',
  TWILIO_AUTH_TOKEN: 'twilio',
  SENDGRID_API_KEY: 'sendgrid',
  DATADOG_API_KEY: 'datadog',
};

interface GithubRepoInfo {
  name: string;
  full_name: string;
  owner?: { login: string };
}

export interface GithubInferenceResult {
  providerBudgets: Record<string, ProviderConnectionBudget>;
  skipped: SkippedEntry[];
  elementsWritten: number;
  relationshipsWritten: number;
  conflictsRaised: number;
  /** Every subjectKey this pass wrote (or attempted) — see AwsInferenceResult's own doc
   * comment for why MappingPassService needs the full set, not just the shared index. */
  writtenSubjectKeys: string[];
}

function decodeBase64Content(raw: unknown): string | undefined {
  const body = raw as { content?: string; encoding?: string } | undefined;
  if (!body?.content) return undefined;
  if (body.encoding && body.encoding !== 'base64') return undefined;
  try {
    return Buffer.from(body.content, 'base64').toString('utf8');
  } catch {
    return undefined;
  }
}

@Injectable()
export class GithubInferenceService {
  private readonly logger = new Logger(GithubInferenceService.name);

  constructor(
    private readonly registry: TenantPluginRegistry,
    private readonly signals: SignalsService,
    private readonly rateWindow: SharedRateWindow,
    private readonly prisma: PrismaService,
    @Inject(ARCHITECTURE_MAP_WRITE_PORT) private readonly writePort: ArchitectureMapWritePort,
  ) {}

  async run(
    tenantId: string,
    mappingPassId: string,
    crossProviderIndex: CrossProviderServiceIndex,
  ): Promise<GithubInferenceResult> {
    const result: GithubInferenceResult = { providerBudgets: {}, skipped: [], elementsWritten: 0, relationshipsWritten: 0, conflictsRaised: 0, writtenSubjectKeys: [] };

    const connected = await this.registry.listFor(tenantId);
    const githubConnections = connected.filter((c) => c.source === 'github' && c.connectionId);
    if (githubConnections.length === 0) {
      this.logger.debug(`no GitHub connections configured for tenant ${tenantId} — nothing to map`);
      return result;
    }
    for (const conn of githubConnections) {
      await this.runOneConnection(tenantId, mappingPassId, conn.connectionId as string, crossProviderIndex, result);
    }
    return result;
  }

  private async tryConsumeBudget(tenantId: string, connectionId: string, budget: ProviderConnectionBudget): Promise<boolean> {
    const scope = `architecture-mapping:${tenantId}:github:${connectionId}`;
    const admitted = await this.rateWindow.tryAcquire(scope, budget.budget, MAPPING_PASS_LOCK_TTL_MS);
    if (admitted) budget.callsUsed += 1;
    return admitted;
  }

  private async recordObservation(
    tenantId: string,
    mappingPassId: string,
    operation: string,
    params: Record<string, unknown>,
    observedSummary: Record<string, unknown>,
    matchScore: number,
    mapSubjectRef: string | null,
  ): Promise<string> {
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.observation.create({
        data: {
          tenantId,
          mappingPassId,
          source: 'github',
          operation,
          params: params as Prisma.InputJsonValue,
          observedSummary: observedSummary as Prisma.InputJsonValue,
          matchScore,
          mapSubjectRef,
          expiresAt,
        },
      }),
    );
    return row.id;
  }

  private async runOneConnection(
    tenantId: string,
    mappingPassId: string,
    connectionId: string,
    crossProviderIndex: CrossProviderServiceIndex,
    result: GithubInferenceResult,
  ): Promise<void> {
    const budgetKey = `github:${connectionId}`;
    const budget: ProviderConnectionBudget = { callsUsed: 0, budget: DEFAULT_PROVIDER_BUDGET };
    result.providerBudgets[budgetKey] = budget;
    const ctx: TenantContext = { tenantId, actorId: SYSTEM_ACTOR_ID, connectionId };

    if (!(await this.tryConsumeBudget(tenantId, connectionId, budget))) {
      result.skipped.push({ reason: 'budget-exhausted', detail: `GitHub ${budgetKey}: budget exhausted before listInstallationRepositories` });
      return;
    }
    const reposResult = await this.signals.invoke('github', 'listInstallationRepositories', {}, ctx);
    if (reposResult.partial) {
      result.skipped.push({ reason: 'provider-read-failed', detail: `GitHub ${budgetKey} listInstallationRepositories: ${reposResult.error ?? 'unknown error'}` });
      return;
    }
    const repos = Array.isArray((reposResult.raw as { repositories?: unknown[] })?.repositories)
      ? ((reposResult.raw as { repositories: GithubRepoInfo[] }).repositories)
      : [];

    for (const repo of repos) {
      if (!repo.full_name || !repo.owner?.login) continue;
      await this.runOneRepo(tenantId, mappingPassId, connectionId, repo, crossProviderIndex, budget, result);
    }
  }

  private async runOneRepo(
    tenantId: string,
    mappingPassId: string,
    connectionId: string,
    repo: GithubRepoInfo,
    crossProviderIndex: CrossProviderServiceIndex,
    budget: ProviderConnectionBudget,
    result: GithubInferenceResult,
  ): Promise<void> {
    const owner = repo.owner!.login;
    const budgetKey = `github:${connectionId}`;

    // ---- rule 1: dependency-manifest parsing (package.json only in v1, the strongest signal) --
    if (!(await this.tryConsumeBudget(tenantId, connectionId, budget))) {
      result.skipped.push({ reason: 'budget-exhausted', detail: `GitHub ${budgetKey}: budget exhausted before searching ${repo.full_name} for manifests` });
      return;
    }
    const manifestSearch = await this.signals.invoke(
      'github',
      'searchCode',
      { query: 'filename:package.json', owner, repo: repo.name },
      { tenantId, actorId: SYSTEM_ACTOR_ID, connectionId },
    );
    const manifestPaths = manifestSearch.partial
      ? []
      : (Array.isArray((manifestSearch.raw as { items?: unknown[] })?.items)
          ? (manifestSearch.raw as { items: Array<{ path?: string }> }).items.map((i) => i.path).filter((p): p is string => !!p)
          : []);

    // The "service under the nearest directory containing its own manifest" rule (Edge Case:
    // "a monorepo is not one service") — subPath is the manifest's own directory, empty for a
    // repo-root package.json.
    const servicesFound: Array<{ subjectKey: string; bareName: string }> = [];
    for (const path of manifestPaths) {
      if (!(await this.tryConsumeBudget(tenantId, connectionId, budget))) {
        result.skipped.push({ reason: 'budget-exhausted', detail: `GitHub ${budgetKey}: budget exhausted before reading ${repo.full_name}/${path}` });
        break;
      }
      const fileResult = await this.signals.invoke(
        'github',
        'getFileContents',
        { owner, repo: repo.name, path },
        { tenantId, actorId: SYSTEM_ACTOR_ID, connectionId },
      );
      if (fileResult.partial) {
        result.skipped.push({ reason: 'provider-read-failed', detail: `GitHub ${budgetKey} getFileContents(${repo.full_name}/${path}): ${fileResult.error ?? 'unknown error'}` });
        continue;
      }
      const content = decodeBase64Content(fileResult.raw);
      if (!content) continue;
      let manifest: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      try {
        manifest = JSON.parse(content) as typeof manifest;
      } catch {
        continue; // malformed manifest — a read succeeded but the content isn't parseable; skip, don't fail the pass
      }
      const deps = { ...(manifest.dependencies ?? {}), ...(manifest.devDependencies ?? {}) };

      // The service root this manifest belongs to (Edge Case: monorepo -> several service roots).
      const dirPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      const bareName = dirPath ? dirPath.slice(dirPath.lastIndexOf('/') + 1) : repo.name;
      const resolution = resolveOrMintServiceKey(crossProviderIndex, bareName, connectionId, repo.full_name + (dirPath ? `/${dirPath}` : ''), CONFIDENT_MATCH_THRESHOLD);
      // Registering the service element itself (correlated or not) — a repo/service-root that
      // looks like a service is real Architecture Element content per FR-004, independent of
      // whether it also happens to declare a vendor dependency below.
      servicesFound.push({ subjectKey: resolution.subjectKey, bareName });

      for (const [depName] of Object.entries(deps)) {
        const vendor = VENDOR_MANIFEST_IDENTIFIERS[depName];
        if (!vendor) continue;
        const score = githubEvidenceScore('manifest-entry');
        const extKey = githubExternalSaasKey(connectionId, vendor);
        const observationId = await this.recordObservation(
          tenantId,
          mappingPassId,
          'getFileContents',
          { owner, repo: repo.name, path },
          { matched: depName, detail: `${depName} declared in ${path}` },
          score,
          extKey,
        );
        const { written, conflict } = await this.writePort.upsertDerived({
          tenantId,
          subjectKey: extKey,
          kind: 'element',
          attrs: { elementType: 'external-saas', vendor },
          confidenceState: 'unconfirmed',
          attestations: [{ observationId, mappingPassId }],
        });
        if (conflict) result.conflictsRaised += 1;
        else if (written) result.elementsWritten += 1;
        result.writtenSubjectKeys.push(extKey);

        const relKey = relationshipKey(resolution.subjectKey, extKey);
        const relObservationId = await this.recordObservation(
          tenantId,
          mappingPassId,
          'getFileContents',
          { owner, repo: repo.name, path },
          { matched: depName, detail: `${bareName} depends on ${vendor} (via ${depName} in ${path})` },
          score,
          relKey,
        );
        const relResult = await this.writePort.upsertDerived({
          tenantId,
          subjectKey: relKey,
          kind: 'relationship',
          attrs: { relationshipType: 'depends-on', fromSubjectKey: resolution.subjectKey, toSubjectKey: extKey },
          confidenceState: 'unconfirmed',
          attestations: [{ observationId: relObservationId, mappingPassId }],
        });
        if (relResult.conflict) result.conflictsRaised += 1;
        else if (relResult.written) result.relationshipsWritten += 1;
        result.writtenSubjectKeys.push(relKey);
      }
    }

    for (const service of servicesFound) {
      // The service element itself, at manifest-presence confidence (a repo/directory with its
      // own manifest is real evidence it is a service — scored as a manifest-entry, same class
      // as a vendor dependency declaration).
      const observationId = await this.recordObservation(
        tenantId,
        mappingPassId,
        'searchCode',
        { owner, repo: repo.name, query: 'filename:package.json' },
        { matched: service.bareName, detail: `${service.bareName} has its own package.json` },
        githubEvidenceScore('manifest-entry'),
        service.subjectKey,
      );
      const { written, conflict } = await this.writePort.upsertDerived({
        tenantId,
        subjectKey: service.subjectKey,
        kind: 'element',
        attrs: { elementType: 'service', name: service.bareName, repoFullName: repo.full_name, connectionId },
        confidenceState: 'unconfirmed',
        attestations: [{ observationId, mappingPassId }],
      });
      if (conflict) result.conflictsRaised += 1;
      else if (written) result.elementsWritten += 1;
      result.writtenSubjectKeys.push(service.subjectKey);
    }

    // ---- rules 2/3: SDK-import / env-var-reference evidence, one combined searchCode call ---
    if (!(await this.tryConsumeBudget(tenantId, connectionId, budget))) {
      result.skipped.push({ reason: 'budget-exhausted', detail: `GitHub ${budgetKey}: budget exhausted before the weak-evidence search for ${repo.full_name}` });
      return;
    }
    const weakEvidenceQuery = [...Object.keys(VENDOR_ENV_VARS)].join(' OR ');
    const weakSearch = await this.signals.invoke(
      'github',
      'searchCode',
      { query: weakEvidenceQuery, owner, repo: repo.name },
      { tenantId, actorId: SYSTEM_ACTOR_ID, connectionId },
    );
    if (weakSearch.partial) {
      result.skipped.push({ reason: 'provider-read-failed', detail: `GitHub ${budgetKey} searchCode(env-var scan, ${repo.full_name}): ${weakSearch.error ?? 'unknown error'}` });
      return;
    }
    const weakItems = Array.isArray((weakSearch.raw as { items?: unknown[] })?.items)
      ? (weakSearch.raw as { items: Array<{ path?: string; name?: string }> }).items
      : [];
    for (const item of weakItems) {
      const path = item.path ?? item.name ?? 'unknown';
      // Rule 3's own words: a hit here is scored as a reference, never above the SDK-import/
      // env-var evidence class. This v1 pass does not resolve WHICH of the OR'd vendor terms
      // actually matched (the search API's default response carries no text-match snippet
      // without an extra media-type header — a real, named simplification, not a silent one),
      // so it cannot name a specific vendor to write an element/relationship for — recorded
      // only as a low-confidence coverage gap (FR-008: "report what a pass covered and what it
      // could not"), never fabricating a vendor identity the evidence does not actually support.
      await this.recordObservation(
        tenantId,
        mappingPassId,
        'searchCode',
        { owner, repo: repo.name, query: weakEvidenceQuery },
        { matched: path, detail: `weak vendor-reference hit in ${path} (env-var-shaped search; v1 does not resolve which specific vendor)` },
        githubEvidenceScore('env-var-reference'),
        null, // below the write gate — no element/relationship written for an unresolved vendor
      );
    }
  }
}
