// guardrail-config.service.ts — the tenant's guardrail rule set, read and
// written (Landfall Edge T159/T161; `data-model.md` §11,
// `contracts/control-plane.md` §7 "Rule distribution" and §8).
//
// ⚠️ DEFAULT-OFF, ADMIN-GATED, AND **404 RATHER THAN 403** WHEN OFF. That is the
// posture `DeclaredIntentService` argues for in this same directory, in its own
// words: *"a refusal that says 'not allowed' also says 'this exists and your org
// could turn it on'."* An organization that never opted in should not be able to
// learn from a status code that the feature exists.
//
// ⚠️ THE RULE VOCABULARY IS VALIDATED AT SAVE TIME AGAINST A CLOSED SERVER-SIDE
// ENUM, AND THAT IS THE SECURITY BOUNDARY RATHER THAN A TIDINESS RULE
// (`data-model.md` §11, `edge-guardrail.ts`'s header). The local PDP matches a
// tool call's computed CLASSIFICATION against a rule's `classification`. A
// client that could store a classification outside the enum could store one no
// classifier ever produces — a rule that exists, reads as protection in the
// admin UI, and matches nothing forever.
//
// ⚠️ AND IT IS VALIDATED WITH `libs/contracts`' OWN SCHEMA, THE SAME OBJECT THE
// DAEMON VALIDATES WITH (`guardrails/rules.ts`). Three readers — where it is
// SAVED (here), where it is DISTRIBUTED (the route below), and where it is
// ENFORCED (the laptop) — and one declaration. Two declarations would be two
// vocabularies, and the drift would surface as a rule the server accepted and
// the laptop silently ignored.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { GuardrailConfigSchema, type GuardrailConfig } from '@landfall/contracts';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';

import { edgeSpan } from './edge-telemetry';

@Injectable()
export class GuardrailConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The set to distribute to an attached edge session.
   *
   * ⚠️ THROWS 404 WHEN THE COLUMN IS NULL — never returns an empty-but-present
   * config. "This org has no guardrails" and "this org has an empty rule set"
   * are different facts, and the daemon's `rules.ts` distinguishes them:
   * `undefined` reports `inactive` in the panel, while a present-but-empty set
   * reports `active` and refuses nothing. Manufacturing the second from the
   * first would tell every un-opted-in organization that its guardrails are
   * working.
   */
  async read(slug: string): Promise<GuardrailConfig> {
    // T218 — rule DISTRIBUTION is on the span path because "the laptop is
    // enforcing a rule set from last week" is invisible from the server
    // otherwise: the daemon's own staleness report (T218's health surface) says
    // what it HAS, and this says when it was last handed one.
    return edgeSpan('edge.guardrail.distribute', {}, async () => {
      const tenantId = await this.requireTenant(slug);
      const config = await this.readRaw(tenantId);
      if (!config) throw new NotFoundException('Not found');
      return config;
    });
  }

  /**
   * The same read, for an internal caller that must distinguish "none" from a
   * failure. Used by the join path, where an org with no guardrails is the
   * COMMON case and must not produce a 404 in a log every time somebody joins.
   */
  async readForTenant(tenantId: string): Promise<GuardrailConfig | undefined> {
    return this.readRaw(tenantId);
  }

  /**
   * Save a rule set.
   *
   * ⚠️ THE WHOLE SET IS REPLACED, NEVER MERGED. A merge would make removing a
   * rule a different operation from adding one, and "I deleted that rule and it
   * kept firing" is the single worst thing a policy surface can do.
   */
  async write(slug: string, raw: unknown): Promise<GuardrailConfig> {
    // ⚠️ NOTHING FROM `raw` REACHES THE SPAN. It is admin-supplied and the
    // rejection path already refuses to echo it into the audit chain for the
    // same reason; a trace backend is a wider audience than that log, not a
    // narrower one.
    return edgeSpan('edge.guardrail.write', {}, () => this.writeImpl(slug, raw));
  }

  private async writeImpl(slug: string, raw: unknown): Promise<GuardrailConfig> {
    const tenantId = await this.requireTenant(slug);
    const parsed = GuardrailConfigSchema.safeParse(raw);
    if (!parsed.success) {
      // The message names the closed vocabulary rather than echoing the
      // rejected value: the input is admin-supplied and would otherwise be
      // reflected into a response and, through the audit interceptor, into the
      // hash-chained log.
      throw new BadRequestException(
        'guardrail config must be { enabled, version, asOf, rules[] } with each rule naming a known action classification',
      );
    }
    // ⚠️ DUPLICATE RULE IDS ARE REFUSED RATHER THAN DEDUPED. `pdp.ts` picks the
    // strongest matching rule and reports its id; two rules sharing an id make
    // that report ambiguous, and an ambiguous rule id is an audit entry nobody
    // can trace back to a policy.
    const ids = new Set<string>();
    for (const rule of parsed.data.rules) {
      if (ids.has(rule.ruleId)) {
        throw new BadRequestException(`duplicate guardrail ruleId: ${rule.ruleId}`);
      }
      ids.add(rule.ruleId);
    }

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({
        where: { id: tenantId },
        data: { guardrailConfig: parsed.data },
      }),
    );
    return parsed.data;
  }

  private async readRaw(tenantId: string): Promise<GuardrailConfig | undefined> {
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { guardrailConfig: true },
      }),
    );
    if (!org?.guardrailConfig) return undefined;
    const parsed = GuardrailConfigSchema.safeParse(org.guardrailConfig);
    // ⚠️ A STORED VALUE THAT NO LONGER VALIDATES IS NOT SERVED. It reads as
    // "none", which the daemon reports as `inactive` — visible — rather than
    // being pushed to a laptop that would then have to decide what a
    // half-understood rule means. The same direction `rules.ts` takes on a
    // corrupt cache, from the other end of the wire.
    return parsed.success ? parsed.data : undefined;
  }

  /** slug → tenant id, 404 when unknown. Never a bare `findUnique({slug})`:
   * dev runs as `landfall_app` under FORCE RLS, where a pre-tenant read matches
   * zero rows and every route 404s for organizations that plainly exist. */
  private async requireTenant(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException('Organization not found');
    return tenantId;
  }
}
