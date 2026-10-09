// collab/scenario.ts — `--scenario=<key>`: create the war room the way a real
// alert does, through @landfall/simulation's ScenarioRunner against LocalStack
// and the org's real ingest trigger. Same mechanism `../index.ts` drives; here
// it is only the room's origin — Beacon will start on it (it needs Ollama, and
// its outcome is not this harness's concern), and the fleet joins alongside.
import { HttpTriggerGateway, ScenarioRunner, scenarioByKey, TelemetrySimulator } from '@landfall/simulation';
import { configureAwsConnection, CORE_API_BASE_URL, mintIngestToken } from '../bootstrap';
import { readTimeline } from './incident';
import type { Investigator } from './types';

export async function materializeScenario(
  owner: Investigator,
  orgSlug: string,
  scenarioKey: string,
  log: (line: string) => void,
): Promise<{ incidentId: string; title: string }> {
  await configureAwsConnection(owner.accessToken, orgSlug);
  const ingestToken = await mintIngestToken(owner.accessToken, orgSlug);
  const simulator = new TelemetrySimulator({
    endpoint: process.env.AWS_ENDPOINT_URL ?? 'http://localhost:4566',
    region: process.env.AWS_REGION ?? 'us-east-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
  });
  const scenario = scenarioByKey(scenarioKey)();
  const runner = new ScenarioRunner({ simulator, triggerGateway: new HttpTriggerGateway(CORE_API_BASE_URL, ingestToken) });
  const result = await runner.run(scenario);
  if (!result.incident) throw new Error(`scenario "${scenarioKey}" has no fireTrigger phase — it cannot open an incident`);
  log(`scenario ${scenarioKey} materialized against LocalStack and fired its trigger: incident ${result.incident.incidentId}`);
  // A scenario has no display title of its own: the trigger names the incident.
  // Read the title the trigger actually gave it, so the brief play verifies
  // against what a joining agent should see, not against the scenario key.
  const events = await readTimeline(owner.accessToken, orgSlug, result.incident.incidentId);
  const opened = events.find((e) => e.type === 'incident.opened');
  return { incidentId: result.incident.incidentId, title: String(opened?.payload?.['title'] ?? '') };
}
