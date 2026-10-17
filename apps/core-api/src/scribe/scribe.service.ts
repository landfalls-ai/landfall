// scribe.service.ts — the postmortem scribe (feature 008). READS the incident
// timeline and projects a draft via @landfall/scribe; a human can save a draft
// snapshot (an appended event). Read-only — no external publish (that is 009).
//
// ── FR-051's REDACTION BOUNDARY LIVES HERE (Landfall Edge T187/T188) ────────
//
// ⚠️ BEFORE THIS, THERE WAS NO COVERAGE ANYWHERE. `buildPostmortem` copies
// payload text VERBATIM (`s(p.text)` at `postmortem.ts:76`), this service
// returned the draft unfiltered, and the store itself is unredacted
// (`incidents.service.ts:263-289` persists payloads as-is with no secret
// filter). A credential pasted into a chat message during an incident reached
// the post-incident record intact, and nothing in the repo would have noticed.
//
// ⚠️ THE BOUNDARY IS IN THE SERVICE, NOT IN THE PROJECTION, AND THAT IS
// STRUCTURAL. `buildPostmortem` must stay a PURE, replayable fold (Principle IV;
// its own whole-object determinism test in `libs/scribe/test/postmortem.spec.ts`
// is the guard). A redactor inside it would make the projection's output depend
// on a mutable detector list. This mirrors how `libs/mcp-gateway/src/mapping.ts`
// owns `serializeToolResult` rather than pushing it into each tool.
//
// ⚠️ ONE RULESET, TWO ENFORCEMENT POINTS — NOT TWO DETECTOR LISTS (T188;
// `spec.md` FR-009/FR-051, settled in Clarifications 2026-08-31 follow-up). This
// calls `@landfall/edge-redaction`'s `serializeCapture` — THE module the Edge
// daemon runs at capture time on a responder's laptop, and the one T074 already
// runs server-side. Adding a detector to `libs/edge-redaction` changes this
// record's output with NO second edit anywhere, and
// `postmortem-redaction.integration-spec.ts` asserts exactly that rather than
// trusting the convention. What is deliberately NOT reused, and why, is written
// down in `libs/edge-redaction/src/serialize.ts`'s header: `mcp-gateway`'s
// `RAW_ID_KEYS` drops `humanactorid`/`remediationid`/`incidentid` — keys this
// draft legitimately carries — and `assertNoRawIdentifiers` would throw on
// `PostmortemDraft.incidentId` today.
//
// ⚠️ THE VOICE DIGEST STILL PASSES THROUGH, AND 020d's INVARIANT STILL HOLDS
// (T188(a)). `postmortem.ts:364-389` says the digest is copied verbatim and
// *"never interpreted (constitution V)"*. The shared ruleset only REMOVES
// matched values; it never rewrites, summarizes or reinterprets conversation
// text. So the digest passes the same chokepoint as everything else and the
// invariant is intact. An exempt path would be a hole in a guarantee stated as
// absolute, which is worse than the tension it would have resolved.
//
// ⚠️ FAIL CLOSED. `serializeCapture` THROWS when credential material survives
// the pass. The record then does not render, and that is the correct trade: a
// record that is visibly unavailable is a problem somebody fixes, and a record
// that quietly carries a live credential is not. The error names the CLASS only
// — never the value and never an offset, since an offset plus a length is most
// of a secret.
import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import {
  buildPostmortem,
  draftedEvent,
  renderPostmortemMarkdown,
  type PostIncidentRecord,
  type PostmortemDraft,
  type RenderedRecord,
  type ScribeEvent,
} from '@landfall/scribe';
import { EdgeRedactionViolation, serializeCapture } from '@landfall/edge-redaction';
import { IncidentsService } from '../incidents/incidents.service';
import { ArtifactsService } from '../artifacts/artifacts.service';
import { ModuleRef } from '@nestjs/core';
import type { GovernanceService, GovernanceFoldOptions } from '../vetting/governance.service';
import { GOVERNANCE_SERVICE } from '../vetting/injection-tokens';
import { isBusinessImpactEnabled } from '../business-impact/business-impact-flag';
import { BusinessImpactService } from '../business-impact/business-impact.service';
import type { BusinessImpactRecordSection } from '@landfall/scribe';

// `PostIncidentRecord` / `RecordRedactionNote` are declared in `@landfall/scribe`
// beside the projection they wrap, NOT here — T189's drift fix. The web client
// consumes the same declaration this service produces, so a new section can
// never again be projected server-side and silently never rendered.
export type { PostIncidentRecord, RecordRedactionNote } from '@landfall/scribe';

@Injectable()
export class ScribeService {
  private readonly logger = new Logger(ScribeService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly artifacts: ArtifactsService,
    // Feature 20260904-095747 (D4, FR-016, research R4): the SAME gate and
    // roster the live Context tab is built with, so the record's headline,
    // its "considered, not admitted" appendix and its main-context section are
    // computed against the organization's real gate mode and the room's real
    // joined-human count rather than the fold's conservative defaults.
    // Feature 20260904-095747 (D4): the record is folded with the SAME gate and
    // roster the Context tab uses (`GovernanceService.optionsFor`). Resolved
    // lazily: importing `VettingModule` here closed a ring at boot
    // (Scribe → Vetting → ParticipantActor → Edge → … → Demo → Scribe), which
    // the integration stack refused to start on. Same precedent as
    // `incidents.controller.ts` and `edge-staging.service.ts`.
    private readonly moduleRef: ModuleRef,
  ) {}

  private get governance(): GovernanceService {
    return this.moduleRef.get<GovernanceService>(GOVERNANCE_SERVICE, { strict: false });
  }

  /**
   * THE RECORD OF REFERENCE (FR-049, US7 AS4): the live view, projected fresh
   * from the timeline and passed through FR-051's boundary.
   *
   * SC-013's 2-minute bound is measured against THIS being queryable and
   * complete — it is a pure fold over events that already exist at closure, so
   * there is no generation step to wait for.
   *
   * ⚠️ IT RESOLVES THE INCIDENT'S DISPLAY ID AND HANDS IT TO THE FOLD. Feature
   * 031's `"{organization} {number}"` is the only id a reader may see, and it is
   * NOT derivable from the timeline (the org name is current tenant state, and a
   * rename must move the label), so the lookup belongs on this side of the
   * boundary — the same reason redaction does. `buildPostmortem` stays pure.
   * Before this, the exported record's title and filename were the raw uuid.
   */
  async getDraft(slug: string, incidentId: string): Promise<PostIncidentRecord> {
    const [label, events, options] = await this.inputs(slug, incidentId);
    return this.redactRecord(buildPostmortem(incidentId, events, label, options), incidentId);
  }

  /**
   * Everything the fold takes that is not the timeline, plus the timeline,
   * read together: the display id (feature 031), and the organization's real
   * gate and the room's real roster (feature 20260904-095747, FR-016, from
   * `GovernanceService.optionsFor`, the same values the Context tab is built
   * with). One seam for the served record and the saved draft, so the two can
   * never be folded against different inputs.
   */
  private async inputs(slug: string, incidentId: string): Promise<[string, ScribeEvent[], GovernanceFoldOptions & { businessImpact?: BusinessImpactRecordSection | null }]> {
    const [label, events, options] = await Promise.all([
      this.incidents.getDisplayId(slug, incidentId),
      this.events(slug, incidentId),
      this.governance.optionsFor(slug, incidentId),
    ]);
    const businessImpact = await this.businessImpactOf(slug, events);
    return [label, events, businessImpact ? { ...options, businessImpact } : options];
  }

  /**
   * specs/20261017-business-impact-v2 slice 3: the record's Business impact section, computed from the same
   * projections the room uses (the catalog is tenant state, so like the display id it is resolved on this side of
   * the fold). Off, or on any failure, it is absent and the record is exactly what it was without the feature.
   */
  private async businessImpactOf(slug: string, events: ScribeEvent[]): Promise<BusinessImpactRecordSection | null> {
    if (!isBusinessImpactEnabled()) return null;
    try {
      return await this.moduleRef.get(BusinessImpactService, { strict: false }).recordSection(slug, events as never);
    } catch (err) {
      this.logger.warn(`business impact section not built: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * The record rendered to a file, WITHOUT sharing it.
   *
   * Its own step so the exported bytes and the live view can be asserted against
   * the SAME corpus in one test: "one projection, one redaction, two
   * presentations" (T190(2)) is only a property if both presentations are
   * reachable from the same seam.
   */
  async renderRecord(slug: string, incidentId: string): Promise<RenderedRecord> {
    return renderPostmortemMarkdown(await this.getDraft(slug, incidentId));
  }

  /**
   * Export the record to a file and share it into the room (T190(2)).
   *
   * ⚠️ IT RIDES `upload_artifact`, NOT A NEW PIPELINE (FR-049). The exported
   * file becomes an ORDINARY war-room artifact: the platform's size/type policy,
   * an `artifact.shared` timeline event, object-store storage, the sandboxed
   * render path, and the existing cross-incident/cross-tenant scoping — none of
   * which a bespoke download route would have inherited.
   *
   * ⚠️ IT RENDERS FROM THE SAME REDACTED DRAFT THE LIVE VIEW SERVES, so an
   * export can never be less redacted than the page it came from. `getDraft` is
   * the only way in, and `renderPostmortemMarkdown` holds no redactor of its own.
   */
  async exportRecord(slug: string, incidentId: string, actorId: string) {
    const rendered = await this.renderRecord(slug, incidentId);
    return this.artifacts.share(slug, incidentId, actorId, {
      filename: rendered.filename,
      contentType: rendered.contentType,
      dataBase64: Buffer.from(rendered.content, 'utf8').toString('base64'),
    });
  }

  /** Save a draft snapshot (event-sourced, auditable). Returns the saved summary. */
  async saveDraft(slug: string, incidentId: string, author: string) {
    const [label, events, options] = await this.inputs(slug, incidentId);
    const draft = buildPostmortem(incidentId, events, label, options);
    const ev = draftedEvent(author, new Date().toISOString(), draft.summary);
    await this.append(slug, incidentId, ev.type, ev.payload, author);
    return { saved: true, summary: draft.summary };
  }

  /**
   * FR-051's boundary, in one place, on the way out.
   *
   * `serializeCapture` redacts the whole structure (values AND keys, at any
   * depth), serializes, and ASSERTS that no credential material survived —
   * throwing if any did. The redacted VALUE is what we return, because the
   * caller wants an object; the serialization is what the assertion runs over.
   * Both come from ONE call, so they cannot diverge.
   */
  private redactRecord(draft: PostmortemDraft, incidentId: string): PostIncidentRecord {
    try {
      const { redaction } = serializeCapture(draft);
      return {
        ...redaction.value,
        redaction: {
          redacted: redaction.redacted,
          redactionCount: redaction.redactionCount,
          firedRuleIds: [...redaction.firedRuleIds],
        },
      };
    } catch (e) {
      if (e instanceof EdgeRedactionViolation) {
        // The message names a CLASS ("a JWT-shaped string"), never a value —
        // `EdgeRedactionViolation` is built that way on purpose, because an
        // error message is a log line.
        this.logger.error(`postmortem record refused for incident ${incidentId}: ${e.message}`);
        throw new InternalServerErrorException({
          reason: 'the post-incident record could not be served: credential material survived redaction',
          kind: e.kind,
        });
      }
      throw e;
    }
  }

  private async events(slug: string, incidentId: string): Promise<ScribeEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', actorType: e.actorType as 'human' | 'system' | undefined, actorId: e.actorId, occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append postmortem draft after retries');
  }
}
