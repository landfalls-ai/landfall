// runbook-reader.service.ts — specs/20260921-101054-war-room-chat-context
// (FR-026, research.md R10, T047): at investigation start, read the runbook(s)
// the triggering alert linked and hand their text to the run as fenced DATA.
//
// Every URL here is attacker-shaped: an alert annotation is free text set by
// whoever holds the organization's webhook secret. So a read goes through the
// SAME tenant-supplied-URL boundary every integration fetch uses
// (`@landfall/net-policy`: `resolveAndValidate` then `safeFetch` — https only
// outside local dev, public addresses only, DNS pinned, redirects re-validated,
// 256 KiB / 5 s caps), and the dev-only loopback exemption is composed in
// exactly the way `integrations.service.ts` composes it (`allowInsecureUrls`
// → `devExemptAddressPolicy`), never a policy of this file's own.
//
// The service NEVER throws: a runbook that cannot be read is narrated to the
// room as a step ("could not read …") and skipped, because the investigation
// must start regardless of what the alert linked. The page's text is UNTRUSTED
// — the runner fences it as DATA (system-prompt.mjs `renderRunbooks`), and a
// finding drawing on it cites `runbook:<url>`.
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import type { IncidentLink } from '@landfall/contracts';
import {
  classifyAddress,
  classifyHostname,
  devExemptAddressPolicy,
  devExemptHostnamePolicy,
  resolveAndValidate,
  safeFetch,
  SafeFetchError,
  type SafeFetchOptions,
} from '@landfall/net-policy';

/** The most characters of one runbook the run receives (research.md R10). */
export const RUNBOOK_TEXT_MAX = 20_000;

/** The response-body cap handed to `safeFetch` (its own default, stated). */
export const RUNBOOK_FETCH_MAX_BYTES = 256 * 1024;

/** The per-request budget handed to `safeFetch` (its own default, stated). */
export const RUNBOOK_FETCH_TIMEOUT_MS = 5_000;

/** One runbook the run receives: the URL it cites and the (capped) text. */
export interface RunbookText {
  url: string;
  text: string;
}

/** The `{ kind: 'step', text }` narration the run's `agent.step` port accepts. */
export type StepNarrator = (event: { kind: 'step'; text: string }) => void;

/**
 * `host/path` of a URL for the step row — never the query string (a runbook
 * URL's query can carry a token) and never a malformed string echoed back.
 */
export function describeRunbookUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const path = u.pathname === '/' ? '' : u.pathname;
    return `${u.host}${path}`;
  } catch {
    return 'the linked URL';
  }
}

/**
 * HTML → readable text: scripts, styles and tags out, entities decoded for the
 * handful that matter, whitespace collapsed (block-ish tags become newlines so
 * headings and list items keep their line breaks). Pure; exported for its spec.
 */
export function htmlToText(html: string): string {
  const withoutBlocks = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  // An OPENING block tag (and br/hr) starts a new line; the closing tag adds
  // nothing, so `</li><li>` yields one line break rather than a blank line.
  const withBreaks = withoutBlocks
    .replace(/<(p|div|br|li|ul|ol|h[1-6]|tr|table|section|article|header|footer|pre|blockquote|dt|dd|hr)\b[^>]*>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' ');
  const stripped = withBreaks.replace(/<[^>]+>/g, ' ');
  const decoded = stripped
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
  return collapseWhitespace(decoded);
}

/** Spaces/tabs collapsed within a line, blank runs collapsed to one blank line, trimmed. */
export function collapseWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The text the run receives for one fetched body: HTML is stripped, markdown
 * and plain text pass through (whitespace-collapsed), and everything is capped
 * at {@link RUNBOOK_TEXT_MAX}. A body that does not declare a text type is
 * sniffed for an HTML root so a misconfigured server still reads. Pure.
 */
export function runbookText(body: string, contentType: string | undefined): string {
  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  const looksHtml = type === 'text/html' || type === 'application/xhtml+xml' || (!type.startsWith('text/') && /^\s*<(!doctype|html)\b/i.test(body));
  const text = looksHtml ? htmlToText(body) : collapseWhitespace(body);
  return text.length > RUNBOOK_TEXT_MAX ? text.slice(0, RUNBOOK_TEXT_MAX) : text;
}

/** A short, audit-safe reason for the "could not read" step row. */
export function describeReadFailure(e: unknown): string {
  if (e instanceof SafeFetchError) return e.reason.replace(/_/g, ' ');
  if (e instanceof Error && e.message) return e.message.slice(0, 120);
  return 'unknown error';
}

@Injectable()
export class RunbookReaderService {
  private readonly logger = new Logger(RunbookReaderService.name);

  constructor(private readonly config: AppConfigService) {}

  /**
   * Read every `kind: 'runbook'` link, in order, narrating one step per link
   * (read, or could not read and why) through `narrate` when given. Resolves
   * to the runbooks that were read; never rejects.
   */
  async read(links: readonly IncidentLink[] | undefined, narrate?: StepNarrator): Promise<RunbookText[]> {
    const out: RunbookText[] = [];
    for (const link of links ?? []) {
      if (!link || link.kind !== 'runbook' || typeof link.url !== 'string') continue;
      const where = describeRunbookUrl(link.url);
      try {
        const text = await this.fetchText(link.url);
        if (!text) {
          narrate?.({ kind: 'step', text: `Could not read the runbook linked in the alert (empty page): ${where}` });
          continue;
        }
        out.push({ url: link.url, text });
        narrate?.({ kind: 'step', text: `Read the runbook linked in the alert: ${where}` });
      } catch (e) {
        const reason = describeReadFailure(e);
        this.logger.warn(`runbook read refused or failed for ${where}: ${reason}`);
        narrate?.({ kind: 'step', text: `Could not read the runbook linked in the alert (${reason}): ${where}` });
      }
    }
    return out;
  }

  /** One guarded fetch → capped text. Throws `SafeFetchError` (or an `Error` for a non-2xx). */
  private async fetchText(url: string): Promise<string> {
    // Optional chaining: unit specs elsewhere construct services with a bare
    // `{}` for AppConfigService; fail CLOSED to "no insecure http" rather than throw.
    const allowInsecureHttp = this.config.integrations?.allowInsecureUrls ?? false;
    const policy: SafeFetchOptions = {
      allowInsecureHttp,
      // The local-dev/CI escape hatch, composed exactly as integrations.service.ts
      // composes it: loopback/private become reachable ONLY when the operator
      // set INTEGRATIONS_ALLOW_INSECURE_URL, and cloud metadata stays refused regardless.
      classifyAddressOverride: allowInsecureHttp ? devExemptAddressPolicy(classifyAddress) : undefined,
      classifyHostnameOverride: allowInsecureHttp ? devExemptHostnamePolicy(classifyHostname) : undefined,
    };
    // Validate first (scheme, hostname, every resolved address) so a refused
    // URL is narrated by its policy reason and never connects; safeFetch then
    // re-validates every hop itself, which is the control on redirects.
    await resolveAndValidate(url, policy);
    const res = await safeFetch(url, {
      ...policy,
      maxBytes: RUNBOOK_FETCH_MAX_BYTES,
      timeoutMs: RUNBOOK_FETCH_TIMEOUT_MS,
      headers: { accept: 'text/markdown, text/plain, text/html;q=0.9, */*;q=0.5' },
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
    return runbookText(res.body, res.headers['content-type']);
  }
}
