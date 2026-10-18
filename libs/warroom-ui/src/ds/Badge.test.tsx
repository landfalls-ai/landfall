// Badge and severityTone, specs/20261018-ui-overhaul (T026).
import { renderToStaticMarkup } from 'react-dom/server';
import { Badge, severityTone } from './Badge';

describe('severityTone', () => {
  it('maps each level through SEVERITY_TONE: danger, warning, neutral, muted', () => {
    expect(severityTone('sev1')).toBe('danger');
    expect(severityTone('sev2')).toBe('warning');
    expect(severityTone('sev3')).toBe('neutral');
    expect(severityTone('sev4')).toBe('muted');
  });

  it('reads the loose spellings the app already passes', () => {
    expect(severityTone('SEV-1')).toBe('danger');
    expect(severityTone('SEV2')).toBe('warning');
    expect(severityTone('critical')).toBe('danger');
    expect(severityTone('high')).toBe('warning');
  });

  it('SEV2, SEV3 and SEV4 no longer share one grey', () => {
    expect(new Set([severityTone('sev2'), severityTone('sev3'), severityTone('sev4')]).size).toBe(
      3,
    );
  });

  it('stays neutral for a string that names no level', () => {
    expect(severityTone('unknown')).toBe('neutral');
    expect(severityTone('')).toBe('neutral');
  });
});

describe('Badge', () => {
  it('neutral adds no tone class', () => {
    expect(renderToStaticMarkup(<Badge>Open</Badge>)).toBe('<span class="ds-badge">Open</span>');
  });

  it('renders a class per tone, including muted', () => {
    expect(renderToStaticMarkup(<Badge tone="danger">SEV1</Badge>)).toContain('ds-badge--danger');
    expect(renderToStaticMarkup(<Badge tone="warning">SEV2</Badge>)).toContain('ds-badge--warning');
    expect(renderToStaticMarkup(<Badge tone="muted">SEV4</Badge>)).toContain('ds-badge--muted');
  });

  it('renders a severity through severityTone', () => {
    expect(renderToStaticMarkup(<Badge tone={severityTone('sev2')}>SEV2</Badge>)).toContain(
      'ds-badge--warning',
    );
    expect(
      renderToStaticMarkup(
        <Badge small tone={severityTone('sev4')}>
          SEV4
        </Badge>,
      ),
    ).toContain('ds-badge--muted ds-badge--sm');
  });
});
