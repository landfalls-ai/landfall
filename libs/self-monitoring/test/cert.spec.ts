// cert.spec.ts — hardening pass (issue #167, FR-009): fetchCertificate now
// goes through tracedFetch instead of the global fetch directly. Mocking the
// global fetch (which tracedFetch calls internally) proves the conversion is
// transparent to callers — same options survive, same streaming-body handling.
import { fetchCertificate, CERT_TIMEOUT_MS, CERT_MAX_BYTES } from '../src/cert';

function mockResponse(status: number, ok: boolean, pem?: string) {
  return {
    ok,
    status,
    body: pem
      ? new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(pem));
            controller.close();
          },
        })
      : null,
  };
}

describe('fetchCertificate — tracedFetch conversion', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('fetches the given URL with the bounded timeout and redirect:error options, and returns the body', async () => {
    const pem = '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----';
    const mockFetch = jest.fn().mockResolvedValue(mockResponse(200, true, pem));
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const result = await fetchCertificate('https://sns.us-east-1.amazonaws.com/cert.pem');

    expect(result).toBe(pem);
    expect(mockFetch).toHaveBeenCalledWith(
      'https://sns.us-east-1.amazonaws.com/cert.pem',
      expect.objectContaining({ redirect: 'error' }),
    );
    const callOptions = mockFetch.mock.calls[0][1] as RequestInit;
    expect(callOptions.signal).toBeInstanceOf(AbortSignal);
  });

  it('propagates a non-ok response as an error', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(mockResponse(503, false)) as unknown as typeof fetch;

    await expect(
      fetchCertificate('https://sns.us-east-1.amazonaws.com/cert.pem'),
    ).rejects.toThrow(/503/);
  });

  it('has bounded timeout/size constants unchanged by the tracedFetch conversion', () => {
    expect(CERT_TIMEOUT_MS).toBe(3_000);
    expect(CERT_MAX_BYTES).toBe(16 * 1024);
  });
});
