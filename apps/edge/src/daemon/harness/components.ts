// components.ts — what this install carries, can install, or must get from a
// vendor (specs/20260914-090029-edge-desktop-parity, T087; data-model §7).
//
// A pure fold over injected probes, so the read verb has no filesystem of its
// own and a spec can assert the table without a bundle. Three kinds:
//
//   bundled      — in the app: the control-plane config, the two Full-tier
//                  adapters, the updater (signed builds only). `absent` for a
//                  bundled piece is a BUILD defect and is reported as such.
//   installable  — the `landfall` CLI, the one thing Edge puts on the machine
//                  itself (`cli-install.ts`).
//   third-party  — the harnesses and Buzz Desktop: Edge never fetches them and
//                  says where a person does, so a tile never reads "not found"
//                  with nowhere to go.
import { ADAPTER_PINS, bundledAdapterEntry } from '../acp/adapters';
import type { ComponentStatus } from '../ipc/protocol';
import { HARNESSES, type DiscoveredHarness } from './discover';

/** Where a person gets each third-party piece. Vendor pages, never a
 * download Edge performs. */
export const OBTAIN_FROM: Readonly<Record<string, { vendor: string; url: string }>> = {
  'claude-code': { vendor: 'Anthropic', url: 'https://docs.anthropic.com/en/docs/claude-code' },
  cursor: { vendor: 'Cursor', url: 'https://cursor.com' },
  vscode: { vendor: 'Microsoft', url: 'https://code.visualstudio.com' },
  codex: { vendor: 'OpenAI', url: 'https://github.com/openai/codex' },
  'claude-desktop': { vendor: 'Anthropic', url: 'https://claude.ai/download' },
  windsurf: { vendor: 'Windsurf', url: 'https://windsurf.com' },
  'gemini-cli': { vendor: 'Google', url: 'https://github.com/google-gemini/gemini-cli' },
  copilot: { vendor: 'GitHub', url: 'https://github.com/github/copilot-cli' },
  buzz: { vendor: 'Buzz', url: 'https://buzz.app' },
};

export interface ComponentProbes {
  /** `status.config`'s source and where the bundled file is. */
  config: () => { source: 'options' | 'env' | 'bundled' | 'unset'; path?: string };
  /** The CLI's status from `CliInstaller.status(...)`. */
  cli: () => ComponentStatus;
  harnesses: () => DiscoveredHarness[];
  buzz: () => { installed: boolean; cli?: string; reason?: string };
  /** `true` on a signed build with the updater compiled in (T093). */
  updater: () => { present: boolean; reason?: string };
}

export function componentStatuses(probes: ComponentProbes): ComponentStatus[] {
  const out: ComponentStatus[] = [];

  const config = probes.config();
  out.push({
    id: 'control-plane-config',
    kind: 'bundled',
    displayName: 'Control plane',
    state: config.source === 'unset' ? 'absent' : 'present',
    ...(config.path ? { path: config.path } : {}),
    ...(config.source === 'unset' ? { reason: 'no edge-config.json in this build' } : { reason: `from ${config.source}` }),
  });

  for (const pin of ADAPTER_PINS) {
    if (!pin.launch) continue;
    const entry = bundledAdapterEntry(pin.harnessId);
    out.push({
      id: `adapter:${pin.harnessId}` as ComponentStatus['id'],
      kind: 'bundled',
      displayName: `${pin.package ?? pin.harnessId} adapter`,
      state: entry ? 'present' : 'absent',
      version: pin.version,
      ...(entry ? { path: entry } : { reason: 'not in this build; the Full tier falls back to npx' }),
    });
  }

  out.push(probes.cli());

  const updater = probes.updater();
  out.push({
    id: 'updater',
    kind: 'bundled',
    displayName: 'Updates',
    state: updater.present ? 'present' : 'absent',
    ...(updater.reason ? { reason: updater.reason } : {}),
  });

  const found = new Map(probes.harnesses().map((h) => [h.id, h]));
  for (const descriptor of HARNESSES) {
    const harness = found.get(descriptor.id);
    const obtain = OBTAIN_FROM[descriptor.id];
    out.push({
      id: `harness:${descriptor.id}`,
      kind: 'third-party',
      displayName: descriptor.displayName,
      state: harness?.installed ? 'present' : 'absent',
      ...(harness?.installed ? {} : { reason: obtain ? `Not installed — get it from ${obtain.vendor}` : 'Not installed' }),
      ...(obtain ? { obtainFrom: obtain.url } : {}),
    });
  }

  const buzz = probes.buzz();
  out.push({
    id: 'buzz-desktop',
    kind: 'third-party',
    displayName: 'Buzz Desktop',
    state: buzz.installed ? 'present' : 'absent',
    ...(buzz.cli ? { path: buzz.cli } : {}),
    ...(buzz.installed ? {} : { reason: buzz.reason === 'cli-failed' ? 'installed, but its CLI does not run' : `Not installed — get it from ${OBTAIN_FROM.buzz!.vendor}` }),
    obtainFrom: OBTAIN_FROM.buzz!.url,
  });

  return out;
}
