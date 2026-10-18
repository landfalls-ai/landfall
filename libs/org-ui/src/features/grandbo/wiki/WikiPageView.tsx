// WikiPageView: one page of the vault in the centre of the Wiki view (feature
// 20261002-second-brain-vault, User Story 3). A title, the page's properties,
// then its body. A file that is not Markdown says what it is for in Obsidian
// and shows its text. A page that does not exist offers the nearest matches.
//
// Pure: everything is a function of its props, so the string-rendered tests
// cover every state. The body is drawn by `renderWikiMarkdown`, which never
// produces an HTML string (see that file for the safety rules).
import React from 'react';
import { Button, isSafeHref } from '@landfall/warroom-ui';
import { VaultPageNotFoundError, type VaultPage, type VaultPageRef, type VaultPropertyValue } from '../../../api';
import { handleLinkClick, href } from '../../../host';
import { ApiErrorNotice, SkeletonLines } from '../../org/apiErrors';
import { fragmentAnchorId, kindLabel } from './vaultModel';
import { renderWikiMarkdown, renderWikiText, type WikiLinkContext } from './wikiMarkdown';

/** Properties that are not shown: the title is the heading, and an internal id is never shown to a person. */
const HIDDEN_PROPERTIES = new Set(['title', 'landfall_id']);

/** `last_confirmed` reads "Last confirmed"; `landfall_url` reads "Landfall URL". */
export function propertyLabel(name: string): string {
  const words = name
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b(url|id)\b/g, (w) => w.toUpperCase());
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A date property as a person reads it. A date with no time is a calendar day, so no time zone moves it. */
export function readableDate(value: string, locale?: string): string | null {
  if (DATE_ONLY.test(value)) {
    const d = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(locale ?? [], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  if (DATE_TIME.test(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(locale ?? [], { year: 'numeric', month: 'short', day: 'numeric' });
  }
  return null;
}

function scalar(name: string, value: string | number | boolean, ctx: WikiLinkContext): React.ReactNode {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  const date = readableDate(value);
  if (date) return <time dateTime={value}>{date}</time>;
  if (isSafeHref(value)) {
    return (
      <a className="sb-link" href={value.trim()} target="_blank" rel="noopener noreferrer">
        {name === 'landfall_url' ? 'Open in Landfall' : value.trim()}
      </a>
    );
  }
  return renderWikiText(value, ctx);
}

/** One property's value: a link for a wiki link, chips for a list, yes or no for a checkbox, a readable date. */
export function PropertyValue({ name, value, ctx }: { name: string; value: VaultPropertyValue; ctx: WikiLinkContext }): React.ReactElement {
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="wk-prop-none">None</span>;
    return (
      <ul className="wk-chips">
        {value.map((item, i) => (
          <li key={i} className="wk-chip">
            {scalar(name, item, ctx)}
          </li>
        ))}
      </ul>
    );
  }
  return <>{scalar(name, value, ctx)}</>;
}

export function PropertiesTable({ properties, ctx }: { properties: VaultPage['properties']; ctx: WikiLinkContext }): React.ReactElement | null {
  const rows = Object.entries(properties ?? {}).filter(([name, value]) => !HIDDEN_PROPERTIES.has(name) && value !== null && value !== undefined && value !== '');
  if (rows.length === 0) return null;
  return (
    <table className="wk-props" data-testid="wiki-properties">
      <caption className="wk-props-caption">Properties</caption>
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <th scope="row" title={name}>
              {propertyLabel(name)}
            </th>
            <td>
              <PropertyValue name={name} value={value} ctx={ctx} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What a file that is not Markdown is for, by its extension. */
export function fileNote(path: string): { name: string; note: string; architecture?: boolean } {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'base') {
    return { name: 'Table view', note: 'This file is a table view for Obsidian. Opened there, it lists pages by their properties, for example lessons by maturity. Here you see its text.' };
  }
  if (ext === 'canvas') {
    return {
      name: 'Canvas',
      note: 'This file is a canvas for Obsidian: the architecture drawn as cards and arrows. Here you see its text. The Architecture page shows the same picture.',
      architecture: true,
    };
  }
  if (ext === 'json') {
    return { name: 'Settings file', note: 'This file tells Obsidian the type of each property, so dates and checkboxes show correctly there. Here you see its text.' };
  }
  return { name: 'File', note: 'This file is part of the download and is not a page. Here you see its text.' };
}

export const isMarkdownPath = (path: string): boolean => /\.md$/i.test(path);

export interface WikiPageViewProps {
  slug: string;
  /** The path the address asks for. */
  path: string;
  /** The heading or block the address points at. */
  fragment?: string;
  page?: VaultPage;
  isLoading?: boolean;
  error?: unknown;
  /** Another view asked for a lesson (`entry`) or an incident by id, and the wiki has no page for it. */
  missing?: 'entry' | 'incident';
  ctx: Omit<WikiLinkContext, 'currentPath'>;
  /** Opens the why panel of a lesson's thought. */
  onOpenWhy?: (entryId: string) => void;
  /** Goes to the Architecture page (offered on the canvas file). */
  onOpenArchitecture?: () => void;
}

function NearestList({ nearest, ctx }: { nearest: readonly VaultPageRef[]; ctx: WikiPageViewProps['ctx'] }): React.ReactElement | null {
  if (nearest.length === 0) return null;
  return (
    <>
      <p className="sb-note">The nearest pages:</p>
      <ul className="wk-rail-list">
        {nearest.map((n) => (
          <li key={n.path}>
            <a className="sb-link" href={ctx.hrefFor(n.path)} data-wiki-path={n.path} onClick={(e) => ctx.onOpen(n.path, undefined, e)}>
              {n.title || n.path}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What the page says when the thing asked for by id has no page. */
const MISSING: Record<'entry' | 'incident', { title: string; note: string }> = {
  incident: {
    title: 'This incident is not in the wiki',
    note: 'An incident gets a page once its learning review is complete. The wiki is refreshed within a minute of that, so a review that has only just finished may not be here yet.',
  },
  entry: {
    title: 'This lesson is not in the wiki',
    note: 'The wiki has no page for this lesson. It may have been deleted, or it was learned in the last minute and the wiki has not been refreshed yet.',
  },
};

export function WikiPageView({ slug, path, fragment, page, isLoading = false, error, missing, ctx, onOpenWhy, onOpenArchitecture }: WikiPageViewProps): React.ReactElement {
  if (isLoading && !page) {
    return (
      <article className="wk-page" aria-busy="true" data-testid="wiki-page">
        <SkeletonLines count={6} />
      </article>
    );
  }
  if (error && !page) {
    if (error instanceof VaultPageNotFoundError) {
      return (
        <article className="wk-page" data-testid="wiki-page" data-state="missing">
          <h2 className="wk-title" tabIndex={-1}>
            No such page
          </h2>
          {path && <span className="wk-page-path">{path}</span>}
          <p className="sb-note">The wiki has no page at this address. It may have been renamed since the link was made.</p>
          <NearestList nearest={error.nearest} ctx={ctx} />
        </article>
      );
    }
    return (
      <article className="wk-page" data-testid="wiki-page" data-state="failed">
        <ApiErrorNotice error={error} fallback="Could not load this page." what="the wiki" />
      </article>
    );
  }
  if (missing && !page) {
    return (
      <article className="wk-page" data-testid="wiki-page" data-state="missing" data-missing={missing}>
        <h2 className="wk-title" tabIndex={-1}>
          {MISSING[missing].title}
        </h2>
        <p className="sb-note">{MISSING[missing].note}</p>
        <p className="sb-note">Choose a page from the list, or find one by name.</p>
      </article>
    );
  }
  if (!page) {
    return (
      <article className="wk-page" data-testid="wiki-page" data-state="empty">
        <p className="sb-note">Choose a page from the list.</p>
      </article>
    );
  }

  const linkCtx: WikiLinkContext = { ...ctx, currentPath: page.path };
  const markdown = isMarkdownPath(page.path);
  const file = markdown ? null : fileNote(page.path);
  const room = page.incidentId ? href.warroom(slug, page.incidentId) : undefined;
  // specs/20261018-ui-overhaul: the picture lives on the Architecture page now.
  const architecture = href.architecture(slug);

  return (
    <article className="wk-page" data-testid="wiki-page" data-path={page.path}>
      <header className="wk-page-head">
        <span className="ds-label wk-page-kind">{file ? file.name : kindLabel(page.kind)}</span>
        <h2 className="wk-title" tabIndex={-1}>
          {page.title}
        </h2>
        <span className="wk-page-path">{page.path}</span>
        {page.redirectedFrom && (
          <p className="wk-redirect" data-testid="wiki-redirect">
            Opened from an earlier title: {page.redirectedFrom}
          </p>
        )}
        {(page.entryId || room) && (
          <div className="sb-actions">
            {page.entryId && onOpenWhy && (
              <Button small onClick={() => onOpenWhy(page.entryId as string)} title="Open this lesson's why panel: its evidence, history and where it was used">
                Why panel
              </Button>
            )}
            {room && (
              <a className="sb-link" href={room} onClick={(e) => handleLinkClick(e, room)}>
                Open the incident
              </a>
            )}
          </div>
        )}
      </header>

      {markdown ? (
        <>
          <PropertiesTable properties={page.properties} ctx={linkCtx} />
          <div className="wk-body" data-testid="wiki-body" data-content="user">
            {renderWikiMarkdown(page.markdown, { ...linkCtx, title: page.title, targetId: fragmentAnchorId(fragment) }) ?? <p className="sb-note">This page has no text yet.</p>}
          </div>
        </>
      ) : (
        <div className="wk-body" data-testid="wiki-body" data-content="user">
          <p className="wk-file-note">{file?.note}</p>
          {file?.architecture && onOpenArchitecture && (
            <p className="sb-note">
              <a
                className="sb-link"
                href={architecture}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onOpenArchitecture();
                }}
              >
                Open the Architecture page
              </a>
            </p>
          )}
          <pre className="wk-raw">
            <code>{page.raw}</code>
          </pre>
        </div>
      )}
    </article>
  );
}
