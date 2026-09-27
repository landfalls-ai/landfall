import { isRefreshRefusal } from './refreshRefusal';

describe('isRefreshRefusal', () => {
  it.each([400, 401, 403])('%i ends the session', (status) => {
    expect(isRefreshRefusal(status)).toBe(true);
  });

  it.each([429, 500, 502, 503, 504])('%i keeps the tokens (a blip, not a refusal)', (status) => {
    expect(isRefreshRefusal(status)).toBe(false);
  });
});
