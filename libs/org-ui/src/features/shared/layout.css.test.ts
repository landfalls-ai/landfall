// layout.css (specs/20261018-ui-overhaul, review of Phase 4 finding 2). No browser in this repo, so the
// rule that lifts the SaveBar above the contact banner is pinned by reading the stylesheet: the banner
// (contact.css) is fixed, one layer above the bar, and used to cover Save or Discard.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = (name: string): string => readFileSync(join(__dirname, '..', name === 'layout.css' ? 'shared' : 'contact', name), 'utf8');

/** The body of the first rule whose selector is exactly `selector`, optionally inside the phone query. */
function rule(sheet: string, selector: string, phone: boolean): string | null {
  const scope = phone ? sheet.slice(sheet.indexOf('@media (max-width: 719.98px)', sheet.indexOf('.ct-has-banner .sb-bar'))) : sheet;
  const m = new RegExp(`(^|\\n)\\s*${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(scope);
  return m ? m[2] : null;
}

describe('the SaveBar and the contact banner', () => {
  const layout = css('layout.css');
  const contact = css('contact.css');

  it('the banner is fixed above the bar, which is why the bar has to move', () => {
    const banner = rule(contact, '.ct-banner', false) ?? '';
    expect(banner).toContain('position: fixed');
    expect(banner).toMatch(/z-index:\s*40/);
    expect(rule(layout, '.sb-bar', false)).toMatch(/z-index:\s*3/);
  });

  it('while the banner shows, the bar sticks above it by the banner\'s height plus its margin', () => {
    const lifted = rule(layout, '.ct-has-banner .sb-bar', false) ?? '';
    expect(lifted).toContain('bottom: calc(var(--ct-banner-h, 72px) + 16px)');
  });

  it('on a phone it also clears the bottom bar', () => {
    const lifted = rule(layout, '.ct-has-banner .sb-bar', true) ?? '';
    expect(lifted).toContain('bottom: calc(var(--phone-bar-h, 56px) + var(--ct-banner-h, 72px) + 16px)');
  });
});
