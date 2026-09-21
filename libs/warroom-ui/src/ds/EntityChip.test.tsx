import { renderToStaticMarkup } from 'react-dom/server';
import { EntityChip, entityKeyOf, entityKindLabel } from './EntityChip';
import { configureWarRoomUi, warRoomHost } from '../host';

describe('EntityChip (feature 20260921-112107)', () => {
  const host = warRoomHost();
  afterEach(() => configureWarRoomUi({ ...host, href: { ...host.href, resources: undefined } }));

  it('labels known kinds and falls back to the kind with spaces', () => {
    expect(entityKindLabel('cloudfront_distribution')).toBe('distribution');
    expect(entityKindLabel('nats_consumer')).toBe('nats consumer');
    expect(entityKeyOf({ kind: 'Log_Group', id: ' /a/b ' })).toBe('log_group:/a/b');
  });

  it('is a plain span when the host has no resource route', () => {
    const html = renderToStaticMarkup(<EntityChip entity={{ kind: 'service', id: 'checkout' }} slug="acme" />);
    expect(html).toContain('<span class="ds-entity" data-entity-key="service:checkout"');
    expect(html).not.toContain('<a ');
    expect(html).toContain('checkout');
  });

  it('links to the resource page when the host provides the route', () => {
    configureWarRoomUi({ ...host, href: { ...host.href, resources: (slug, key) => `/?org=1&slug=${slug}&tab=resources&resource=${encodeURIComponent(key)}` } });
    const html = renderToStaticMarkup(<EntityChip entity={{ kind: 'cloudfront_distribution', id: 'E123', label: 'checkout CDN' }} slug="acme" />);
    expect(html).toContain('<a class="ds-entity" href="/?org=1&amp;slug=acme&amp;tab=resources&amp;resource=cloudfront_distribution%3AE123"');
    expect(html).toContain('distribution');
    expect(html).toContain('checkout CDN');
  });
});
