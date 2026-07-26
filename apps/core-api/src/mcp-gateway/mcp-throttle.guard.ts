// mcp-throttle.guard.ts — a per-IDENTITY rate limiter for the remote MCP gateway
// (feature 030, FR-011/SC-007). Reuses @nestjs/throttler (Principle I) but keys
// the bucket on the authenticated subject (the token `sub`) rather than the
// client IP, so a single caller cannot exhaust capacity or probe the system —
// and one caller's burst never starves another tenant. The `sub` here is only a
// bucket key (decoded, NOT trusted for authorization — the service still fully
// verifies the token before returning any data), so an unverifiable token falls
// back to an IP bucket.
import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { decodeJwt } from 'jose';

/** Per-identity request cap per minute; the MCP_GATEWAY_RATE_LIMIT default. */
export const MCP_RATE_LIMIT = Number(process.env.MCP_GATEWAY_RATE_LIMIT ?? 60);
export const MCP_RATE_TTL_MS = 60_000;

@Injectable()
export class McpThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const headers = (req['headers'] ?? {}) as Record<string, unknown>;
    const auth = headers['authorization'];
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      const token = auth.slice(7).trim();
      try {
        const sub = decodeJwt(token).sub;
        if (sub) return `mcp:${sub}`;
      } catch {
        /* not decodable — fall through to IP bucket */
      }
    }
    const ip = (req['ip'] as string | undefined) ?? 'unknown';
    return `mcp-ip:${ip}`;
  }
}
