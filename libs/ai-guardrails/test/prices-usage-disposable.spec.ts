import {
  DEFAULT_PRICES,
  DISPOSABLE_EMAIL_DOMAINS,
  emailDomain,
  estimateCostUsd,
  estimateTokens,
  isBlockedEmailDomain,
  parsePriceTable,
  priceFor,
  usageFromResult,
} from '../src';

describe('priceFor and estimateCostUsd', () => {
  it('resolves a cross-region inference profile and the bare model id to the same price', () => {
    expect(priceFor('us.anthropic.claude-haiku-4-5-20251001-v1:0')).toEqual(DEFAULT_PRICES['claude-haiku-4-5']);
    expect(priceFor('anthropic.claude-haiku-4-5-20251001-v1:0')).toEqual(DEFAULT_PRICES['claude-haiku-4-5']);
  });

  it('prices a million input and a million output tokens', () => {
    const cost = estimateCostUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, 'us.anthropic.claude-haiku-4-5-20251001-v1:0');
    expect(cost).toBeCloseTo(6, 6);
  });

  it('prices an embedding by its input only', () => {
    expect(estimateCostUsd({ inputTokens: 1_000_000, outputTokens: 0 }, 'amazon.titan-embed-text-v2:0')).toBeCloseTo(0.02, 6);
  });

  it('is zero for a model it does not know, never NaN', () => {
    expect(estimateCostUsd({ inputTokens: 5, outputTokens: 5 }, 'some.unknown-model')).toBe(0);
  });

  it('the longest matching key wins', () => {
    const table = { claude: { inputPerMTok: 1, outputPerMTok: 1 }, 'claude-haiku': { inputPerMTok: 2, outputPerMTok: 2 } };
    expect(priceFor('x.claude-haiku-4', table)).toEqual(table['claude-haiku']);
  });
});

describe('parsePriceTable', () => {
  it('is the built-in table for nothing, for garbage and for the wrong shape', () => {
    expect(parsePriceTable(undefined)).toEqual(DEFAULT_PRICES);
    expect(parsePriceTable('')).toEqual(DEFAULT_PRICES);
    expect(parsePriceTable('not json')).toEqual(DEFAULT_PRICES);
    expect(parsePriceTable('[1,2]')).toEqual(DEFAULT_PRICES);
    expect(parsePriceTable('null')).toEqual(DEFAULT_PRICES);
  });

  it('overrides a key and adds a new one, keeping the rest', () => {
    const t = parsePriceTable(JSON.stringify({ 'claude-haiku-4-5': { inputPerMTok: 3, outputPerMTok: 9 }, 'new-model': { inputPerMTok: 1, outputPerMTok: 2 } }));
    expect(t['claude-haiku-4-5']).toEqual({ inputPerMTok: 3, outputPerMTok: 9 });
    expect(t['new-model']).toEqual({ inputPerMTok: 1, outputPerMTok: 2 });
    expect(t['titan-embed-text-v2']).toEqual(DEFAULT_PRICES['titan-embed-text-v2']);
  });

  it('skips a malformed entry and keeps the good ones', () => {
    const t = parsePriceTable(
      JSON.stringify({ bad: { inputPerMTok: 'x', outputPerMTok: 1 }, neg: { inputPerMTok: -1, outputPerMTok: 1 }, ok: { inputPerMTok: 1, outputPerMTok: 1 } }),
    );
    expect(t['bad']).toBeUndefined();
    expect(t['neg']).toBeUndefined();
    expect(t['ok']).toEqual({ inputPerMTok: 1, outputPerMTok: 1 });
  });
});

describe('usageFromResult', () => {
  it('reads accumulatedUsage and cycleCount from a Strands result', () => {
    const result = { metrics: { cycleCount: 4, accumulatedUsage: { inputTokens: 1200, outputTokens: 300, totalTokens: 1500 } } };
    expect(usageFromResult(result)).toEqual({ inputTokens: 1200, outputTokens: 300, cycleCount: 4 });
  });

  it.each([undefined, null, 'x', 5, {}, { metrics: null }, { metrics: {} }, { metrics: { accumulatedUsage: 'x' } }])(
    'is zero for %j instead of throwing, so a provider that reports nothing cannot fail a run',
    (result) => {
      expect(usageFromResult(result)).toMatchObject({ inputTokens: 0, outputTokens: 0 });
    },
  );

  it('ignores a negative, fractional or non-numeric count', () => {
    const result = { metrics: { cycleCount: -1, accumulatedUsage: { inputTokens: -5, outputTokens: 7.9 } } };
    expect(usageFromResult(result)).toEqual({ inputTokens: 0, outputTokens: 7, cycleCount: 0 });
  });

  it('estimateTokens is about four characters a token', () => {
    expect(estimateTokens('abcdefgh')).toBe(2);
    expect(estimateTokens('')).toBe(0);
  });
});

describe('disposable email domains', () => {
  it('blocks a known disposable domain and its subdomains, in any case', () => {
    expect(isBlockedEmailDomain('a@mailinator.com')).toBe(true);
    expect(isBlockedEmailDomain('A@MAILINATOR.COM')).toBe(true);
    expect(isBlockedEmailDomain('a@x.mailinator.com')).toBe(true);
  });

  it('uses a vendored maintained list (CC0), not a hand list: thousands of domains, still blocking the long-standing ones', () => {
    expect(DISPOSABLE_EMAIL_DOMAINS.length).toBeGreaterThan(5000);
    for (const d of ['mailinator.com', 'yopmail.com', 'guerrillamail.com', 'sharklasers.com', 'temp-mail.org']) {
      expect(isBlockedEmailDomain(`someone@${d}`)).toBe(true);
    }
  });

  it('the vendored list never contains a mainstream provider a real customer uses', () => {
    for (const d of ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com', 'fastmail.com', 'live.com', 'landfalls.ai']) {
      expect(isBlockedEmailDomain(`someone@${d}`)).toBe(false);
    }
  });

  it('does not block an ordinary domain, or one that merely ends with the same letters', () => {
    expect(isBlockedEmailDomain('a@gmail.com')).toBe(false);
    // Matching is on whole labels: a domain that only ENDS with a listed one's letters is not blocked.
    expect(isBlockedEmailDomain('a@qqqmailinator.com')).toBe(false);
    expect(isBlockedEmailDomain('a@landfalls.ai')).toBe(false);
  });

  it('blocks an operator-supplied domain', () => {
    expect(isBlockedEmailDomain('a@spam.example')).toBe(false);
    expect(isBlockedEmailDomain('a@spam.example', ['spam.example'])).toBe(true);
  });

  it('is false for something that is not an address', () => {
    expect(isBlockedEmailDomain('nobody')).toBe(false);
    expect(isBlockedEmailDomain('@mailinator.com')).toBe(false);
    expect(emailDomain('a@b.co')).toBe('b.co');
    expect(emailDomain('a@')).toBeNull();
  });
});
