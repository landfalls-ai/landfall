// scribe.service.ts — the postmortem scribe (feature 008). READS the incident
// timeline and projects a draft via @landfall/scribe; a human can save a draft
// snapshot (an appended event). Read-only — no external publish (that is 009).
import { ConflictException, Injectable } from '@nestjs/common';
import { buildPostmortem, draftedEvent, type ScribeEvent } from '@landfall/scribe';
import { IncidentsService } from '../incidents/incidents.service';

@Injectable()
export class ScribeService {
  constructor(private readonly incidents: IncidentsService) {}

  /** The current postmortem draft, projected fresh from the timeline. */
  async getDraft(slug: string, incidentId: string) {
    const events = await this.events(slug, incidentId);
    return buildPostmortem(incidentId, events);
  }

  /** Save a draft snapshot (event-sourced, auditable). Returns the saved summary. */
  async saveDraft(slug: string, incidentId: string, author: string) {
    const draft = buildPostmortem(incidentId, await this.events(slug, incidentId));
    const ev = draftedEvent(author, new Date().toISOString(), draft.summary);
    await this.append(slug, incidentId, ev.type, ev.payload, author);
    return { saved: true, summary: draft.summary };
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
