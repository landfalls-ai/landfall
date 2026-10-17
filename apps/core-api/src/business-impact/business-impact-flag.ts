// The BUSINESS_IMPACT_ENABLED switch (specs/20261017-business-process-impact, research.md R10).
//
// Read from the environment directly, exactly like VOICE_AUDIO_ENABLED in voice.module.ts: Nest module
// metadata (which controllers exist) is computed before the DI container, so the route registration
// cannot wait for AppConfigService. One function, so the module and the brief read the same answer.
export function isBusinessImpactEnabled(): boolean {
  return process.env.BUSINESS_IMPACT_ENABLED === 'true';
}
