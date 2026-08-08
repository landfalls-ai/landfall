// pagerduty-body-limit.spec.ts — proves the claim `pagerduty-body-limit.ts`
// makes, at the only layer where it is true or false: a real Express pipeline.
//
// `PagerDutySignatureGuard` documents a 512 KB pre-authentication bound, but a
// guard runs after Express has already parsed the request, so the guard's own
// check can never be the thing that enforces it. The enforcement is the ORDER of
// two body parsers in `main.ts` — which no unit test of either file can see, and
// which is exactly the kind of wiring that regresses silently when someone
// reorders `main.ts`. So this spec boots a real Nest/Express app with the same
// two registrations, in the same order, and puts bytes through it.
//
// It deliberately does NOT boot `AppModule` — no Postgres, no Redis, no secret
// store. What is under test is the parser wiring, and a throwaway controller is
// enough to observe it.

import { Controller, Post, Req } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { PD_WEBHOOK_BODY_LIMIT, isPagerDutyWebhookRequest } from './pagerduty-body-limit';

/** Reports what the parsers actually handed downstream. */
@Controller()
class ProbeController {
  @Post('triggers/pagerduty/:slug')
  pagerduty(@Req() req: { rawBody?: Buffer; body?: unknown }) {
    return { rawBytes: req.rawBody?.length ?? 0, parsed: typeof req.body };
  }

  /** Stands in for feature 025's artifact upload — must keep the 12 MB limit. */
  @Post('artifacts')
  artifacts(@Req() req: { rawBody?: Buffer }) {
    return { rawBytes: req.rawBody?.length ?? 0 };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

/** A syntactically valid JSON body of approximately `bytes` bytes. */
function jsonOfSize(bytes: number): string {
  const filler = 'x'.repeat(Math.max(0, bytes - 20));
  return JSON.stringify({ pad: filler });
}

describe('the PagerDuty webhook body cap, through a real Express pipeline', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(ProbeModule, {
      logger: false,
      rawBody: true,
    });
    // EXACTLY the order `main.ts` uses. If these two lines are ever swapped,
    // several assertions below fail — which is the point of the file.
    app.useBodyParser('json', {
      limit: PD_WEBHOOK_BODY_LIMIT,
      type: isPagerDutyWebhookRequest,
    });
    app.useBodyParser('json', { limit: '12mb' });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('REFUSES A 10MB FORGERY WITHOUT BUFFERING IT, instead of taking the 12MB limit', async () => {
    // The finding this file exists for: before the route-scoped parser, an
    // unauthenticated POST of ~10MB was fully buffered by the global parser
    // before any guard could object.
    await request(app.getHttpServer())
      .post('/triggers/pagerduty/acme')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(10 * 1024 * 1024))
      .expect(413);
  });

  it('refuses at the documented cap, not somewhere near it', async () => {
    await request(app.getHttpServer())
      .post('/triggers/pagerduty/acme')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(600 * 1024))
      .expect(413);
  });

  it('still admits a real delivery, whole and BYTE-IDENTICAL', async () => {
    // The cap must not disturb `rawBody`. If the exact signed bytes stop
    // reaching the guard, every signature fails and the endpoint is dead — a
    // worse outcome than the bug being fixed, so it is asserted explicitly.
    const body = JSON.stringify({
      event: { id: 'EV-1', event_type: 'incident.triggered', data: { id: 'PGR0VU2' } },
    });
    const res = await request(app.getHttpServer())
      .post('/triggers/pagerduty/acme')
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(201);
    expect(res.body).toEqual({
      rawBytes: Buffer.byteLength(body, 'utf8'),
      parsed: 'object',
    });
  });

  it('LEAVES EVERY OTHER ROUTE ON THE 12MB LIMIT', async () => {
    // Feature 025 posts a near-5MiB artifact as base64 (~1.37× overhead). A cap
    // that leaked onto other routes would start 413-ing valid uploads.
    const res = await request(app.getHttpServer())
      .post('/artifacts')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(7 * 1024 * 1024))
      .expect(201);
    expect(res.body.rawBytes).toBeGreaterThan(6 * 1024 * 1024);
  });
});
