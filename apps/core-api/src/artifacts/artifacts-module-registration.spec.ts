// artifacts-module-registration.spec.ts — 20260825-service-extraction-roadmap
// US5: the kill-switch posture is "route does not exist", and for a dynamic
// register() module that is decided by which controllers the returned metadata
// carries. Unit-level on purpose: inside one jest worker a second integration
// boot cannot re-evaluate AppModule's imports array (Node module caching), so
// the integration spec covers the flag-ON path end to end and THIS file pins
// both register() outcomes deterministically.
import 'reflect-metadata';
import { ArtifactsModule } from './artifacts.module';
import { ArtifactsController } from './artifacts.controller';
import { ArtifactGrantsController } from './artifact-grants.controller';

describe('ArtifactsModule.register() — grant-route kill switch', () => {
  const prior = process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED;
  afterEach(() => {
    if (prior === undefined) delete process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED;
    else process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED = prior;
  });

  it('flag unset/false: only the base64 controller exists — no grant routes at all', () => {
    delete process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED;
    const mod = ArtifactsModule.register();
    expect(mod.controllers).toEqual([ArtifactsController]);
  });

  it("flag 'true': the grant controller is mounted alongside the base64 one", () => {
    process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED = 'true';
    const mod = ArtifactsModule.register();
    expect(mod.controllers).toContain(ArtifactsController);
    expect(mod.controllers).toContain(ArtifactGrantsController);
  });

  it('anything that is not exactly "true" is OFF (fail-closed house posture)', () => {
    process.env.ARTIFACT_DIRECT_UPLOAD_ENABLED = 'True';
    expect(ArtifactsModule.register().controllers).toEqual([ArtifactsController]);
  });
});
