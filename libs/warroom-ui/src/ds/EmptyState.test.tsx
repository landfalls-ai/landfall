// EmptyState, specs/20261018-ui-overhaul (T023).
import { renderToStaticMarkup } from 'react-dom/server';
import { EMPTY_STATE_HINT_MAX, EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('caps the hint at 120 characters', () => {
    expect(EMPTY_STATE_HINT_MAX).toBe(120);
  });

  it('renders the title, the hint and the action', () => {
    const html = renderToStaticMarkup(
      <EmptyState
        title="No maintenance windows"
        hint="Silence alerts during planned work."
        action={<button type="button">New window</button>}
      />,
    );
    expect(html).toContain('No maintenance windows');
    expect(html).toContain('Silence alerts during planned work.');
    expect(html).toContain('<button type="button">New window</button>');
    expect(html).toContain('ds-empty-action');
  });

  it('renders only a title when that is all it is given', () => {
    const html = renderToStaticMarkup(<EmptyState title="Nothing here" />);
    expect(html).toContain('Nothing here');
    expect(html).not.toContain('ds-empty-hint');
    expect(html).not.toContain('ds-empty-action');
  });

  it('compact adds its modifier class', () => {
    expect(renderToStaticMarkup(<EmptyState title="x" compact />)).toContain('ds-empty--compact');
    expect(renderToStaticMarkup(<EmptyState title="x" />)).not.toContain('ds-empty--compact');
  });

  it('accepts a hint at the limit without a warning', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderToStaticMarkup(<EmptyState title="x" hint={'a'.repeat(EMPTY_STATE_HINT_MAX)} />);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('warns in development when the hint is longer than the limit, and still renders it', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hint = 'a'.repeat(EMPTY_STATE_HINT_MAX + 1);
    const html = renderToStaticMarkup(<EmptyState title="x" hint={hint} />);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('121');
    expect(html).toContain(hint);
    warn.mockRestore();
  });
});
