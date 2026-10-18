// panel-theme.spec.ts — the panel applies the stored Light / Dark choice at
// startup (found live 2026-10-18: a person who chose Light got Dark on every
// launch and on every signed-out screen, because only the toggle applied it).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { initTheme } from '../../../libs/org-ui/src/theme/theme';

describe('the panel theme', () => {
  it('main.tsx applies the stored choice before the first render', () => {
    const main = readFileSync(join(__dirname, '../src/panel/ui/main.tsx'), 'utf8');
    const init = main.indexOf('initTheme();');
    expect(init).toBeGreaterThan(-1);
    expect(init).toBeLessThan(main.indexOf('createRoot(container)'));
  });

  it('initTheme stamps the stored choice on <html>', () => {
    const attrs = new Map<string, string>();
    const g = globalThis as Record<string, unknown>;
    const saved = { window: g.window, document: g.document };
    g.window = { localStorage: { getItem: (k: string) => (k === 'landfall.theme' ? 'light' : null) } };
    g.document = {
      documentElement: {
        setAttribute: (k: string, v: string) => void attrs.set(k, v),
        removeAttribute: (k: string) => void attrs.delete(k),
      },
    };
    try {
      initTheme();
      expect(attrs.get('data-theme')).toBe('light');
    } finally {
      g.window = saved.window;
      g.document = saved.document;
    }
  });
});
