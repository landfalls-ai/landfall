// resources.ts — feature 20260921-112107 (contracts/resources-api.md): the
// organisation's page for one entity. A browser-side mirror of the contracts
// `ResourcePageView` (this lib cannot import `@landfall/contracts`).
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export interface EntityRefView {
  kind: string;
  id: string;
  label?: string;
  relations?: Array<{ kind: string; id: string }>;
}
export interface IncidentRefView {
  id: string;
  number: number;
  displayId: string;
  title: string;
  status: string;
  severity: string;
  createdAt: string;
}
export interface ResourcePageView {
  entity: EntityRefView;
  key: string;
  architecture: { id: string; elementType: string; title: string; summary?: string; confidence: string } | null;
  triggered: IncidentRefView[];
  widgets: Array<{ incident: IncidentRefView; widgets: Array<{ widgetId: string; title: string; type: string; builtAt: string }> }>;
  totals: { triggered: number; widgets: number };
}

export async function getResourcePage(slug: string, key: string): Promise<ResourcePageView> {
  return fetchJson(`${orgPath(slug)}/resources?key=${encodeURIComponent(key)}`);
}
