import { Injectable, Logger } from '@nestjs/common';
import { IncidentsService } from '../incidents/incidents.service';
import { ImprovementsService } from '../improvements/improvements.service';
import { OrgMemoryReadService } from '../org-memory/org-memory-read.service';
import { MemoryEntryPresenter } from '../org-memory/memory-entry-presenter';
import { OVERVIEW_INCIDENT_LIMIT, assembleOverview, toOverviewMemory, type OrgOverview } from './overview.model';

@Injectable()
export class OverviewService {
  private readonly log = new Logger(OverviewService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly improvements: ImprovementsService,
    private readonly memory: OrgMemoryReadService,
    private readonly presenter: MemoryEntryPresenter,
  ) {}

  /** The four reads run together and settle on their own; see overview.model.ts. */
  async get(slug: string, tenantId: string): Promise<OrgOverview> {
    const [metrics, incidents, improvements, memory] = await Promise.allSettled([
      this.incidents.getOrgMetrics(slug),
      this.incidents.listIncidents(slug, { limit: OVERVIEW_INCIDENT_LIMIT }).then((page) => page.items),
      this.improvements.list(tenantId, 'open'),
      this.memory
        .listVisibleForMember(tenantId)
        .then((rows) => this.presenter.toListItems(tenantId, rows))
        .then(toOverviewMemory),
    ]);
    const overview = assembleOverview({ metrics, incidents, improvements, memory });
    if (overview.unavailable.length > 0) {
      this.log.warn(`overview for tenant ${tenantId}: unavailable parts: ${overview.unavailable.join(', ')}`);
    }
    return overview;
  }
}
