// VaultActions.test.tsx: Download for Obsidian and Connect (feature
// 20261002-second-brain-vault, User Stories 1 and 2). String-rendered; the
// download itself is run as the plain async function the hook calls, with the
// archive client mocked and the "save" step handed in.
//
// specs/20261018-ui-overhaul (T073): a saved archive is a short toast-like line with
// a "Steps" popover; a failure is a notice that stays; the Connect dialog opens on the
// address and Copy and keeps its instructions in three tabs. String renders show a
// popover or an InfoTip closed, so their content is asserted on its own component or
// through the tab that is made to start selected.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { VaultArchiveTooLargeError, downloadVaultArchive } from '../../api';
import { CONNECTOR_DOC_PATH, CONNECT_CAN_DO, CONNECT_TABS, ConnectBrainDialog, ConnectBrainView, DownloadNote, DownloadSteps, claudeCodeCommand, connectorAddress, runVaultDownload } from './VaultActions';

jest.mock('../../api', () => ({
  ...jest.requireActual('../../api/vault'),
  downloadVaultArchive: jest.fn(),
  getConnectorStatus: jest.fn().mockResolvedValue('unknown'),
}));

const download = downloadVaultArchive as jest.MockedFunction<typeof downloadVaultArchive>;
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ADDRESS = 'http://org-ui.test/o/acme/mcp';

describe('the download', () => {
  beforeEach(() => download.mockReset());

  it('asks for the archive, saves the blob under the name the server gave, and says so', async () => {
    const blob = new Blob([new Uint8Array([80, 75, 3, 4])], { type: 'application/zip' });
    download.mockResolvedValue({ blob, filename: 'acme-second-brain-2026-10-02.zip' });
    const saved: Array<{ blob: Blob; filename: string }> = [];
    const state = await runVaultDownload('acme', (b, filename) => saved.push({ blob: b, filename }));
    expect(download).toHaveBeenCalledWith('acme');
    expect(saved).toEqual([{ blob, filename: 'acme-second-brain-2026-10-02.zip' }]);
    expect(state).toEqual({ status: 'done', filename: 'acme-second-brain-2026-10-02.zip' });
  });

  it('a failure is reported in words and nothing is saved', async () => {
    download.mockRejectedValue(new Error('The server did not send the archive (500).'));
    const saved: unknown[] = [];
    expect(await runVaultDownload('acme', () => saved.push(1))).toEqual({ status: 'failed', message: 'The server did not send the archive (500).' });
    expect(saved).toEqual([]);
    // A raw error code never reaches the page.
    download.mockRejectedValue(new Error('forbidden'));
    expect(await runVaultDownload('acme', () => undefined)).toEqual({ status: 'failed', message: 'You do not have access to this.' });
  });

  it('an archive the desktop app cannot carry is its own outcome', async () => {
    download.mockRejectedValue(new VaultArchiveTooLargeError());
    expect(await runVaultDownload('acme', () => undefined)).toEqual({ status: 'too-large' });
  });

  it('a save that throws is a failure too, never an unhandled error', async () => {
    download.mockResolvedValue({ blob: new Blob(['x']), filename: 'a.zip' });
    const state = await runVaultDownload('acme', () => {
      throw new Error('The browser refused the file.');
    });
    expect(state).toEqual({ status: 'failed', message: 'The browser refused the file.' });
  });
});

describe('<DownloadNote>', () => {
  it('says nothing before a download and while one runs', () => {
    expect(renderToStaticMarkup(<DownloadNote state={{ status: 'idle' }} onDismiss={() => undefined} />)).toBe('');
    expect(renderToStaticMarkup(<DownloadNote state={{ status: 'working' }} onDismiss={() => undefined} />)).toBe('');
  });

  it('after a download is one short line with Steps and Dismiss, not a block of instructions', () => {
    const html = renderToStaticMarkup(<DownloadNote state={{ status: 'done', filename: 'acme-second-brain-2026-10-02.zip' }} onDismiss={() => undefined} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('class="sb-toast"');
    expect(html).not.toContain('What to do next');
    expect(text(html)).toContain('Saved acme-second-brain-2026-10-02.zip');
    // The steps are behind a button, so they cannot push the page down.
    expect(html).toMatch(/>Steps<\/button>/);
    expect(html).not.toContain('Unpack the archive');
    expect(html).toContain('>Dismiss</button>');
  });

  it('the steps say what to do with the archive, in order', () => {
    const html = renderToStaticMarkup(<DownloadSteps />);
    const steps = ['Unpack the archive by opening it in Finder or File Explorer.', 'In Obsidian, choose &quot;Open folder as vault&quot; and pick the unpacked folder.', 'Start at the page called &quot;Start here&quot;.'];
    const at = steps.map((step) => html.indexOf(`<li>${step}</li>`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(text(html)).toContain('Your own notes go in the notes/ folder. Download again any time to refresh the generated folders.');
  });

  it('a failure is an alert that says nothing was saved and offers to try again', () => {
    const html = renderToStaticMarkup(<DownloadNote state={{ status: 'failed', message: 'The server did not send the archive (500).' }} onDismiss={() => undefined} onRetry={() => undefined} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('The download did not work.');
    expect(html).toContain('The server did not send the archive (500). Nothing was saved.');
    expect(html).not.toContain('reach the server');
    expect(html).toContain('>Try again</button>');
  });

  it('too large for the desktop app: says where to download it instead', () => {
    const html = renderToStaticMarkup(<DownloadNote state={{ status: 'too-large' }} onDismiss={() => undefined} onRetry={() => undefined} onOpenInBrowser={() => undefined} />);
    expect(html).toContain('The archive is too large to save from the desktop app. Open Landfall in your browser and choose Download for Obsidian there.');
    expect(html).toContain('>Open Landfall in the browser</button>');
    expect(html).not.toContain('Try again');
  });
});

describe('the connector address', () => {
  it('is the one Connected assistants shows: the API base, the organization, /mcp', () => {
    expect(connectorAddress('acme')).toBe(ADDRESS);
    expect(connectorAddress('my org')).toBe('http://org-ui.test/o/my%20org/mcp');
  });

  it('the Claude Code command carries it', () => {
    expect(claudeCodeCommand(ADDRESS)).toBe('claude mcp add --transport http landfall http://org-ui.test/o/acme/mcp');
  });
});

describe('<ConnectBrainView>', () => {
  const view = (over: Partial<Parameters<typeof ConnectBrainView>[0]> = {}): string =>
    renderToStaticMarkup(<ConnectBrainView slug="acme" address={ADDRESS} titleId="t" introId="i" onClose={() => undefined} {...over} />);

  it('says the connection reads the Company second brain and cannot change it, with what a client can do as an InfoTip', () => {
    const html = view();
    expect(html).toContain('<h2 class="ds-modal-title" id="t">Connect to the Company second brain</h2>');
    expect(html).toContain('The connection reads the Company second brain and cannot change it.');
    expect(html).toContain('aria-label="What a connected client can do"');
    expect(CONNECT_CAN_DO).toBe('Read-only: index, search, pages, recent changes.');
    // A grant can carry more than reading (acknowledging an incident), so nothing is promised about the rest of Landfall.
    expect(html).not.toContain('anything else in Landfall');
    // The list of what a client can do is not on the dialog.
    for (const line of ['Read the index of every page.', 'Search the brain.', 'Read any page with the evidence it quotes.', 'See what changed recently.']) expect(html).not.toContain(line);
  });

  it('puts the connector address and Copy first, before the instructions', () => {
    const html = view();
    expect(html).toContain(`<code data-testid="connector-address">${ADDRESS}</code>`);
    expect(html).toContain('aria-label="Copy the connector address"');
    expect(html.indexOf('connector-address')).toBeLessThan(html.indexOf('role="tablist"'));
  });

  it('keeps the instructions in three tabs: Claude app, Claude Code, Other', () => {
    expect(CONNECT_TABS.map((t) => t.label)).toEqual(['Claude app', 'Claude Code', 'Other']);
    const html = view();
    expect(html).toContain('role="tablist"');
    expect((html.match(/role="tab"/g) ?? []).length).toBe(3);
    // One panel shows at a time, so the dialog stays short.
    expect((html.match(/role="tabpanel"/g) ?? []).length).toBe(1);
    expect(html).toMatch(/aria-selected="true"[^>]*>(<span[^>]*>)?Claude app/);
  });

  it('the Claude app tab gives the steps for an assistant', () => {
    const html = view({ initialTab: 'app' });
    expect(html).toContain('<li>Open the assistant&#x27;s connector settings and add a custom connector.</li><li>Paste the connector address.</li><li>Sign in to Landfall and approve the connection.</li>');
    expect(html).not.toContain('claude mcp add');
  });

  it('the Claude Code tab gives the command to copy', () => {
    const html = view({ initialTab: 'code' });
    expect(html).toContain(`<code data-testid="connector-command">claude mcp add --transport http landfall ${ADDRESS}</code>`);
    expect(html).toContain('aria-label="Copy the command"');
    expect(html).toContain('Sign in to Landfall and approve the connection when the agent asks.');
  });

  it('the Other tab says other agents take the same address', () => {
    const html = view({ initialTab: 'other' });
    expect(html).toContain('Other agents that support remote MCP servers take the same address.');
    expect(html).not.toContain('claude mcp add');
  });

  it('links to where connections are reviewed and revoked, and to the guide', () => {
    const html = view();
    expect(html).toContain('<a class="sb-link" href="/?me=1&amp;slug=acme&amp;tab=assistants">Connected assistants</a>');
    expect(html).toContain(`<a class="sb-link" href="https://docs.landfalls.ai${CONNECTOR_DOC_PATH}" target="_blank" rel="noopener noreferrer">the connector guide</a>`);
  });

  it('says so when the connector is switched off for this deployment, and only then', () => {
    expect(view({ status: 'off' })).toContain('The connector is switched off for this deployment, so the address below does not answer yet.');
    expect(view({ status: 'on' })).not.toContain('switched off');
    expect(view({ status: 'unknown' })).not.toContain('switched off');
    expect(view()).not.toContain('switched off');
  });

  it('where the address is not known (the desktop app) it says where to copy it, and shows no made-up address', () => {
    const html = view({ address: null, onOpenInBrowser: () => undefined, initialTab: 'code' });
    expect(html).not.toContain('connector-address');
    expect(html).toContain('The desktop app does not show the connector address.');
    expect(html).toContain('>Open Landfall in the browser</button>');
    expect(html).toContain('claude mcp add --transport http landfall &lt;address&gt;');
    expect(html).not.toContain('aria-label="Copy the command"');
  });

  it('carries no em dash, arrow or ellipsis', () => {
    for (const initialTab of ['app', 'code', 'other'] as const) expect(view({ status: 'off', initialTab })).not.toMatch(/[\u2013\u2014\u2026\u2190-\u21FF]/);
  });
});

describe('<ConnectBrainDialog>', () => {
  it('is a modal dialog named by its title and described by its first paragraph', () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <ConnectBrainDialog slug="acme" onClose={() => undefined} />
      </QueryClientProvider>,
    );
    const m = /role="dialog" aria-modal="true" aria-labelledby="([^"]+)" aria-describedby="([^"]+)" tabindex="-1"/.exec(html);
    expect(m).not.toBeNull();
    expect(html).toContain(`<h2 class="ds-modal-title" id="${m![1]}">Connect to the Company second brain</h2>`);
    expect(html).toContain(`<p class="sb-guide-text sb-connect-intro" id="${m![2]}">`);
    expect(html).toContain(`<code data-testid="connector-address">${ADDRESS}</code>`);
  });
});
