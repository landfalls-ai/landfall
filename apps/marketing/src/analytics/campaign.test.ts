// campaign.test.ts: the five campaign keys are the only query parameters read,
// and a value survives only if it looks like a campaign code (landing review M2).
import {
  CAMPAIGN_VALUE_RE,
  isValidCampaignValue,
  parseUtmParams,
  validCampaignEntries,
} from './campaign';
import { CAMPAIGN_KEYS, EVENT_PROPS } from './events';

describe('parseUtmParams', () => {
  it('reads all five campaign keys', () => {
    expect(
      parseUtmParams(
        '?utm_source=reddit&utm_medium=paid_social&utm_campaign=poc1-rd-sre-a&utm_content=a-img1&utm_term=sre.on_call',
      ),
    ).toEqual({
      utm_source: 'reddit',
      utm_medium: 'paid_social',
      utm_campaign: 'poc1-rd-sre-a',
      utm_content: 'a-img1',
      utm_term: 'sre.on_call',
    });
  });

  it('never reads anything else in the query string', () => {
    expect(
      parseUtmParams('?gclid=abc&fbclid=def&li_fat_id=g&lf_v=lfv_1&ref=x&utm_id=7&utm_source=x'),
    ).toEqual({
      utm_source: 'x',
    });
  });

  it.each([
    ['a capital letter', 'LinkedIn'],
    ['a space', 'poc1 rd'],
    ['a URL', 'https://evil.example'],
    ['a slash', 'a/b'],
    ['a plus', 'a+b'],
    ['a UUID', '0f8fad5b-d9cb-469f-a165-70867728950e'],
    ['a platform macro', '{{campaign.id}}'],
    ['65 characters', 'a'.repeat(65)],
    ['an empty value', ''],
  ])('drops a value with %s', (_label, value) => {
    expect(parseUtmParams(`?utm_campaign=${encodeURIComponent(value)}&utm_source=ok`)).toEqual({
      utm_source: 'ok',
    });
  });

  it('accepts exactly 64 characters', () => {
    const v = 'a'.repeat(64);
    expect(parseUtmParams(`?utm_term=${v}`)).toEqual({ utm_term: v });
  });

  it('returns {} for a visit with no query string', () => {
    expect(parseUtmParams('')).toEqual({});
  });
});

describe('isValidCampaignValue', () => {
  it('is the documented rule: lowercase letters, digits, dash, underscore, dot, 1 to 64', () => {
    expect(CAMPAIGN_VALUE_RE.source).toBe('^[a-z0-9._-]{1,64}$');
    expect(isValidCampaignValue('poc1-li-il-a')).toBe(true);
    expect(isValidCampaignValue('org1_x.v2')).toBe(true);
  });

  it('rejects non-strings', () => {
    expect(isValidCampaignValue(undefined)).toBe(false);
    expect(isValidCampaignValue(null)).toBe(false);
    expect(isValidCampaignValue(42)).toBe(false);
  });
});

describe('validCampaignEntries', () => {
  it('keeps valid values in the fixed key order', () => {
    expect(
      validCampaignEntries({
        utm_term: 't',
        utm_source: 's',
        utm_campaign: 'BAD',
        utm_medium: 'm',
      }),
    ).toEqual([
      ['utm_source', 's'],
      ['utm_medium', 'm'],
      ['utm_term', 't'],
    ]);
  });

  it('is empty for no campaign', () => {
    expect(validCampaignEntries(undefined)).toEqual([]);
  });
});

describe('the allowlists', () => {
  it('landing.viewed and docs.page_viewed accept every campaign key', () => {
    for (const key of CAMPAIGN_KEYS) {
      expect(EVENT_PROPS['landing.viewed']).toContain(key);
      expect(EVENT_PROPS['docs.page_viewed']).toContain(key);
    }
  });
});
