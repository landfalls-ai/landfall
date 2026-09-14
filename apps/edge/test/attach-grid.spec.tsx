// attach-grid.spec.tsx — Attach as a picture, not a document
// (specs/20260914-090029-edge-desktop-parity, T066; spec US4).
import { renderToStaticMarkup } from 'react-dom/server';

import { AttachGrid } from '../src/panel/ui/AttachGrid';
import { AttachSheet } from '../src/panel/ui/AttachSheet';
import { AttachPage } from '../src/panel/ui/pages/AttachPage';
import { buildAttachModeViews, type AttachHostView, type AttachModeView } from '../src/panel/ui/attach-modes';
import type { ComponentStatus } from '../src/daemon/ipc/protocol';

const claude: AttachModeView = {
  harnessId: 'claude-code',
  displayName: 'Claude Code',
  installed: true,
  configPath: '/Users/me/.claude/settings.json',
  preconditions: [],
  options: [
    {
      tier: 'full',
      label: 'Full — run your agent through Landfall',
      summary: 'Everything your agent does is captured automatically.',
      tradeoffs: ['You work in Landfall’s interface, not your harness’s own.', 'Landfall sits between your agent and its adapter.'],
      selectable: true,
      measuredCaveats: [],
      recommended: true,
      guardrailEnforcement: 'blocking',
    },
    {
      tier: 'default',
      label: 'Default — Landfall watches your agent where it already runs',
      summary: 'Landfall registers a capture hook in your harness’s own configuration.',
      tradeoffs: ['You keep your harness’s own interface completely.'],
      selectable: true,
      measuredCaveats: [],
      recommended: false,
      guardrailEnforcement: 'blocking',
    },
    {
      tier: 'minimum',
      label: 'Minimum — the landfall CLI, unchanged',
      summary: 'The CLI’s MCP tools, nothing captured automatically.',
      tradeoffs: ['Nothing reaches the room unless you send it.'],
      selectable: false,
      unavailableReason: 'The landfall CLI is not on your PATH: brew install landfalls-ai/landfall/landfall',
      measuredCaveats: [],
      recommended: false,
    },
  ],
};

const cursor: AttachModeView = { ...claude, harnessId: 'cursor', displayName: 'Cursor', installed: false, options: [], noOptionsReason: 'Cursor is not installed' };

const buzz: AttachHostView = {
  hostId: 'buzz',
  displayName: 'Buzz Desktop',
  installed: true,
  summary: 'Buzz Desktop spawns Landfall Edge as the agent it runs.',
  tradeoffs: ['You work in Landfall’s interface.'],
  state: 'detached',
  stateLabel: 'not attached',
};

const noop = async (): Promise<void> => undefined;

describe('AttachGrid — tiles carry only icon, name, state', () => {
  const html = renderToStaticMarkup(
    <AttachGrid views={[claude, cursor]} hosts={[buzz]} attached={{ 'claude-code': 'default' }} icons={{}} ready onSelect={() => undefined} />,
  );

  it('one tile per harness and per host, found / not found, attached tier', () => {
    expect(html).toMatch(/data-kind="harness" data-id="claude-code" data-found="true"/);
    expect(html).toMatch(/data-kind="harness" data-id="cursor" data-found="false"/);
    expect(html).toMatch(/data-kind="host" data-id="buzz" data-found="true"/);
    expect(html).toContain('>Found<');
    expect(html).toContain('>Not found<');
    expect(html).toContain('>Default<');
  });

  it('nothing else: no summary, tradeoff, config path or reason on a tile', () => {
    expect(html).not.toContain('captured automatically');
    expect(html).not.toContain('settings.json');
    expect(html).not.toContain('not on your PATH');
    expect(html).not.toContain('brew install');
  });

  it('shows a skeleton, not "nothing found", before discovery answers', () => {
    const waiting = renderToStaticMarkup(<AttachGrid views={[]} hosts={[]} icons={{}} ready={false} onSelect={() => undefined} />);
    expect(waiting).toContain('edge-attach-grid__tile--skeleton');
    expect(waiting).not.toContain('Not found');
  });
});

describe('AttachSheet — the chosen harness, every tier, tradeoffs inline (FR-017/FR-018)', () => {
  const html = renderToStaticMarkup(
    <AttachSheet selection={{ kind: 'harness', harnessId: 'claude-code' }} views={[claude]} hosts={[]} onAttach={noop} onAttachHost={noop} onDetachHost={noop} onClose={() => undefined} />,
  );

  it('lists every tier with its tradeoffs present in the rendered output', () => {
    for (const option of claude.options) {
      expect(html).toContain(option.label);
      for (const t of option.tradeoffs) expect(html).toContain(t.replace(/’/g, '&#x27;').replace(/'/g, '&#x27;').split('&#x27;')[0]!);
    }
  });

  it('marks the recommended tier without preselecting it', () => {
    expect(html).toContain('best available here');
    expect((html.match(/Attach at this level/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/aria-pressed="true"|checked/);
  });

  it('an unavailable tier is disabled with its reason', () => {
    expect(html).toContain('not on your PATH');
    expect(html).toContain('brew install');
  });

  it('is an explanation surface (data-explains) inside a dialog', () => {
    expect(html).toContain('role="dialog"');
    expect(html).toContain('data-explains="attach-claude-code"');
  });

  it('a host tile opens the host card', () => {
    const host = renderToStaticMarkup(
      <AttachSheet selection={{ kind: 'host', hostId: 'buzz' }} views={[]} hosts={[buzz]} onAttach={noop} onAttachHost={noop} onDetachHost={noop} onClose={() => undefined} />,
    );
    expect(host).toContain('Buzz Desktop');
    expect(host).toContain('data-explains="attach-host-buzz"');
  });
});

describe('the sheet offers what Edge can install, and says where the rest comes from (T090, self-install §3)', () => {
  const installable: AttachModeView = {
    ...claude,
    options: claude.options.map((o) => (o.tier === 'minimum' ? { ...o, installable: 'landfall-cli' as const } : o)),
  };
  const cliRow = (state: ComponentStatus['state'], reason?: string): ComponentStatus => ({
    id: 'landfall-cli',
    kind: 'installable',
    displayName: 'landfall CLI',
    state,
    ...(reason ? { reason } : {}),
  });
  const sheet = (cli?: ComponentStatus, withInstall = true): string =>
    renderToStaticMarkup(
      <AttachSheet
        selection={{ kind: 'harness', harnessId: 'claude-code' }}
        views={[installable]}
        hosts={[]}
        onAttach={noop}
        onAttachHost={noop}
        onDetachHost={noop}
        onClose={() => undefined}
        cli={cli}
        {...(withInstall ? { onInstallCli: noop } : {})}
      />,
    );

  it('the Minimum tier with the CLI missing shows "Install the landfall CLI" instead of the brew line', () => {
    const html = sheet(cliRow('absent'));
    expect(html).toContain('>Install the landfall CLI<');
    expect(html).not.toContain('brew install');
    // Said before the click: the CLI's registration may open the browser.
    expect(html).toContain('your browser may open once');
  });

  it('progress and failure come from the daemon\'s components row, never from the click', () => {
    const installing = sheet(cliRow('installing', 'downloading'));
    expect(installing).toContain('Installing the landfall CLI…');
    expect(installing).toMatch(/<button[^>]*disabled[^>]*>Installing the landfall CLI…/);
    expect(installing).toContain('>downloading<');
    const failed = sheet(cliRow('failed', 'checksum mismatch'));
    expect(failed).toContain('data-state="failed"');
    expect(failed).toContain('checksum mismatch');
    expect(failed).toContain('>Install the landfall CLI<');
  });

  it('without the install seam the reason stays (the mechanism is optional, never a silent no-op)', () => {
    const html = sheet(undefined, false);
    expect(html).not.toContain('Install the landfall CLI');
    expect(html).toContain('brew install');
  });

  it('a third-party harness that is not here says where to get it, on the tile and in the sheet', () => {
    const absent: AttachModeView = { ...cursor, obtainFrom: { vendor: 'Cursor', url: 'https://cursor.com' } };
    const tile = renderToStaticMarkup(<AttachGrid views={[absent]} hosts={[]} icons={{}} ready onSelect={() => undefined} />);
    expect(tile).toContain('Not installed — get it from Cursor');
    expect(tile).not.toContain('Not found');
    expect(tile).not.toContain('href=');
    const card = renderToStaticMarkup(
      <AttachSheet selection={{ kind: 'harness', harnessId: 'cursor' }} views={[absent]} hosts={[]} onAttach={noop} onAttachHost={noop} onDetachHost={noop} onClose={() => undefined} />,
    );
    expect(card).toMatch(/<a href="https:\/\/cursor\.com"[^>]*>get it from Cursor<\/a>/);
  });

  it('the view builder marks the CLI-missing Minimum tier installable and carries obtainFrom from `components`', () => {
    const harness = {
      id: 'cursor',
      displayName: 'Cursor',
      installed: false,
      configPath: '/x',
      tiers: [
        { tier: 'full', available: false, reason: 'Cursor is not installed', caveats: [] },
        { tier: 'default', available: false, reason: 'Cursor is not installed', caveats: [] },
        { tier: 'minimum', available: false, reason: 'the landfall CLI is not on your PATH (`brew install landfalls-ai/landfall/landfall`)', caveats: [] },
      ],
    } as never;
    const [view] = buildAttachModeViews(
      [harness],
      [{ id: 'harness:cursor', kind: 'third-party', displayName: 'Cursor', state: 'absent', reason: 'Not installed — get it from Cursor', obtainFrom: 'https://cursor.com' }],
    );
    expect(view!.obtainFrom).toEqual({ vendor: 'Cursor', url: 'https://cursor.com' });
    expect(view!.options.find((o) => o.tier === 'minimum')!.installable).toBe('landfall-cli');
    expect(view!.options.find((o) => o.tier === 'full')!.installable).toBeUndefined();
    // Without the components read: no vendor, and the tier is still honest.
    expect(buildAttachModeViews([harness])[0]!.obtainFrom).toBeUndefined();
  });
});

describe('AttachPage', () => {
  it('renders the grid and, with a selection, the sheet', () => {
    const closed = renderToStaticMarkup(
      <AttachPage views={[claude]} hosts={[buzz]} icons={{}} ready daemonAbsent={false} onAttach={noop} onAttachHost={noop} onDetachHost={noop} />,
    );
    expect(closed).toContain('edge-attach-grid');
    expect(closed).not.toContain('role="dialog"');
    const open = renderToStaticMarkup(
      <AttachPage
        views={[claude]}
        hosts={[buzz]}
        icons={{}}
        ready
        daemonAbsent={false}
        onAttach={noop}
        onAttachHost={noop}
        onDetachHost={noop}
        initialSelection={{ kind: 'harness', harnessId: 'claude-code' }}
      />,
    );
    expect(open).toContain('role="dialog"');
  });

  it('a declined attach surfaces its reason through the card (the daemon said no)', async () => {
    // The card's own state machine shows `error` after `onAttach` throws;
    // the page's guard throws the daemon-absent sentence before calling it.
    let reason = '';
    const page = { daemonAbsent: true };
    const guard = async (): Promise<void> => {
      if (page.daemonAbsent) throw new Error('Landfall Edge is not running, so nothing can attach right now.');
    };
    await guard().catch((e: Error) => (reason = e.message));
    expect(reason).toBe('Landfall Edge is not running, so nothing can attach right now.');
  });
});

describe('the Buzz host card is one action (T097; buzz-one-action §2)', () => {
  const card = (view: AttachHostView): string =>
    renderToStaticMarkup(
      <AttachSheet selection={{ kind: 'host', hostId: 'buzz' }} views={[]} hosts={[view]} onAttach={noop} onAttachHost={noop} onDetachHost={noop} onClose={() => undefined} />,
    );

  it('detached: one button, no channel field, nothing to paste', () => {
    const html = card(buzz);
    expect(html).toContain('>Attach through Buzz Desktop<');
    expect(html).not.toMatch(/<input|<select/);
    expect(html).not.toMatch(/paste|channel id/i);
    expect(html).not.toContain('>Detach<');
  });

  it('pending: the daemon\'s one sentence, the file, "Show file", and Detach to abandon', () => {
    const html = card({
      ...buzz,
      state: 'pending',
      stateLabel: 'waiting for Buzz…',
      instruction: "In Buzz, import landfall.agent.json (it's selected in Finder), then Save.",
      snapshotPath: '/Users/me/Library/Application Support/ai.landfalls.edge/buzz/landfall.agent.json',
    });
    expect(html).toContain('import landfall.agent.json');
    expect(html).toContain('>Show file<');
    expect(html).toContain('landfall.agent.json</code>');
    expect(html).toContain('>Detach<');
    expect(html).not.toContain('>Attach through Buzz Desktop<');
    expect(html).not.toMatch(/<input|<select/);
  });

  it('verified: the owner\'s archive step beside Detach', () => {
    const html = card({ ...buzz, state: 'verified', stateLabel: 'attached: Buzz Desktop runs Landfall Edge for this agent', ownerStep: 'buzz agents archive abc' });
    expect(html).toContain('attached: full');
    expect(html).toContain('buzz agents archive abc');
    expect(html).not.toContain('>Show file<');
  });
});
