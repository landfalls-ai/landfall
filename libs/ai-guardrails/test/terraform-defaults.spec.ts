// terraform-defaults.spec.ts: the numbers exist twice, once in the app (DEFAULT_AI_LIMITS) and once in Terraform
// (deploy/aws/modules/ai_guardrails/main.tf `default_limits`), and the module's own comment promises they are
// equal. Review of PR #2354 found them drifting (the Bedrock wait and the per run ceilings were changed in one
// place and the runbook in another), so this reads the Terraform and fails on any difference. It also fails if a
// limit the app reads has no SSM parameter, or a parameter has no matching limit.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_LIMIT_ENV_KEYS, DEFAULT_AI_LIMITS, parseAiLimits } from '../src';

const MAIN_TF = readFileSync(join(__dirname, '../../../deploy/aws/modules/ai_guardrails/main.tf'), 'utf8');

/** `name = 123` lines inside the `default_limits = { ... }` block. */
function terraformDefaults(): Record<string, number> {
  const block = /default_limits = \{([\s\S]*?)\n  \}/.exec(MAIN_TF);
  if (!block) throw new Error('default_limits block not found in modules/ai_guardrails/main.tf');
  const out: Record<string, number> = {};
  for (const m of block[1]!.matchAll(/^\s*([a-z_]+)\s*=\s*(\d+)\s*$/gm)) out[m[1]!] = Number(m[2]);
  return out;
}

/** `ENV_NAME = tostring(local.limits.name)` lines of the ssm_values map. */
function terraformEnvMap(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of MAIN_TF.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*tostring\(local\.limits\.([a-z_]+)\)/gm)) out[m[1]!] = m[2]!;
  return out;
}

describe('the Terraform defaults equal the app defaults', () => {
  it('every numeric limit the app reads from the environment has an SSM parameter in Terraform', () => {
    const map = terraformEnvMap();
    const numericKeys = AI_LIMIT_ENV_KEYS.filter((k) => !['AI_ENABLED', 'AI_REQUIRE_VERIFIED_EMAIL_SINCE', 'SIGNUP_BLOCKED_EMAIL_DOMAINS'].includes(k));
    expect(numericKeys.filter((k) => !(k in map))).toEqual([]);
  });

  it('parsing the environment Terraform would produce gives exactly the app defaults', () => {
    const defaults = terraformDefaults();
    const map = terraformEnvMap();
    const env: Record<string, string> = {};
    for (const [envName, tfName] of Object.entries(map)) {
      if (!(tfName in defaults)) throw new Error(`${envName} reads local.limits.${tfName}, which has no default in default_limits`);
      env[envName] = String(defaults[tfName]);
    }
    expect(parseAiLimits(env)).toEqual(DEFAULT_AI_LIMITS);
  });

  it('default_limits has no key that no parameter uses', () => {
    const used = new Set(Object.values(terraformEnvMap()));
    expect(Object.keys(terraformDefaults()).filter((k) => !used.has(k))).toEqual([]);
  });
});
