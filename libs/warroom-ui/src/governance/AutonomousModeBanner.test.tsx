// AutonomousModeBanner.test.tsx — 2026-09-28 (room copy and declare). The
// banner shows only while autonomous mode is on (FR-011: everyone sees it
// then); the admin's switch moved into a closed Governance settings
// disclosure. String-rendered (react-dom/server, no jsdom).
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AUTONOMOUS_ENABLE_TITLE,
  AUTONOMOUS_OFF_TEXT,
  AUTONOMOUS_ON_TEXT,
  AutonomousModeBanner,
  AutonomousModeSetting,
  GovernanceSettings,
  governanceSettingsHref,
} from './AutonomousModeBanner';
import { INFOTIP_MAX_WORDS, infoTipWordCount } from '../ds';

const noop = (): void => undefined;
const base = { onEnable: noop, onDisable: noop };

describe('<AutonomousModeBanner>', () => {
  it('renders nothing while the mode is off, for an admin too', () => {
    expect(renderToStaticMarkup(<AutonomousModeBanner {...base} isAutonomousModeOn={false} viewerIsAdmin />)).toBe('');
    expect(renderToStaticMarkup(<AutonomousModeBanner {...base} isAutonomousModeOn={false} viewerIsAdmin={false} />)).toBe('');
  });

  it('while on, shows everyone that it is on, that a person turned it on, and a way off', () => {
    const html = renderToStaticMarkup(<AutonomousModeBanner {...base} isAutonomousModeOn viewerIsAdmin={false} />);
    expect(html).toContain('Autonomous mode is on');
    expect(html).toContain('A person turned this on');
    expect(html).toContain('Turn off');
  });

  // T045 (specs/20261018-ui-overhaul): the mode's name and state stay visible; the paragraph
  // that explains it is an info tip beside it, and fits the tip's 40-word limit.
  it('puts the explanation in an info tip, not in the line', () => {
    const html = renderToStaticMarkup(<AutonomousModeBanner {...base} isAutonomousModeOn viewerIsAdmin={false} />);
    expect(html).toContain('aria-label="About autonomous mode"');
    expect(html).not.toContain('Agents are shown the plain observations');
    expect(infoTipWordCount(AUTONOMOUS_ON_TEXT)).toBeLessThanOrEqual(INFOTIP_MAX_WORDS);
  });
});

describe('<AutonomousModeSetting>', () => {
  it('offers an admin the switch, with an optional reason', () => {
    const html = renderToStaticMarkup(<AutonomousModeSetting {...base} isAutonomousModeOn={false} viewerIsAdmin />);
    expect(html).toContain('Turn on autonomous mode');
    expect(html).toContain('reason (optional)');
  });

  it('offers a member nothing', () => {
    expect(renderToStaticMarkup(<AutonomousModeSetting {...base} isAutonomousModeOn={false} viewerIsAdmin={false} />)).toBe('');
  });

  it('when on, offers the admin a way off instead', () => {
    const html = renderToStaticMarkup(<AutonomousModeSetting {...base} isAutonomousModeOn viewerIsAdmin />);
    expect(html).toContain('Turn off');
    expect(html).not.toContain('Turn on autonomous mode');
  });
});

describe('<GovernanceSettings>', () => {
  it('is a disclosure, closed by default, for admins only', () => {
    const html = renderToStaticMarkup(
      <GovernanceSettings viewerIsAdmin>
        <i>SETTING</i>
      </GovernanceSettings>,
    );
    expect(html).toMatch(/^<details class="gov-settings" data-testid="governance-settings">/);
    expect(html).not.toContain(' open');
    expect(html).toContain('<summary class="gov-settings-summary">Governance settings</summary>');
    expect(renderToStaticMarkup(<GovernanceSettings viewerIsAdmin={false}>x</GovernanceSettings>)).toBe('');
  });

  it('links to the organization\'s Settings > Governance when it is told where that is (T045)', () => {
    const html = renderToStaticMarkup(
      <GovernanceSettings viewerIsAdmin settingsHref="/?org=1&slug=acme&tab=settings&section=governance">
        <i>SETTING</i>
      </GovernanceSettings>,
    );
    expect(html).toContain('data-testid="governance-settings-link"');
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=settings&amp;section=governance"');
    expect(html).toContain('Open Governance in Settings');
    expect(renderToStaticMarkup(<GovernanceSettings viewerIsAdmin>x</GovernanceSettings>)).not.toContain('governance-settings-link');
  });

  it('builds that address the way the lib builds its other org links', () => {
    expect(governanceSettingsHref('/?org=1&slug=acme')).toBe('/?org=1&slug=acme&tab=settings&section=governance');
    expect(governanceSettingsHref('landfall-edge://home')).toBe('landfall-edge://home&tab=settings&section=governance');
  });
});

describe('copy', () => {
  it('uses plain sentences without dashes', () => {
    expect(AUTONOMOUS_ON_TEXT).not.toContain('—');
    expect(AUTONOMOUS_OFF_TEXT).not.toContain('—');
    expect(AUTONOMOUS_OFF_TEXT).toContain('people in the room corroborate it');
    expect(AUTONOMOUS_ENABLE_TITLE).not.toContain('—');
  });

  it('says what agents are shown while it is on (2026-09-29)', () => {
    expect(AUTONOMOUS_ON_TEXT).toContain('Agents are shown the plain observations waiting for a vote');
    expect(AUTONOMOUS_ENABLE_TITLE).toContain('every agent in the room is shown the plain observations waiting for a vote');
  });
});
