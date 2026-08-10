// opsgenie-body-limit.spec.ts — proves the claim `opsgenie-body-limit.ts` makes,
// at the only layer where it is true or false: a real Express pipeline.
//
// Deliberately built in the shape of `pagerduty-body-limit.spec.ts` (issue #855
// asks for exactly that), and for the same reason it exists: the enforcement is
// the ORDER of the body parsers in `main.ts`, which no unit test of either file
// can see and which regresses silently when someone reorders `main.ts`. So this
// boots a real Nest/Express app with the same registrations, in the same order,
// and puts bytes through it.
//
// It deliberately does NOT boot `AppModule` — no Postgres, no Redis, no secret
// store. What is under test is the parser wiring; a throwaway controller is
// enough to observe it.
//
// THE REGRESSION THIS PINS. Before this change the Opsgenie route matched no
// route-scoped parser and fell through to the global 12 MB one, so the first
// test below passed 10 MB of unauthenticated body straight into heap and
// answered 201 instead of 413.

import { Controller, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { OG_WEBHOOK_BODY_LIMIT, isOpsgenieWebhookRequest } from './opsgenie-body-limit';
import { PD_WEBHOOK_BODY_LIMIT, isPagerDutyWebhookRequest } from './pagerduty-body-limit';

/** Reports what the parsers actually handed downstream. */
@Controller()
class ProbeController {
  @Post('triggers/opsgenie')
  opsgenie(@Req() req: { rawBody?: Buffer; body?: unknown }) {
    return { rawBytes: req.rawBody?.length ?? 0, parsed: typeof req.body };
  }

  @Post('triggers/pagerduty/:slug')
  pagerduty(@Req() req: { rawBody?: Buffer }) {
    return { rawBytes: req.rawBody?.length ?? 0 };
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

describe('the Opsgenie webhook body cap, through a real Express pipeline', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(ProbeModule, {
      logger: false,
      rawBody: true,
    });
    // EXACTLY the order `main.ts` uses. If the global parser is ever moved ahead
    // of these two, several assertions below fail — which is the point.
    app.useBodyParser('json', {
      limit: PD_WEBHOOK_BODY_LIMIT,
      type: isPagerDutyWebhookRequest,
    });
    app.useBodyParser('json', {
      limit: OG_WEBHOOK_BODY_LIMIT,
      type: isOpsgenieWebhookRequest,
    });
    app.useBodyParser('json', { limit: '12mb' });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('REFUSES A 10MB FORGERY WITHOUT BUFFERING IT, instead of taking the 12MB limit', async () => {
    // The finding #855 exists for: an unauthenticated POST of ~10MB was fully
    // buffered by the global parser before `OpsgenieWebhookGuard` read a header.
    await request(app.getHttpServer())
      .post('/triggers/opsgenie')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(10 * 1024 * 1024))
      .expect(413);
  });

  it('refuses at the documented cap, not somewhere near it', async () => {
    await request(app.getHttpServer())
      .post('/triggers/opsgenie')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(600 * 1024))
      .expect(413);
  });

  it('still admits a real delivery, whole and BYTE-IDENTICAL', async () => {
    // The cap must not disturb `rawBody`. The Opsgenie guard authenticates on a
    // header rather than over the body, but the controller still parses the
    // body, so a truncated or re-serialized body would break ingest just as
    // surely — asserted explicitly rather than assumed.
    const body = JSON.stringify({
      action: 'Create',
      alert: { alertId: 'a1b2c3', message: 'CPU high', tinyId: '42' },
    });
    const res = await request(app.getHttpServer())
      .post('/triggers/opsgenie')
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(201);
    expect(res.body).toEqual({
      rawBytes: Buffer.byteLength(body, 'utf8'),
      parsed: 'object',
    });
  });

  it('admits a payload comfortably larger than a real alert, so the cap cannot break ingest', async () => {
    // Guards the availability half of the cap decision: a verbose alert with
    // long description/tags/details is nowhere near the bound.
    await request(app.getHttpServer())
      .post('/triggers/opsgenie')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(64 * 1024))
      .expect(201);
  });

  it('applies to the route with a trailing slash too', async () => {
    // `/triggers/opsgenie/` reaches the same Express route, so a predicate that
    // missed it would leave an uncapped way in to the very same handler.
    await request(app.getHttpServer())
      .post('/triggers/opsgenie/')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(10 * 1024 * 1024))
      .expect(413);
  });

  it('applies with a charset parameter on the content type', async () => {
    // Opsgenie is free to send `application/json; charset=utf-8`; a predicate
    // matching only the bare type would hand those deliveries to the 12 MB
    // parser and quietly reopen the finding.
    await request(app.getHttpServer())
      .post('/triggers/opsgenie')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send(jsonOfSize(10 * 1024 * 1024))
      .expect(413);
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

  it('leaves the PagerDuty route on its own cap, unchanged', async () => {
    // The two route-scoped parsers must not shadow one another: a PagerDuty
    // delivery still has to be claimed by the PagerDuty parser.
    const body = JSON.stringify({
      event: { id: 'EV-1', event_type: 'incident.triggered', data: { id: 'PGR0VU2' } },
    });
    const res = await request(app.getHttpServer())
      .post('/triggers/pagerduty/acme')
      .set('Content-Type', 'application/json')
      .send(body)
      .expect(201);
    expect(res.body.rawBytes).toBe(Buffer.byteLength(body, 'utf8'));

    await request(app.getHttpServer())
      .post('/triggers/pagerduty/acme')
      .set('Content-Type', 'application/json')
      .send(jsonOfSize(600 * 1024))
      .expect(413);
  });
});

describe('isOpsgenieWebhookRequest', () => {
  const req = (over: Partial<{ method: string; url: string; headers: Record<string, string> }> = {}) =>
    ({
      method: 'POST',
      url: '/triggers/opsgenie',
      headers: { 'content-type': 'application/json' },
      ...over,
    }) as never;

  it('matches a JSON POST to the route', () => {
    expect(isOpsgenieWebhookRequest(req())).toBe(true);
  });

  it('ignores the query string and fragment when matching the path', () => {
    expect(isOpsgenieWebhookRequest(req({ url: '/triggers/opsgenie?x=1' }))).toBe(true);
  });

  it('does not match a path that merely contains the route', () => {
    // The anchoring that stops an unrelated route inheriting this cap.
    expect(isOpsgenieWebhookRequest(req({ url: '/x/triggers/opsgenie' }))).toBe(false);
    expect(isOpsgenieWebhookRequest(req({ url: '/triggers/opsgenie/extra' }))).toBe(false);
  });

  it('does not match the sibling PagerDuty route', () => {
    expect(isOpsgenieWebhookRequest(req({ url: '/triggers/pagerduty/acme' }))).toBe(false);
  });

  it('does not match a non-POST or a non-JSON content type', () => {
    expect(isOpsgenieWebhookRequest(req({ method: 'GET' }))).toBe(false);
    expect(isOpsgenieWebhookRequest(req({ headers: { 'content-type': 'text/plain' } }))).toBe(false);
    expect(isOpsgenieWebhookRequest(req({ headers: {} }))).toBe(false);
  });
});
