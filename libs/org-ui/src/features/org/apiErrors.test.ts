import { humanizeApiError } from './apiErrors';

describe('humanizeApiError: a bare status from the edge', () => {
  it('says busy for a 429, not "Request failed (429)"', () => {
    expect(humanizeApiError(new Error('Request failed (429)'), 'fallback')).toBe(
      'Landfall is busy right now. This will load again in a moment.',
    );
  });

  it.each([502, 503, 504])('says briefly unavailable for a %i', (status) => {
    expect(humanizeApiError(new Error(`Request failed (${status})`), 'fallback')).toBe(
      'Landfall is briefly unavailable. This will load again in a moment.',
    );
  });

  it('leaves other messages alone', () => {
    expect(humanizeApiError(new Error('Request failed (500)'), 'fallback')).toBe('Request failed (500)');
    expect(humanizeApiError(new Error('Failed to fetch'), 'fallback')).toMatch(/Couldn't reach the server/);
  });
});
