// panel-app-hooks.spec.tsx — the panel calls the same hooks, in the same order,
// whether the first-run wizard is showing or not.
//
// Found live (2026-10-18, specs/20261018-ui-overhaul/verification-edge-live.md):
// two hooks sat after `PanelApp`'s first-run early return, so the render that
// followed Next called two more hooks than the render before it, React threw
// #310 and a fresh install went blank. There is no DOM in this suite to click
// Next in, so this records which hooks `PanelApp` itself calls in each state
// (by the component frame on the stack, the one just below React's renderer)
// and requires the two sequences to be identical.
import { renderToStaticMarkup } from 'react-dom/server';

import { App } from '../src/panel/ui/App';

const HOOKS = [
  'useState',
  'useEffect',
  'useLayoutEffect',
  'useCallback',
  'useMemo',
  'useRef',
  'useReducer',
  'useContext',
  'useSyncExternalStore',
  'useId',
  'useTransition',
  'useDeferredValue',
] as const;

type Hook = (...args: unknown[]) => unknown;
/** The module object itself, not a namespace copy: the panel's compiled
 * `react_1.useState(...)` reads these properties at call time. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ReactModule = require('react') as Record<string, Hook>;

type Store = Map<string, string>;

function installStorage(store: Store): void {
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
}

/** The component whose body made this hook call: the user frame just above
 * React's own renderer on the stack. */
function renderingComponent(): string | undefined {
  const frames = (new Error().stack ?? '').split('\n').slice(1);
  const reactAt = frames.findIndex((f) => /react-dom[\\/]/.test(f));
  if (reactAt <= 0) return undefined;
  return /at (?:Object\.)?([A-Za-z0-9_$]+)/.exec(frames[reactAt - 1]!)?.[1];
}

function panelHookSequence(firstRunDone: boolean): string[] {
  const store: Store = new Map();
  if (firstRunDone) store.set('landfall-edge:first-run-complete', '1');
  installStorage(store);
  const calls: string[] = [];
  const spies = HOOKS.filter((name) => typeof ReactModule[name] === 'function').map((name) => {
    const original = ReactModule[name]!;
    return jest.spyOn(ReactModule, name).mockImplementation((...args: unknown[]) => {
      if (renderingComponent() === 'PanelApp') calls.push(name);
      // A server render needs a server snapshot; the panel only ever renders
      // in a window, so it passes none. The client snapshot stands in.
      if (name === 'useSyncExternalStore' && args.length < 3) return original(args[0], args[1], args[1]);
      return original(...args);
    });
  });
  try {
    renderToStaticMarkup(<App onJoin={async () => undefined} />);
  } finally {
    for (const spy of spies) spy.mockRestore();
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
  return calls;
}

describe('PanelApp hook order', () => {
  it('is the same with the first-run wizard showing and after it is done', () => {
    const wizard = panelHookSequence(false);
    const panel = panelHookSequence(true);
    // Guard against a vacuous pass: the spies really saw the component.
    expect(wizard.length).toBeGreaterThan(20);
    expect(panel).toEqual(wizard);
  });
});
