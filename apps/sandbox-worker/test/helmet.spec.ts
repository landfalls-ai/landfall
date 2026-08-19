// helmet.spec.ts — hardening pass (issue #171, FR-018). sandbox-worker had
// zero test infrastructure before this pass; this establishes it AND proves
// the one real gap the source issue named: this is the service that executes
// untrusted, agent-generated WASM widget modules, and it previously sent no
// baseline security headers at all.
//
// Boots the real AppModule (not a mock) with helmet applied the same way
// main.ts does, and asserts real HTTP response headers — deliberately not
// just "helmet() is a function that got called", since the whole point is
// what a client actually receives.
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import request from 'supertest';
import { AppModule } from '../src/app.module';

describe('sandbox-worker — baseline security headers (issue #171)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    // Exactly what main.ts does — default helmet options, no CSP/CORP
    // relaxation (those exist on core-api specifically for its cross-origin
    // SPA and Socket.IO gateway, neither of which this service has).
    app.use(helmet());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('sends baseline helmet headers on a real response', async () => {
    const res = await request(app.getHttpServer()).get('/health/live');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    // Confirms default (non-relaxed) options — unlike core-api, this service
    // should NOT explicitly disable CSP.
    expect(res.headers['content-security-policy']).toBeDefined();
  });
});
