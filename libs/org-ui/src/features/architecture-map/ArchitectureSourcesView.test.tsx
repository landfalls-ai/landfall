// ArchitectureSourcesView.test.tsx — the Sources view of the one Architecture page (specs/20261018-ui-overhaul,
// T075). The helpers are pure; the table is string-rendered (the row menu and the delete confirmation are
// opened by a click, which the Playwright spec drives).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArchitectureSourcesView, DeleteSourceDialog, makeSourceTitleLookup, sourceTitle, uploadedText } from './ArchitectureSourcesView';
import { SOURCES } from './architecture.fixtures';

jest.mock('../../api', () => ({
  ...jest.requireActual('../../api/architectureMap'),
  getArchitectureSource: jest.fn(),
  downloadArchitectureSource: jest.fn(),
}));

const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const noop = async (): Promise<void> => undefined;
function view(over: Partial<React.ComponentProps<typeof ArchitectureSourcesView>> = {}): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ArchitectureSourcesView slug="acme" isAdmin sources={SOURCES} isLoading={false} error={null} removing={false} onRemove={noop} onUpload={() => undefined} {...over} />
    </QueryClientProvider>,
  );
}

describe('sourceTitle and the title lookup', () => {
  it('names an upload by its file, an integration by its summary, and falls back in words', () => {
    expect(sourceTitle(SOURCES[0])).toBe('topology-2026.pdf');
    expect(sourceTitle(SOURCES[2])).toBe('AWS account acme-prod');
    expect(sourceTitle({ ...SOURCES[0], filename: null })).toBe('untitled document');
    expect(sourceTitle({ ...SOURCES[2], redactedSummary: null })).toBe('connected integration');
  });

  it('resolves ids to titles and says a missing one was removed', () => {
    const lookup = makeSourceTitleLookup(SOURCES);
    expect(lookup(['s1', 'nope', 's3'])).toEqual(['topology-2026.pdf', 'A document since removed', 'AWS account acme-prod']);
    expect(lookup([])).toEqual([]);
  });
});

describe('uploadedText', () => {
  const now = new Date('2026-10-18T12:00:00.000Z');
  it('says who and how long ago', () => {
    expect(uploadedText({ ...SOURCES[0], createdAt: '2026-10-14T12:00:00.000Z' }, now)).toBe('Dana Ops, 4 days ago');
  });
  it('calls an integration "Connected integration"', () => {
    expect(uploadedText({ ...SOURCES[2], createdAt: '2026-10-18T11:00:00.000Z' }, now)).toBe('Connected integration, 1 hour ago');
  });
});

describe('<ArchitectureSourcesView>', () => {
  it('is a table of Name, Domain, Status and Uploaded with a readable status', () => {
    const html = view();
    for (const header of ['Name', 'Domain', 'Status', 'Uploaded']) expect(html).toContain(`>${header}</th>`);
    const t = text(view());
    expect(t).toContain('Processed');
    expect(t).toContain('Nothing found');
    expect(t).toContain('Failed');
    expect(t).toContain('Infrastructure');
    expect(t).toContain('Code');
    expect(html).not.toContain('processed_empty');
  });

  it('offers Download original only where there are bytes, in a menu that closed rows do not print', () => {
    const html = view();
    expect(html).toContain('Actions for topology-2026.pdf');
    expect(html).not.toContain('Download original');
    expect(html).not.toContain('Confirm delete');
  });

  it('gives a member the same table and no row menu', () => {
    const html = view({ isAdmin: false });
    expect(html).toContain('topology-2026.pdf');
    expect(html).not.toContain('Actions for');
  });

  it('is an empty state of a title, a sentence and one button, for an administrator', () => {
    const html = view({ sources: [] });
    expect(text(html)).toContain('No documents yet.');
    expect(text(html)).toContain('Upload a diagram, a README or an infra doc to fill the map.');
    expect(html.match(/Upload document/g)).toHaveLength(1);
    const member = view({ sources: [], isAdmin: false });
    expect(text(member)).toContain('Documents an administrator uploads appear here.');
    expect(member).not.toContain('Upload document');
  });

  it('shows a skeleton while loading and an error notice when it failed', () => {
    expect(view({ isLoading: true })).toContain('aria-hidden="true"');
    expect(view({ isLoading: true })).not.toContain('<table');
    const failed = view({ error: new Error('The documents could not be read.') });
    expect(failed).not.toContain('<table');
    expect(failed).toContain('The documents could not be read.');
  });
});

describe('<DeleteSourceDialog> (the shared confirm dialog, not a one-off Modal)', () => {
  const dialog = (over: Partial<React.ComponentProps<typeof DeleteSourceDialog>> = {}): string =>
    renderToStaticMarkup(<DeleteSourceDialog source={SOURCES[0]} busy={false} error={null} onConfirm={() => undefined} onCancel={() => undefined} {...over} />);

  it('names the document and says what goes with it, with Cancel first and one danger button', () => {
    const html = dialog();
    expect(html).toContain('Delete this document?');
    expect(text(html)).toContain('topology-2026.pdf will be removed. What the map learned only from it goes with it.');
    expect(html.indexOf('>Cancel<')).toBeLessThan(html.indexOf('>Delete document<'));
    expect(html.match(/ds-btn--danger/g)).toHaveLength(1);
    // The description is the dialog's own (Radix links aria-describedby to it).
    expect(html).toMatch(/class="ds-modal-desc"/);
  });

  it('shows a failed delete inside the dialog, and works (busy, Cancel off) while it deletes', () => {
    expect(dialog({ error: 'Could not delete this document.' })).toContain('role="alert"');
    const busy = dialog({ busy: true });
    expect(busy).toContain('Working…');
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>Cancel<\/button>/);
  });
});
