// run.ts — `pnpm nx run edge:scenario -- --scenario=six-investigators`
// (Landfall Edge T079/T080; quickstart.md §7).
//
// The command quickstart.md documents, made real. It prints the scenario's own
// output so the numbers SC-004 and FR-020 are judged on are PRODUCED rather than
// asserted about somewhere a reader cannot see — the same discipline T063's
// `SC-002 coverage: 9/9` line established in Phase 4.
//
// It lives beside the specs rather than under `src/` because the scenario IS the
// eval: `six-investigators.spec.ts` and `gate-off.spec.ts` import the same
// module, so the command and the test can never drift into measuring two
// different things.
import { runScenario } from './six-investigators';
import { configSchema } from '../../../../libs/config/src/config.schema';

function flag(name: string): string | undefined {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit?.split('=').slice(1).join('=');
}

const SCENARIOS: Record<string, () => void> = {
  'six-investigators': () => {
    // The gate's own environment variable, read the way core-api reads it:
    // through the config schema, whose default is what "unset" means. Since
    // Main-Context Governance FR-027 that default is TRUE (`.env.example`,
    // `libs/config/src/config.schema.ts`), so an unset env runs the gate ON —
    // the same run a live tenant gets; `ADMISSION_GATE_ENABLED=false` is the
    // explicit way to ask for the quiet path (`gate-off.spec.ts` covers it).
    const gateEnabled = configSchema.shape.ADMISSION_GATE_ENABLED.parse(process.env.ADMISSION_GATE_ENABLED) === 'true';
    const result = runScenario({ gateEnabled });

    process.stdout.write(`scenario: six-investigators (admission gate ${gateEnabled ? 'ON' : 'OFF'})\n`);
    process.stdout.write(`events: ${result.eventCount}\n`);
    for (const t of result.tallies) {
      process.stdout.write(
        `  ${t.humanActorId.padEnd(8)} interrupts=${t.interrupts} demoted=${t.demoted} ` +
          `next-turn=${t.nextTurn} mirror=${t.availableOnRead} suppressed=${t.suppressed}\n`,
      );
    }
    process.stdout.write(
      `SC-004: max interrupts for any participant = ${result.maxInterruptsAnyParticipant}\n`,
    );
    process.stdout.write(`rules that fired: ${result.interruptRuleIds.join(', ') || '(none)'}\n`);
  },
};

const name = flag('scenario') ?? 'six-investigators';
const run = SCENARIOS[name];
if (!run) {
  process.stderr.write(`unknown scenario "${name}". Known: ${Object.keys(SCENARIOS).join(', ')}\n`);
  process.exit(2);
}
run();
