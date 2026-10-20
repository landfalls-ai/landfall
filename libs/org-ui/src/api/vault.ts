// vault.ts: incident memory as a vault (feature 20261002-second-brain-vault,
// contracts/vault.md section 3). One rendering of incident memory as interlinked
// Markdown pages, read three ways: the Wiki view reads the tree and one page at
// a time, and "Download for Obsidian" saves the whole thing as an archive.
//
// A browser-side mirror of the contract, like `learning.ts`: this lib cannot
// import `@landfall/contracts`. The shapes follow contracts/vault.md field for
// field; when the two disagree, that file wins.
//
// Read-only. Nothing here writes to incident memory.
import { apiBase, fetchJson, fetchResponse, orgPath, parseError } from '@landfall/warroom-ui';

/** What a file of the vault is (contracts/vault.md section 2, `PageKind`). */
export type VaultPageKind =
  | 'start'
  | 'schema'
  | 'index'
  | 'log'
  | 'health'
  | 'lesson'
  | 'resource'
  | 'incident'
  | 'improvement'
  | 'note'
  | 'skill'
  | 'view'
  | 'canvas'
  | 'config';

/**
 * One file of the vault as the tree lists it. Every file is listed, Markdown
 * or not, except the one-line redirect pages a renamed lesson leaves in the
 * download: their addresses answer with the lesson itself.
 */
export interface VaultTreePage {
  /** The file's path in the vault, with `/` and its extension: `lessons/A title.md`. */
  path: string;
  title: string;
  kind: VaultPageKind;
  folder: string;
  summary: string;
  maturity?: string;
  lens?: string;
  status?: string;
  /** Lesson rows: the memory entry the page renders. Two lessons can share a title; never an id. */
  entryId?: string;
  /** Incident rows: the incident the page renders. */
  incidentId?: string;
}

/** A resolved wiki link between two Markdown pages, by path. */
export interface VaultLink {
  from: string;
  to: string;
}

export interface VaultTree {
  generatedAt: string;
  org: { slug: string; name: string };
  pages: VaultTreePage[];
  links: VaultLink[];
}

export type VaultPropertyValue = string | number | boolean | string[];

export interface VaultPageRef {
  path: string;
  title: string;
}

export interface VaultBacklink extends VaultPageRef {
  /** The line of the linking page that carries the link. */
  context: string;
}

export interface VaultPage {
  path: string;
  title: string;
  kind: VaultPageKind;
  properties: Record<string, VaultPropertyValue>;
  /** The body, without the frontmatter block. Empty for a file that is not Markdown. */
  markdown: string;
  /** The whole file as it is in the archive. */
  raw: string;
  /** Lesson pages: the memory entry, to open its why panel. */
  entryId?: string;
  /** Incident pages. */
  incidentId?: string;
  outgoing: VaultPageRef[];
  backlinks: VaultBacklink[];
  /** Set when the asked path was an earlier title of this page, or the redirect page left at its earlier name. */
  redirectedFrom?: string;
}

/** A page read that found nothing: the server's nearest matches come with it. */
export class VaultPageNotFoundError extends Error {
  readonly nearest: VaultPageRef[];
  constructor(message: string, nearest: VaultPageRef[]) {
    super(message);
    this.name = 'VaultPageNotFoundError';
    this.nearest = nearest;
  }
}

/**
 * The archive could not be handed over in this app. The desktop app refuses a
 * file over its transfer limit; the web app downloads it in the browser.
 */
export class VaultArchiveTooLargeError extends Error {
  constructor() {
    super('The archive is too large to save from the desktop app.');
    this.name = 'VaultArchiveTooLargeError';
  }
}

const vaultPath = (slug: string): string => `${orgPath(slug)}/memory/vault`;

/** Every file of the vault and every link between its Markdown pages. */
export async function getVaultTree(slug: string): Promise<VaultTree> {
  return fetchJson<VaultTree>(`${vaultPath(slug)}/tree`);
}

/**
 * A page path as a query value. Two dots in a row are written as `%2E%2E`: a
 * title may hold them ("Retries... then nothing"), and the desktop app's proxy
 * refuses any request whose text holds `..`, whatever part of it they are in.
 * The server reads the same path either way.
 */
export function encodePagePath(path: string): string {
  return encodeURIComponent(path).replace(/\.\./g, '%2E%2E');
}

/**
 * One page. The path travels as a query parameter because it holds slashes and
 * spaces. A 404 carries the nearest matches and is thrown as
 * {@link VaultPageNotFoundError}, so the view can offer them.
 */
export async function getVaultPage(slug: string, path: string): Promise<VaultPage> {
  const res = await fetchResponse(`${vaultPath(slug)}/page?path=${encodePagePath(path)}`);
  if (res.status === 404) {
    let body: { message?: unknown; nearest?: unknown } = {};
    try {
      body = (await res.json()) as typeof body;
    } catch {
      /* a 404 with no readable body is still "no such page" */
    }
    const nearest = Array.isArray(body.nearest)
      ? body.nearest.filter((n): n is VaultPageRef => !!n && typeof (n as VaultPageRef).path === 'string' && typeof (n as VaultPageRef).title === 'string')
      : [];
    throw new VaultPageNotFoundError(typeof body.message === 'string' && body.message ? body.message : 'No such page', nearest);
  }
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as VaultPage;
}

/** `acme-incident-memory-2026-10-02.zip`: the name the server gives, for when its header cannot be read. */
export function vaultArchiveName(slug: string, now: Date = new Date()): string {
  return `${slug}-incident-memory-${now.toISOString().slice(0, 10)}.zip`;
}

/**
 * The whole vault as one archive, the same shape as `exportAudit`: the blob
 * and the file name from `Content-Disposition`. Through the shared client's
 * `fetchResponse`, so the bearer and the host transport apply.
 */
export async function downloadVaultArchive(slug: string): Promise<{ blob: Blob; filename: string }> {
  const res = await fetchResponse(`${vaultPath(slug)}/archive`);
  if (res.status === 413) throw new VaultArchiveTooLargeError();
  // Worded so the page can show it as is (a message holding "load failed" reads as a network failure there).
  if (!res.ok) throw new Error(`The server did not send the archive (${res.status}).`);
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  return { blob: await res.blob(), filename: match?.[1] ?? vaultArchiveName(slug) };
}

/** Whether the hosted connector answers on this deployment. */
export type ConnectorStatus = 'on' | 'off' | 'unknown';

/**
 * Asks the route that lists a person's connected assistants. The connector is
 * mounted as a whole or not at all, so when it is switched off for a
 * deployment that route does not exist and answers 404. No route was added to
 * learn this; any other failure reads as unknown and the dialog says nothing.
 */
export async function getConnectorStatus(): Promise<ConnectorStatus> {
  try {
    const res = await fetchResponse(`${apiBase()}/me/assistants`);
    if (res.status === 404) return 'off';
    return res.ok ? 'on' : 'unknown';
  } catch {
    return 'unknown';
  }
}
