// Menu — feature 20260921-092354 (T005). No jsdom in this repo: the keyboard
// contract is pinned through the pure `nextIndex` step and the rendered
// structure through string rendering.
import { renderToStaticMarkup } from 'react-dom/server';
import { Menu, nextIndex } from './Menu';

describe('Menu keyboard step (nextIndex)', () => {
  it('ArrowDown from the trigger lands on the first item; ArrowUp on the last', () => {
    expect(nextIndex('ArrowDown', -1, 3)).toBe(0);
    expect(nextIndex('ArrowUp', -1, 3)).toBe(2);
  });
  it('wraps in both directions', () => {
    expect(nextIndex('ArrowDown', 2, 3)).toBe(0);
    expect(nextIndex('ArrowUp', 0, 3)).toBe(2);
  });
  it('Home / End jump; other keys are ignored', () => {
    expect(nextIndex('Home', 2, 3)).toBe(0);
    expect(nextIndex('End', 0, 3)).toBe(2);
    expect(nextIndex('a', 1, 3)).toBeNull();
    expect(nextIndex('ArrowDown', 0, 0)).toBeNull();
  });
});

describe('Menu markup', () => {
  it('renders a closed menu button with the ARIA menu-button attributes', () => {
    const html = renderToStaticMarkup(<Menu label="Widget actions" items={[{ id: 'info', label: 'Info', onSelect: () => undefined }]} />);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Widget actions"');
    expect(html).not.toContain('role="menu"');
  });
  it('the trigger can carry a custom class and data attributes for the card', () => {
    const html = renderToStaticMarkup(
      <Menu label="Widget actions" triggerClassName="wg-menu" triggerAttrs={{ 'data-widget-menu': 'w1' }} items={[]} />,
    );
    expect(html).toContain('class="wg-menu"');
    expect(html).toContain('data-widget-menu="w1"');
  });
});
