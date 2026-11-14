// providers/remote.provider.ts — the remote source `TriggerProvider`
// (20260906-204144-data-source-sdk, research R7, rebased onto pluggable-core US4's
// provider registry). `isRemoteSourceTrigger`/`normalizeRemoteSource` are moved verbatim
// out of the old `../normalize.ts` sniff chain; the severity arm is the `remote` branch
// `../resolve.ts`'s `resolveSeverity` used to carry. Registered LAST in
// `TRIGGER_PROVIDER_IDS` order (`libs/contracts/src/trigger-sources.ts`): its detector is
// the narrowest of the shared ingest-token surface's providers, an explicit
// `landfallSource: 'remote'` discriminator no other provider's payload carries, so its
// position in the registry cannot change what any earlier provider accepts.
//
// The org-side existence, install state and health of the named connection are checked
// in `TriggersService.assertRemoteConnection`, not here: this file is PURE (the
// `TriggerProvider` port's own rule) and has no tenant to check a connection against.

import { UnprocessableEntityException } from '@nestjs/common';
import {
  normalizeTriggerLinks,
  normalizeTriggerTags,
  tagEntriesFromStrings,
  type NormalizedTrigger,
  type Severity,
  type TriggerProvider,
} from '@landfall/triggers';
import { SourceTriggerPayloadSchema, type SourceTriggerPayload } from '@landfall/signals';
import { asRecord, contentHash, resolveEntityFromHints, str } from './shared';

/**
 * A remote source's trigger is recognized by its explicit discriminator
 * (`landfallSource: 'remote'`) plus the two fields nothing can be attributed
 * without: the connection and a title.
 */
export function isRemoteSourceTrigger(body: Record<string, unknown>): boolean {
  return body['landfallSource'] === 'remote' && Boolean(str(body, 'connectionId')) && Boolean(str(body, 'title'));
}

/**
 * A remote source's `SourceTriggerPayload` (contracts/source-protocol.md) → the
 * pipeline's {@link NormalizedTrigger}. Validated against the protocol's own schema, so
 * a body that passes {@link isRemoteSourceTrigger} but not the contract (a severity
 * outside sev1..sev4, a malformed timestamp) is a loud 422, never a quiet default.
 *
 * `externalRef.system` is `remote:<connectionId>`, so each connection keeps its own
 * alert identity; `id` is the service's `dedupKey` (the ATTACH key) or, absent one, a
 * content hash. `deliveryIdSource` is `'provider'` only when the service stated a
 * `dedupKey`: a service that names its alerts is trusted to mean the same alert when it
 * repeats the key, so a byte-identical re-send of the same delivery is a replay; without
 * a key every delivery is derived and a repeat is recorded as a repeat.
 */
export function normalizeRemoteSource(body: Record<string, unknown>): NormalizedTrigger {
  const parsed = SourceTriggerPayloadSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new UnprocessableEntityException(
      `Invalid remote source trigger: ${issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'malformed payload'}`,
    );
  }
  const payload: SourceTriggerPayload = parsed.data;
  const kind = payload.kind ?? 'trigger';
  const occurredAt = payload.occurredAt ? new Date(payload.occurredAt).toISOString() : new Date().toISOString();
  const rawPayload: Record<string, unknown> = { ...body };
  const summary = payload.summary ?? '';
  const hash = contentHash(rawPayload);
  // specs/20261017-oncall-routing-autopage (review 4): the `key:value` hints as routing tags.
  const tags = normalizeTriggerTags(tagEntriesFromStrings(payload.entityHints ?? []));
  // The service's own links (a runbook, a dashboard, a view of the evidence in its product),
  // through the same http(s)-only, deduplicated, capped filter every provider's links take.
  // A link with no `kind` is a plain `link`; a `runbook` is read when the investigation starts.
  const links = normalizeTriggerLinks((payload.links ?? []).map((l) => ({ kind: l.kind ?? 'link', url: l.url, label: l.label })));

  return {
    source: 'remote',
    title: payload.title,
    occurredAt,
    entityHints: payload.entityHints ?? [],
    severityHints: { priority: payload.severity, state: kind },
    rawSummary: summary.length > 500 ? `${summary.slice(0, 499)}…` : summary || payload.title,
    rawPayload,
    externalRef: {
      system: `remote:${payload.connectionId}`,
      id: payload.dedupKey ?? hash,
      deliveryId: hash,
      ...(payload.url ? { url: payload.url } : {}),
    },
    deliveryIdSource: payload.dedupKey ? 'provider' : 'derived',
    kind,
    ...(tags ? { tags } : {}),
    ...(links.length ? { links } : {}),
  };
}

/** The connection a remote trigger names, read back from its `externalRef.system`. */
export function remoteConnectionIdOf(trigger: NormalizedTrigger): string | undefined {
  const system = trigger.externalRef?.system ?? '';
  return system.startsWith('remote:') && system.length > 'remote:'.length ? system.slice('remote:'.length) : undefined;
}

/**
 * Every incident.triggered payload lacking a per-source severity arm used to fall
 * through to the `cloudwatch` default and be stamped `basis: "cloudwatch state=ALARM"`
 * — provenance that is simply false (Constitution IV). This is that arm for `remote`.
 */
export function remoteTriggerSeverity(trigger: NormalizedTrigger): Severity {
  const priority = trigger.severityHints.priority;
  const connection = remoteConnectionIdOf(trigger) ?? 'unknown';
  if (priority && /^sev[1-4]$/.test(priority)) {
    return { severity: priority, basis: `remote connection=${connection} severity=${priority}` };
  }
  return { severity: 'sev3', basis: 'remote default' };
}

export const remoteProvider: TriggerProvider = {
  id: 'remote',
  auth: { mode: 'ingest-token', secretRef: 'organization.triggerIngestTokenHash' },
  maxBodyBytes: 512 * 1024,
  detects: (body) => isRemoteSourceTrigger(asRecord(body)),
  normalize: (body) => normalizeRemoteSource(asRecord(body)),
  resolveEntity: resolveEntityFromHints,
  severity: remoteTriggerSeverity,
  capabilities: () => ({ detection: true, identity: true, recovery: true, formBody: false, urlSlug: false }),
};
