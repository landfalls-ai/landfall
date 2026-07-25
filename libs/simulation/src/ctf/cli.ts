// `nx run simulation:ctf` — one-shot CTF game setup (feature 022).
//
// Seeds LocalStack with the canonical cloudfront-5xx telemetry AND a few planted
// infra issues (the flags), advances the scenario to the FAULT phase and STOPS
// there (the environment stays broken for the game), firing the real trigger so
// a war room opens. Prints the game-master card: flags, incident, and the AWS
// CLI setup each participant (human or edge agent) uses to hunt.
//
// Env:
//   AWS_ENDPOINT_URL      LocalStack endpoint (default http://localhost:4566)
//   AWS_REGION            default us-east-1
//   AWS_ACCESS_KEY_ID     default test
//   AWS_SECRET_ACCESS_KEY default test
//   TRIGGER_BASE_URL      core-api base URL (optional; enables the trigger fire)
//   INGEST_TOKEN          per-tenant ingest token (required with TRIGGER_BASE_URL)

import { TelemetrySimulator } from '../simulator';
import { ScenarioRunner, HttpTriggerGateway } from '../runner';
import { cloudfront5xxScenario, paymentsDegradedScenario } from '../scenarios';
import { plantCtfFlags, type CtfAwsConfig, type CtfFlag } from './flags';
import { plantPaymentsFlags } from './payments-flags';

/** CTF_SCENARIO env → (scenario factory, flag planter). Default cloudfront-5xx. */
function resolveScenario(key: string) {
  if (key === 'payments-degraded') {
    return { label: 'payments-degraded', scenario: paymentsDegradedScenario(), plant: plantPaymentsFlags };
  }
  return { label: 'cloudfront-5xx', scenario: cloudfront5xxScenario(), plant: (cfg: CtfAwsConfig, now: number) => plantCtfFlags(cfg, now) };
}

function out(line = ''): void {
  process.stdout.write(`${line}\n`);
}

async function main(): Promise<void> {
  const endpoint = process.env.AWS_ENDPOINT_URL ?? 'http://localhost:4566';
  const aws = {
    endpoint,
    region: process.env.AWS_REGION ?? 'us-east-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
  };

  const triggerBaseUrl = process.env.TRIGGER_BASE_URL;
  const ingestToken = process.env.INGEST_TOKEN;
  const triggerGateway =
    triggerBaseUrl && ingestToken
      ? new HttpTriggerGateway(triggerBaseUrl, ingestToken)
      : undefined;

  const { label, scenario, plant } = resolveScenario(process.env.CTF_SCENARIO ?? 'cloudfront-5xx');
  out(`[ctf] scenario: ${label}`);
  out('[ctf] planting flags into LocalStack…');
  const flags: CtfFlag[] = await plant(aws, Date.now());

  // CTF_SKIP_TELEMETRY=1 opens the incident WITHOUT pre-writing any metrics, so
  // the war room starts with empty widgets and the live feeder fills them on
  // camera. We still fire the trigger (from the fault phase payload) so a room
  // opens, but skip the simulator's telemetry writes.
  const skipTelemetry = process.env.CTF_SKIP_TELEMETRY === '1';
  let result: { incident?: unknown; windows?: unknown };
  if (skipTelemetry) {
    out('[ctf] SKIP_TELEMETRY — opening the incident with EMPTY widgets (live feeder fills them)…');
    const faultTrigger = scenario.phases.find((p) => p.name === 'fault')?.fireTrigger;
    let incident: unknown;
    if (faultTrigger && triggerGateway) incident = await triggerGateway.fire(faultTrigger.payload);
    result = { incident };
  } else {
    out('[ctf] writing scenario telemetry (baseline → FAULT, stays broken)…');
    const runner = new ScenarioRunner({
      simulator: new TelemetrySimulator(aws),
      triggerGateway,
    });
    runner.begin(scenario);
    await runner.advanceTo('fault'); // deliberately NO recovery — the game is on
    result = runner.result();
  }

  out();
  out('══════════════ LANDFALL CTF — GAME ON ══════════════');
  out();
  if (result.incident) {
    out(`Incident opened: ${JSON.stringify(result.incident)}`);
  } else {
    out('No trigger fired (set TRIGGER_BASE_URL + INGEST_TOKEN to auto-open the war room,');
    out('or open one manually: POST /o/<slug>/triggers).');
  }
  out();
  out('Participant setup — a dedicated AWS CLI profile against LocalStack:');
  out('  aws configure set aws_access_key_id test --profile ctf');
  out('  aws configure set aws_secret_access_key test --profile ctf');
  out('  aws configure set region us-east-1 --profile ctf');
  out(`  export AWS_PROFILE=ctf AWS_ENDPOINT_URL=${endpoint}`);
  out('  aws sts get-caller-identity   # sanity check (any values work on LocalStack)');
  out();
  out(`Flags planted (game-master eyes only — ${flags.length}):`);
  for (const f of flags) {
    out(`  ◦ [${f.id}] ${f.planted}`);
    out(`      capture: ${f.capture}`);
  }
  out();
  out('Telemetry windows:');
  out(`  ${JSON.stringify(result.windows, null, 2)}`);
}

main().catch((error: unknown) => {
  process.stderr.write(`simulation:ctf failed: ${String(error)}\n`);
  process.exit(1);
});
