// AdmissionPolicyConfig.test.tsx — Main-Context Governance T063, reshaped by
// specs/20261018-ui-overhaul (T064, FR-026, FR-027, FR-032).
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale (the
// `AgentInstructionsSettings.test.tsx` convention). The first render is the loading
// state; the loaded card is rendered from a fixture through `AdmissionPolicyBody`
// (the container only loads and saves), so the one visible sentence, the three
// modes, the notice, the always-required line and the collapsed bars are all
// asserted on real markup. The mode table is asserted directly so the three-state
// gate the server accepts is exactly what the UI can write, enforcing first.
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  getAdmissionPolicy: jest.fn(() => new Promise(() => undefined)),
  setAdmissionPolicy: jest.fn(),
}));

import type { AdmissionPolicyView } from '../api';
import {
  AdmissionPolicyBody,
  AdmissionPolicyConfig,
  GATE_MODE_OPTIONS,
  GATE_SENTENCE,
  HUMAN_REQUIRED_LINE,
  NOT_HELD_NOTICE,
} from './AdmissionPolicyConfig';

const bar = (corroborators: number, requireMemberCorroborator = false) => ({
  corroborators,
  requireHumanCorroborator: true,
  requireMemberCorroborator,
});

function fixture(over: Partial<AdmissionPolicyView> = {}): AdmissionPolicyView {
  return {
    enabled: true,
    mode: 'on',
    kinds: {},
    defaults: {
      incident: {
        bars: { observation: bar(1), correlation: bar(1), causal: bar(2, true), directive: bar(2, true) },
      },
    },
    floor: {
      bars: {
        observation: { corroborators: 1 },
        correlation: { corroborators: 1 },
        causal: { corroborators: 2, requireMemberCorroborator: true },
        directive: { corroborators: 2, requireMemberCorroborator: true },
      },
      maxAgentOnlyClass: 'observation',
      autoAdmitOnlyClass: 'observation',
    },
    productEnabled: true,
    ...over,
  } as unknown as AdmissionPolicyView;
}

const render = (view: AdmissionPolicyView, extra: { saving?: boolean; error?: string | null } = {}): string =>
  renderToStaticMarkup(<AdmissionPolicyBody view={view} saving={extra.saving ?? false} error={extra.error ?? null} onSave={() => undefined} />);

describe('AdmissionPolicyConfig', () => {
  it('renders the admission gate card in its loading state on first render', () => {
    const html = renderToStaticMarkup(<AdmissionPolicyConfig slug="acme" />);
    expect(html).toContain('Admission gate');
    expect(html).toContain('Loading');
    expect(html).not.toContain('<h1');
  });

  it('offers exactly the three gate modes the server accepts, enforcing first and named as the default', () => {
    expect(GATE_MODE_OPTIONS.map((o) => o.id)).toEqual(['on', 'shadow', 'off']);
    expect(GATE_MODE_OPTIONS.map((o) => o.label)).toEqual(['Enforcing', 'Report-only', 'Off']);
    expect(GATE_MODE_OPTIONS[0].help).toContain('default');
    expect(GATE_MODE_OPTIONS.map((o) => o.help)).toEqual([
      'Findings wait until enough people agree. This is the default.',
      'Nothing is held. You see what would have been.',
      'Everything enters at once, marked gate off.',
    ]);
  });
});

describe('AdmissionPolicyBody (the loaded card)', () => {
  it('leads with one visible sentence, then the three modes as radios beside their labels', () => {
    const html = render(fixture());
    expect(GATE_SENTENCE).toBe("Findings wait for a person's check before agents share them.");
    expect(html).toContain('Findings wait for a person&#x27;s check before agents share them.');
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    for (const label of ['Enforcing', 'Report-only', 'Off']) {
      expect(html).toMatch(new RegExp(`<label class="ds-choice-label"[^>]*>${label}</label>`));
    }
    // Each option has its own InfoTip, and so does the sentence.
    expect(html).toContain('aria-label="About Enforcing"');
    expect(html).toContain('aria-label="About Report-only"');
    expect(html).toContain('aria-label="About Off"');
    expect(html).toContain('aria-label="About the admission gate"');
    // The enforcing mode is the checked one.
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="on"/);
    expect(html.match(/checked=""/g)).toHaveLength(1);
  });

  it('has one h2 and no h1, and none of the old jargon is visible', () => {
    const html = render(fixture());
    expect(html.match(/<h2/g)).toHaveLength(1);
    expect(html).not.toContain('<h1');
    const visible = html.replace(/<[^>]+>/g, ' ').toLowerCase();
    for (const word of ['claim', 'corroborator', 'locked', 'human in the chain', 'product floor']) {
      expect(visible).not.toContain(word);
    }
  });

  it('says a person is always required, as visible text outside the collapsed bars', () => {
    const html = render(fixture());
    expect(HUMAN_REQUIRED_LINE).toBe('A person is always required. No setting changes that.');
    const before = html.slice(0, html.indexOf('<details'));
    expect(before).toContain(HUMAN_REQUIRED_LINE);
  });

  it('keeps the per-type bars, with plain column names, in a disclosure that starts closed', () => {
    const html = render(fixture());
    expect(html).toMatch(/<details class="ss-disclosure">/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toContain('<summary>Advanced: bars per finding type</summary>');
    expect(html).toContain('Finding type');
    expect(html).toContain('People who must agree');
    expect(html).toContain('A member must agree');
    // One row per finding type, the floor shown as a minimum rather than a lock.
    for (const t of ['Observation', 'Correlation', 'Causal', 'Directive']) expect(html).toContain(t);
    expect(html).toContain('(minimum 2)');
    expect(html).toContain('Required');
    expect(html).toContain('Not required');
    // The number inputs still carry the floor as their own minimum.
    expect(html).toMatch(/aria-label="People who must agree for causal findings"[^>]*min="2"/);
  });

  it('shows no "not being held" notice while enforcing, and one for report-only and off', () => {
    expect(NOT_HELD_NOTICE).toBe('Findings are not being held.');
    expect(render(fixture())).not.toContain(NOT_HELD_NOTICE);
    expect(render(fixture({ mode: 'shadow', enabled: false }))).toContain(NOT_HELD_NOTICE);
    expect(render(fixture({ mode: 'off', enabled: false }))).toContain(NOT_HELD_NOTICE);
  });

  it('keeps the product-level disabled note visible, and says nothing is held', () => {
    const html = render(fixture({ productEnabled: false }));
    expect(html).toContain('ADMISSION_GATE_ENABLED=false');
    expect(html).toContain(NOT_HELD_NOTICE);
  });

  it('shows a save error as an alert', () => {
    const html = render(fixture(), { error: 'Could not change the admission policy.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Could not change the admission policy.');
  });

  it('falls back to the enabled flag when the server sends no mode', () => {
    expect(render(fixture({ mode: undefined, enabled: true }))).toMatch(/<input[^>]*checked=""[^>]*value="on"/);
    expect(render(fixture({ mode: undefined, enabled: false }))).toMatch(/<input[^>]*checked=""[^>]*value="off"/);
  });
});
