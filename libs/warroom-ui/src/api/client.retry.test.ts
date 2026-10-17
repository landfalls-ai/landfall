// client.retry.test.ts — a GET the edge refused for rate is sent again.
//
// The edge allows 60 requests per 10 s per address, and opening a war room is
// about forty GETs in a few seconds. With two browsers and two agents on one
// address, the tail of a room load was refused; the refusal carries no CORS
// headers, so the page saw "Failed to fetch" and an artifact card stayed
// broken. Found recording the demo on app.landfalls.ai, 2026-09-29.
import { __resetWarRoomHostForTests, configureWarRoomUi } from '../host';
import { __resetRetryBudgetForTests, fetchJson, fetchVoid, spendRetry } from './client';
import { fetchArtifactBlob } from './warroom';

const ROUTES = {
  org: (s: string) => `/o/${s}`,
  warroom: (s: string, i: string) => `/o/${s}/incidents/${i}`,
  postmortem: (s: string, i: string) => `/o/${s}/incidents/${i}/postmortem`,
  comms: (s: string, i: string) => `/o/${s}/incidents/${i}/comms`,
  status: (s: string, i: string) => `/o/${s}/incidents/${i}/status`,
  context: (s: string, i: string) => `/o/${s}/incidents/${i}/context`,
};

const API = 'https://api.example.invalid';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/** What a page sees when the edge's 429 has no CORS headers. */
const unreadable = () => Promise.reject(new TypeError('Failed to fetch'));

describe('GET retry on a rate-limit refusal', () => {
  const realFetch = globalThis.fetch;
  let fetchSpy: jest.Mock;

  beforeEach(() => {
    __resetRetryBudgetForTests();
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    fetchSpy = jest.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    configureWarRoomUi({ apiBase: API, getAccessToken: () => 'tok', href: ROUTES });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    globalThis.fetch = realFetch;
    __resetWarRoomHostForTests();
  });

  it('sends a GET again after a readable 429 and returns the answer', async () => {
    fetchSpy.mockResolvedValueOnce(json({ message: 'slow down' }, 429)).mockResolvedValueOnce(json({ ok: 1 }));
    const pending = fetchJson<{ ok: number }>(`${API}/state`);
    await jest.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({ ok: 1 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('sends a GET again when the refusal could not be read at all', async () => {
    fetchSpy.mockImplementationOnce(unreadable).mockResolvedValueOnce(json({ ok: 2 }));
    const pending = fetchJson<{ ok: number }>(`${API}/state`);
    await jest.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({ ok: 2 });
  });

  it('waits at least as long as Retry-After says', async () => {
    fetchSpy.mockResolvedValueOnce(json({}, 429, { 'retry-after': '5' })).mockResolvedValueOnce(json({ ok: 3 }));
    const pending = fetchJson(`${API}/state`);
    await jest.advanceTimersByTimeAsync(4999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ ok: 3 });
  });

  it('keeps trying across the 10 s window, then reports the refusal', async () => {
    fetchSpy.mockImplementation(async () => json({ message: 'Too many requests' }, 429));
    const pending = fetchJson(`${API}/state`);
    const settled = expect(pending).rejects.toThrow('Too many requests');
    await jest.advanceTimersByTimeAsync(1000 + 3000 + 7000);
    await settled;
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('never repeats a write', async () => {
    fetchSpy.mockResolvedValue(json({ message: 'Too many requests' }, 429));
    await expect(fetchVoid(`${API}/steer`, { method: 'POST', body: { a: 1 } })).rejects.toThrow('Too many requests');
    fetchSpy.mockImplementation(unreadable);
    await expect(fetchJson(`${API}/steer`, { method: 'POST', body: { a: 1 } })).rejects.toThrow('Failed to fetch');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it.each([502, 503, 504])('sends a GET again after a %i (the app was not answering)', async (status) => {
    fetchSpy.mockResolvedValueOnce(json({ message: 'unavailable' }, status)).mockResolvedValueOnce(json({ ok: 4 }));
    const pending = fetchJson<{ ok: number }>(`${API}/state`);
    await jest.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({ ok: 4 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 500: the app failed on this request', async () => {
    fetchSpy.mockResolvedValue(json({ message: 'boom' }, 500));
    await expect(fetchJson(`${API}/state`)).rejects.toThrow('boom');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('never repeats a write after a 503', async () => {
    fetchSpy.mockResolvedValue(json({ message: 'unavailable' }, 503));
    await expect(fetchVoid(`${API}/steer`, { method: 'POST', body: { a: 1 } })).rejects.toThrow('unavailable');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('does not retry any other failure', async () => {
    fetchSpy.mockResolvedValue(json({ message: 'Not found' }, 404));
    await expect(fetchJson(`${API}/state`)).rejects.toThrow('Not found');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('an artifact card gets its bytes after a refused first try', async () => {
    fetchSpy.mockImplementationOnce(unreadable).mockResolvedValueOnce(new Response('# runbook', { status: 200 }));
    const pending = fetchArtifactBlob('/o/acme/incidents/i1/artifacts/a1/open');
    await jest.advanceTimersByTimeAsync(1000);
    await expect((await pending).text()).resolves.toBe('# runbook');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('the retry budget', () => {
  const realFetch = globalThis.fetch;
  let fetchSpy: jest.Mock;

  beforeEach(() => {
    __resetRetryBudgetForTests();
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    fetchSpy = jest.fn(async () => json({ message: 'Too many requests' }, 429));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    configureWarRoomUi({ apiBase: API, getAccessToken: () => 'tok', href: ROUTES });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    globalThis.fetch = realFetch;
    __resetRetryBudgetForTests();
  });

  it('caps retries across every request a page makes, so a refusal storm is not multiplied', async () => {
    const pending = Array.from({ length: 9 }, (_, i) => fetchJson(`${API}/poll/${i}`).catch((e: Error) => e.message));
    await jest.advanceTimersByTimeAsync(1000 + 3000 + 7000);
    const results = await Promise.all(pending);
    expect(results.every((r) => r === 'Too many requests')).toBe(true);
    // Nine first tries, and only eight retries in the whole window.
    expect(fetchSpy).toHaveBeenCalledTimes(9 + 8);
  });

  it('refills once the window has passed', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 8; i++) expect(spendRetry(t0 + i)).toBe(true);
    expect(spendRetry(t0 + 100)).toBe(false);
    expect(spendRetry(t0 + 10_000)).toBe(true);
  });
});
