// templates.ts — the message text Landfall posts into a Buzz channel (feature
// 20260905-104436-buzz-acp-integration, contracts/buzz-relay-events.md
// "Templates").
//
// ⚠️ TEMPLATED SYSTEM FACTS ONLY. These render lifecycle events and claims a
// human already admitted through the gate; no agent-drafted prose ever passes
// through here. The standing approval an admin records is bound to
// TEMPLATE_VERSION: change the wording, bump the version, and posting pauses
// until an admin re-approves (research D10).
export const TEMPLATE_VERSION = 'v1';

export type BuzzTemplateKind = 'root' | 'status' | 'severity' | 'ack' | 'claim' | 'retraction';

export interface RootInput {
  title: string;
  severity: string;
  openedAt: Date;
  warRoomUrl: string;
}
export interface StatusInput {
  status: string;
  at: Date;
  /** Present for resolved/closed statuses when the incident carries one. */
  summary?: string | null;
  warRoomUrl: string;
}
export interface SeverityInput {
  from: string;
  to: string;
  warRoomUrl: string;
}
export interface AckInput {
  responder: string;
  warRoomUrl: string;
}
export interface ClaimInput {
  claimClass: string;
  statement: string;
  confidence?: number | string | null;
  provenance?: string | null;
  warRoomUrl: string;
}
export interface RetractionInput {
  statement: string;
  warRoomUrl: string;
}

const RESOLVED_STATUSES = new Set(['resolved', 'closed']);

export function renderRoot(i: RootInput): string {
  return `🚨 **${esc(i.title)}** · ${sev(i.severity)} · opened ${when(i.openedAt)}\n${link(i.warRoomUrl)}`;
}

export function renderStatus(i: StatusInput): string {
  if (RESOLVED_STATUSES.has(i.status.toLowerCase())) {
    const summary = i.summary ? `: ${esc(firstLine(i.summary))}` : '';
    return `Resolved ${when(i.at)}${summary}\n${link(i.warRoomUrl)}`;
  }
  return `Status: ${esc(i.status)}\n${link(i.warRoomUrl)}`;
}

export function renderSeverity(i: SeverityInput): string {
  return `Severity ${sev(i.from)} → ${sev(i.to)}\n${link(i.warRoomUrl)}`;
}

export function renderAck(i: AckInput): string {
  return `Acknowledged by ${esc(i.responder)}\n${link(i.warRoomUrl)}`;
}

export function renderClaim(i: ClaimInput): string {
  const parts = [`Admitted (${esc(i.claimClass)}): ${esc(i.statement)}`];
  const tail: string[] = [];
  if (i.confidence !== undefined && i.confidence !== null && i.confidence !== '') {
    tail.push(`confidence ${esc(String(i.confidence))}`);
  }
  if (i.provenance) tail.push(esc(firstLine(i.provenance)));
  if (tail.length) parts.push(` — ${tail.join(' · ')}`);
  return `${parts.join('')}\n${link(i.warRoomUrl)}`;
}

export function renderRetraction(i: RetractionInput): string {
  return `Retracted: ${esc(i.statement)}\n${link(i.warRoomUrl)}`;
}

function link(url: string): string {
  return `[Open the war room](${url})`;
}

function sev(s: string): string {
  return esc(s.toUpperCase());
}

function when(d: Date): string {
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function firstLine(s: string): string {
  return s.split(/\r?\n/, 1)[0].trim();
}

/**
 * Neutralise markdown that could reshape the post; content is data, not markup.
 * The backslash is escaped FIRST: without it, `\[x\](url)` in a claim became
 * `\\[x\\](url)`, which CommonMark reads as a literal backslash followed by a
 * live link (PR #2185 review). Newlines collapse to one space so free text can
 * never fabricate extra system-looking lines in a templated post.
 */
function esc(s: string): string {
  return s.replace(/[\\*_`[\]<>]/g, (c) => `\\${c}`).replace(/\r?\n/g, ' ');
}
