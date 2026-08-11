// cli-refresh-token.spec.ts — feature 104, T005.
import { CLI_REFRESH_TOKEN_PREFIX, generateRefreshToken, hashRefreshToken } from './cli-refresh-token';

describe('cli-refresh-token', () => {
  it('generates a prefixed, high-entropy token', () => {
    const token = generateRefreshToken();
    expect(token.startsWith(CLI_REFRESH_TOKEN_PREFIX)).toBe(true);
    expect(token.length).toBeGreaterThan(CLI_REFRESH_TOKEN_PREFIX.length + 32);
  });

  it('two calls produce different raw tokens', () => {
    expect(generateRefreshToken()).not.toBe(generateRefreshToken());
  });

  it('hashing is deterministic', () => {
    const token = generateRefreshToken();
    expect(hashRefreshToken(token)).toBe(hashRefreshToken(token));
  });

  it('different tokens hash differently', () => {
    expect(hashRefreshToken(generateRefreshToken())).not.toBe(hashRefreshToken(generateRefreshToken()));
  });

  it('the hash is never the raw token itself', () => {
    const token = generateRefreshToken();
    expect(hashRefreshToken(token)).not.toBe(token);
  });
});
