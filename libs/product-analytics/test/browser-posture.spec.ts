// browser-posture.spec.ts: the privacy posture every browser analytics client
// runs under, and the campaign-code rule (paid-test measurement, 2026-10-06,
// items M1, M2 and M5).
//
// Two halves, both load-bearing:
//   1. DRIFT. The posture block is mirrored byte for byte into apps/web and
//      apps/docs (no Vite SPA imports a workspace package, research Decision
//      10). The copies are read from disk, the same way event-names.spec.ts
//      reads the event canon, and must equal the library's block exactly.
//   2. BEHAVIOUR. The library's block is unit-tested here, so every copy that
//      passes the drift check is tested by construction.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CAMPAIGN_KEYS,
  SCRUBBED_KEYS,
  parseCampaign,
  privacyInitOptions,
  scrubCaptureResult,
} from '../src/browser-posture';

const REPO_ROOT = join(__dirname, '..', '..', '..');

const POSTURE_FILES = {
  lib: join(REPO_ROOT, 'libs/product-analytics/src/browser-posture.ts'),
  web: join(REPO_ROOT, 'apps/web/src/analytics/posture.ts'),
  docs: join(REPO_ROOT, 'apps/docs/src/analytics/posture.ts'),
  marketing: join(REPO_ROOT, 'apps/marketing/src/analytics/posture.ts'),
};

const BEGIN = '// ── privacy posture: BEGIN';
const END = '// ── privacy posture: END';

function block(path: string): string {
  const source = readFileSync(path, 'utf8');
  const start = source.indexOf(BEGIN);
  const end = source.indexOf(END);
  if (start < 0 || end < 0 || end < start) {
    throw new Error(`no privacy posture block in ${path}`);
  }
  return source.slice(start, source.indexOf('\n', end));
}

describe('privacy posture drift guard', () => {
  const lib = block(POSTURE_FILES.lib);

  it('the library block is non-trivial (the extraction worked)', () => {
    expect(lib.length).toBeGreaterThan(2000);
    expect(lib).toContain('export function scrubCaptureResult');
    expect(lib).toContain('export function privacyInitOptions');
  });

  it('apps/web carries the library block byte for byte', () => {
    expect(block(POSTURE_FILES.web)).toBe(lib);
  });

  it('apps/docs carries the library block byte for byte', () => {
    expect(block(POSTURE_FILES.docs)).toBe(lib);
  });

  it('apps/marketing carries the library block byte for byte', () => {
    expect(block(POSTURE_FILES.marketing)).toBe(lib);
  });

  // apps/marketing builds its options in one exported function (its tests read
  // them), so the spread sits in buildInitOptions and init passes that through.
  it('apps/marketing initializes posthog with privacyInitOptions() through buildInitOptions', () => {
    const client = readFileSync(join(REPO_ROOT, 'apps/marketing/src/analytics/client.ts'), 'utf8');
    expect(client).toMatch(/export function buildInitOptions[\s\S]*?\.\.\.privacyInitOptions\(\)/);
    expect(client).toMatch(/posthog\.init\(config\.key, buildInitOptions\(/);
    expect(client).not.toMatch(/posthog\.identify\(/);
    expect(client).not.toMatch(/posthog\.alias\(/);
  });

  // The block is only worth anything if each client actually uses it.
  it.each([
    ['web', 'apps/web/src/analytics/client.ts'],
    ['docs', 'apps/docs/src/analytics/client.ts'],
  ])('apps/%s initializes posthog with privacyInitOptions()', (_name, rel) => {
    const client = readFileSync(join(REPO_ROOT, rel), 'utf8');
    expect(client).toMatch(/posthog\.init\([\s\S]*?\.\.\.privacyInitOptions\(\)/);
    // No client may call identify() on an lfv_ id or alias() any more.
    expect(client).not.toMatch(/posthog\.alias\(/);
  });
});

describe('privacyInitOptions()', () => {
  it('turns off everything the 2026-10-06 probe saw leaking', () => {
    const options = privacyInitOptions();
    expect(options).toMatchObject({
      persistence: 'memory',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      person_profiles: 'identified_only',
      save_campaign_params: false,
      save_referrer: false,
      advanced_disable_flags: true,
      disable_surveys: true,
      disableDeviceModel: true,
      mask_personal_data_properties: true,
    });
    expect(options.custom_personal_data_properties).toEqual(['token', 'refreshToken', 'ticket', 'invite', 'lf_v']);
    expect(options.property_denylist).toEqual(
      expect.arrayContaining(['$ip', '$current_url', '$referrer', '$initial_referrer', '$initial_current_url']),
    );
    expect(typeof options.before_send).toBe('function');
  });

  it('returns a fresh object each call, so no client can mutate another', () => {
    const a = privacyInitOptions();
    a.custom_personal_data_properties.push('x');
    expect(privacyInitOptions().custom_personal_data_properties).not.toContain('x');
  });

  it('before_send is the scrub', () => {
    const { before_send } = privacyInitOptions();
    const out = before_send({ properties: { $current_url: 'https://x/?gclid=1', route: '/' } });
    expect(out?.properties).toEqual({ route: '/' });
  });
});

describe('scrubCaptureResult()', () => {
  // What the 2026-10-06 probe captured from posthog-js 1.409.5, trimmed.
  const leaky = () => ({
    uuid: '0192-test',
    event: 'landing.viewed',
    properties: {
      token: 'phc_project_key', // the project key: must survive, ingestion needs it
      distinct_id: 'lfv_0123456789abcdef0123456789abcdef',
      $device_id: 'lfv_0123456789abcdef0123456789abcdef',
      $session_id: '0192-session',
      $anon_distinct_id: 'lfv_0123456789abcdef0123456789abcdef',
      $host: 'landfalls.ai',
      $browser: 'Chrome',
      route: '/',
      referrer_host: 'www.linkedin.com',
      device: 'mobile',
      utm_source: 'linkedin',
      utm_content: 'a-img1',
      $current_url: 'https://landfalls.ai/?utm_source=linkedin&li_fat_id=abc',
      $referrer: 'https://www.linkedin.com/feed/?trk=x',
      $referring_domain: 'www.linkedin.com',
      $raw_user_agent: 'Mozilla/5.0 (iPhone)',
      $session_entry_url: 'https://landfalls.ai/?gclid=g1&fbclid=f1',
      $session_entry_referrer: 'https://www.linkedin.com/feed/',
      $session_entry_utm_source: 'linkedin',
      $search_engine: 'google',
      ph_keyword: 'incident tool',
      gclid: 'g1',
      fbclid: 'f1',
      li_fat_id: 'abc',
      rdt_cid: 'r1',
      msclkid: 'm1',
      $set: { $current_url: 'https://landfalls.ai/?gclid=g1', $browser: 'Chrome' },
      $set_once: { $initial_current_url: 'https://landfalls.ai/?gclid=g1', $initial_gclid: 'g1' },
    },
    $set: {
      $current_url: 'https://landfalls.ai/?gclid=g1',
      $pathname: '/',
      $referrer: 'https://www.linkedin.com/feed/',
      $os: 'iOS',
    },
    $set_once: {
      $initial_current_url: 'https://landfalls.ai/?li_fat_id=abc',
      $initial_referrer: 'https://www.linkedin.com/feed/?trk=x',
      $initial_referring_domain: 'www.linkedin.com',
      $initial_utm_source: 'linkedin',
      $initial_gclid: 'g1',
      $initial_li_fat_id: 'abc',
      $initial_person_info: { r: 'https://www.linkedin.com/', u: 'https://landfalls.ai/?gclid=g1' },
    },
  });

  it('removes every scrubbed key from properties, $set and $set_once', () => {
    const out = scrubCaptureResult(leaky());
    expect(out?.properties).toEqual({
      token: 'phc_project_key',
      distinct_id: 'lfv_0123456789abcdef0123456789abcdef',
      $device_id: 'lfv_0123456789abcdef0123456789abcdef',
      $session_id: '0192-session',
      $anon_distinct_id: 'lfv_0123456789abcdef0123456789abcdef',
      $host: 'landfalls.ai',
      $browser: 'Chrome',
      route: '/',
      referrer_host: 'www.linkedin.com',
      device: 'mobile',
      utm_source: 'linkedin',
      utm_content: 'a-img1',
      $set: { $browser: 'Chrome' },
      $set_once: {},
    });
    expect(out?.$set).toEqual({ $pathname: '/', $os: 'iOS' });
    expect(out?.$set_once).toEqual({});
  });

  it('leaves no full URL, referrer, user agent or click id anywhere in the payload', () => {
    const serialized = JSON.stringify(scrubCaptureResult(leaky()));
    for (const needle of ['https://', 'Mozilla', 'gclid', 'fbclid', 'li_fat_id', 'rdt_cid', 'msclkid', '$session_entry_', '$initial_']) {
      expect(serialized).not.toContain(needle);
    }
  });

  it('drops extra keys a client adds (apps/web drops $pathname)', () => {
    const out = scrubCaptureResult(leaky(), ['$pathname']);
    expect(out?.$set).toEqual({ $os: 'iOS' });
  });

  it('keeps the event and never mutates the input', () => {
    const input = leaky();
    const before = JSON.stringify(input);
    const out = scrubCaptureResult(input);
    expect(out).not.toBeNull();
    expect(out?.event).toBe('landing.viewed');
    expect(out?.uuid).toBe('0192-test');
    expect(JSON.stringify(input)).toBe(before);
  });

  it('passes null through (a previous before_send dropped the event)', () => {
    expect(scrubCaptureResult(null)).toBeNull();
  });

  // Captured from the built apps/web in a real browser on 2026-10-06, with
  // save_campaign_params already false: the SDK's session-entry person
  // properties put the address's raw campaign values into $identify's
  // $set_once. Valid codes may stay; anything else, and gad_source/mc_cid, may not.
  it('lets a campaign key through only with a valid code, in $set_once too', () => {
    const out = scrubCaptureResult({
      event: '$identify',
      properties: { utm_source: 'reddit', utm_medium: 'Paid Social', distinct_id: 'lf_0123456789abcdef' },
      $set_once: {
        $host: 'app.landfalls.ai',
        utm_source: 'reddit',
        utm_medium: 'paid_social',
        utm_campaign: 'Spring Sale for jane@example.com',
        utm_content: 'a-img1',
        utm_term: null,
        gad_source: '1',
        mc_cid: 'abc123',
      },
    });
    expect(out?.properties).toEqual({ utm_source: 'reddit', distinct_id: 'lf_0123456789abcdef' });
    expect(out?.$set_once).toEqual({
      $host: 'app.landfalls.ai',
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_content: 'a-img1',
    });
  });

  // The plan's M1 list, key by key, in every place the scrub promises to
  // reach: the event's properties, $set and $set_once, and the $set and
  // $set_once that ride inside properties. Nothing listed may survive in any.
  it('removes every key the M1 list names, from every bag', () => {
    const listed = [
      '$current_url',
      '$referrer',
      '$referring_domain',
      '$raw_user_agent',
      '$session_entry_url',
      '$session_entry_referrer',
      '$initial_current_url',
      '$initial_referrer',
      'gclid',
      'gbraid',
      'wbraid',
      'fbclid',
      'li_fat_id',
      'rdt_cid',
      'ttclid',
      'twclid',
      'msclkid',
      'dclid',
      'igshid',
      'gclsrc',
    ];
    const bag = () => ({ kept: 'yes', ...Object.fromEntries(listed.map((k) => [k, 'x'])) });
    const out = scrubCaptureResult({
      properties: { ...bag(), $set: bag(), $set_once: bag() },
      $set: bag(),
      $set_once: bag(),
    });
    const props = out?.properties as Record<string, unknown> & {
      $set: Record<string, unknown>;
      $set_once: Record<string, unknown>;
    };
    for (const scrubbed of [props, props.$set, props.$set_once, out?.$set, out?.$set_once]) {
      expect(scrubbed).toBeDefined();
      for (const key of listed) expect(scrubbed).not.toHaveProperty(key);
      expect(scrubbed).toHaveProperty('kept', 'yes');
    }
  });

  it('covers every ad click id posthog-js 1.409.5 treats as personal data', () => {
    // PERSONAL_DATA_CAMPAIGN_PARAMS in @posthog/browser-common 0.3.1
    // (dist/utils/event-utils.js), the list posthog-js masks and stores.
    const upstream = ['gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'twclid', 'li_fat_id', 'igshid', 'ttclid', 'rdt_cid', 'epik', 'qclid', 'sccid', 'irclid', '_kx'];
    expect(SCRUBBED_KEYS).toEqual(expect.arrayContaining(upstream));
  });
});

describe('parseCampaign()', () => {
  it('reads the five campaign keys and nothing else', () => {
    expect(
      parseCampaign(
        '?utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sre-a&utm_content=a-img1&utm_term=sre.platform&gclid=g1&lf_v=lfv_x&ref=hn',
      ),
    ).toEqual({
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_campaign: 'poc1-rd-sre-a',
      utm_content: 'a-img1',
      utm_term: 'sre.platform',
    });
  });

  it('drops a value that breaks the rule, keeps the rest', () => {
    expect(
      parseCampaign(
        `?utm_source=Reddit&utm_medium=paid%20social&utm_campaign=${'a'.repeat(65)}&utm_content=a/b&utm_term=ok`,
      ),
    ).toEqual({ utm_term: 'ok' });
  });

  it('accepts exactly 64 characters', () => {
    expect(parseCampaign(`?utm_campaign=${'a'.repeat(64)}`)).toEqual({ utm_campaign: 'a'.repeat(64) });
  });

  it('drops an empty value and returns {} for no campaign', () => {
    expect(parseCampaign('?utm_source=')).toEqual({});
    expect(parseCampaign('')).toEqual({});
  });

  it('the key list is the five utm keys, in order', () => {
    expect([...CAMPAIGN_KEYS]).toEqual(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']);
  });
});
