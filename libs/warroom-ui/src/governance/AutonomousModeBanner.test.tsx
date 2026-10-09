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
} from './AutonomousModeBanner';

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
