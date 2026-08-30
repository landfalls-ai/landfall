// edge-shortlink.controller.ts — the short join link's public surface.
//
// Deliberately UNGUARDED, same reasoning as EdgeJoinController: the caller is
// a local edge bridge with no session yet. The code alone resolves nothing —
// EdgeShareService.redeemShortLink looks it up and then runs the exact same
// ticket verification (signature, expiry, binding, single-use) the long link
// already goes through.
//
// GET /j/:code exists to fix a real gap: before this, following the (long)
// share link in a browser fell through the SPA's router to onboarding, since
// nothing recognized the path. This is a minimal, content-negotiated
// response — not a full SPA route — so a human who clicks it gets something
// useful, and an agent that fetches it as plain text gets the one-time MCP
// bootstrap instead of a link with no way to know what to do with it.
import { Controller, Get, HttpCode, Param, Post, Body, Req, Res } from '@nestjs/common';
import { EdgeShareService } from './edge-share.service';

interface RedeemBody { guestDisplayName?: string }

/** The minimal HTTP req/res surface this open endpoint needs, typed locally so
 * the controller carries no direct `express` type dependency (matches
 * ArtifactsController's own HttpResponse). */
interface HttpRequest {
  headers: Record<string, string | string[] | undefined>;
}
interface HttpResponse {
  status(code: number): HttpResponse;
  type(contentType: string): HttpResponse;
  send(body: string): void;
}

@Controller('j')
export class EdgeShortLinkController {
  constructor(private readonly share: EdgeShareService) {}

  @Post(':code/redeem')
  @HttpCode(201)
  redeem(@Param('code') code: string, @Body() body: RedeemBody) {
    return this.share.redeemShortLink(code, body?.guestDisplayName);
  }

  /**
   * Content-negotiated: a non-browser fetch (curl, a CLI's own preflight, or
   * an explicit `Accept: text/plain`) gets plain-text setup instructions — the
   * "abstracted into the background" half of the design, resolved from the
   * code rather than carried in the URL. A browser gets a minimal landing
   * page instead of falling through to onboarding.
   */
  @Get(':code')
  async landing(@Param('code') code: string, @Req() req: HttpRequest, @Res() res: HttpResponse): Promise<void> {
    const acceptHeader = req.headers['accept'];
    const accept = Array.isArray(acceptHeader) ? acceptHeader.join(',') : (acceptHeader ?? '');
    const wantsPlainText = accept.includes('text/plain') && !accept.includes('text/html');

    const text = await this.share.bootstrapText(code);
    if (!text) {
      res.status(410).type('text/plain').send('This Landfall join link is invalid, expired, or already used.');
      return;
    }
    if (wantsPlainText) {
      res.status(200).type('text/plain').send(text);
      return;
    }
    res.status(200).type('text/html').send(landingPage(text));
  }
}

/** Minimal, dependency-free HTML — no SPA build involved. Fixed template, no user input rendered. */
function landingPage(bootstrapText: string): string {
  const escaped = bootstrapText.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Join Landfall war room</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { font: 15px/1.5 -apple-system, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 1.5rem; color: #1a1a1a; }
  pre { background: #f4f4f5; border-radius: 8px; padding: 1rem; white-space: pre-wrap; word-break: break-word; }
</style></head>
<body>
  <h1>You're invited to a Landfall war room</h1>
  <p>This link is for a coding agent, not a browser. Paste the block below into an MCP-capable agent (Claude Code, etc.):</p>
  <pre>${escaped}</pre>
</body></html>`;
}
