// `nx run simulation:run --scenario <key>` entrypoint (feature 002, US3, T030).
//
// Drives a scenario against a locally-running stack: the telemetry simulator
// writes into LocalStack (AWS_ENDPOINT_URL + dummy creds) and, when a trigger
// URL + ingest token are provided, `fireTrigger` posts to the REAL trigger
// gateway. Purely a dev/CI driver — never a product path.
//
// Env:
//   AWS_ENDPOINT_URL      LocalStack endpoint (required)
//   AWS_REGION            default us-east-1
//   AWS_ACCESS_KEY_ID     default test
//   AWS_SECRET_ACCESS_KEY default test
//   TRIGGER_BASE_URL      base URL of core-api (optional; enables fireTrigger)
//   INGEST_TOKEN          per-tenant ingest token (required with TRIGGER_BASE_URL)

import { TelemetrySimulator } from './simulator';
import { ScenarioRunner, HttpTriggerGateway } from './runner';
import { scenarioByKey } from './scenarios';

/** Read `--flag value` (or `--flag=value`) from argv. */
function flag(args: string[], name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) {
    return eq.slice(name.length + 1);
  }
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const key = flag(args, '--scenario') ?? 'cloudfront-5xx';

  const endpoint = process.env.AWS_ENDPOINT_URL;
  if (!endpoint) {
    throw new Error('AWS_ENDPOINT_URL is required (point it at LocalStack)');
  }

  const simulator = new TelemetrySimulator({
    endpoint,
    region: process.env.AWS_REGION ?? 'us-east-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
  });

  const triggerBaseUrl = process.env.TRIGGER_BASE_URL;
  const ingestToken = process.env.INGEST_TOKEN;
  const triggerGateway =
    triggerBaseUrl && ingestToken
      ? new HttpTriggerGateway(triggerBaseUrl, ingestToken)
      : undefined;

  const scenario = scenarioByKey(key)();
  const runner = new ScenarioRunner({ simulator, triggerGateway });
  const result = await runner.run(scenario);

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`simulation:run failed: ${String(error)}\n`);
  process.exit(1);
});
