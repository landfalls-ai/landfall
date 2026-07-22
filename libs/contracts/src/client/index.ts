// @landfall/contracts — generated, typed API client (T092).
//
// `api-types.ts` is generated from specs/001-base-infrastructure/contracts/
// openapi.yaml by `openapi-typescript` (nx target `contracts:gen-client`).
// This module re-exports those types and adds a thin, dependency-free typed
// fetch helper + a small `createApiClient` factory. It uses the global
// `fetch` (Node >= 18 / browsers), so it stays framework-agnostic.

import type { components, paths } from './api-types';

// Re-export the raw generated shapes for consumers that want them directly.
export type { components, paths } from './api-types';
export type webhooks = import('./api-types').webhooks;
export type operations = import('./api-types').operations;

/** All response/DTO schemas defined in the OpenAPI `components.schemas`. */
export type Schemas = components['schemas'];

/** HTTP verbs the client supports (subset present in the OpenAPI document). */
export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Union of path templates that define the given HTTP method. */
export type PathsForMethod<M extends HttpMethod> = {
  [P in keyof paths]: M extends keyof paths[P] ? P : never;
}[keyof paths];

type OperationOf<P extends keyof paths, M extends HttpMethod> = M extends keyof paths[P]
  ? paths[P][M]
  : never;

/** Extract the `application/json` shape out of a request/response media object. */
type JsonContent<T> = T extends { content: { 'application/json': infer B } } ? B : never;

/** JSON request-body type for an operation (`never` when it takes no body). */
export type RequestBodyOf<P extends keyof paths, M extends HttpMethod> = OperationOf<
  P,
  M
> extends { requestBody?: infer RB }
  ? JsonContent<NonNullable<RB>>
  : never;

type ResponsesOf<P extends keyof paths, M extends HttpMethod> = OperationOf<P, M> extends {
  responses: infer R;
}
  ? R
  : never;

type SuccessStatus = 200 | 201 | 202 | 204;

/** JSON body of any 2xx response for an operation (`never` for empty bodies). */
export type ResponseBodyOf<P extends keyof paths, M extends HttpMethod> = {
  [S in Extract<keyof ResponsesOf<P, M>, SuccessStatus>]: JsonContent<ResponsesOf<P, M>[S]>;
}[Extract<keyof ResponsesOf<P, M>, SuccessStatus>];

/** Thrown when the API responds with a non-2xx status. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`API request failed with status ${status}`);
    this.name = 'ApiError';
  }
}

/** Loosely-typed init for {@link typedFetch}; mirrors the global `fetch` options. */
export interface TypedFetchOptions {
  method?: HttpMethod;
  body?: unknown;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

function appendQuery(url: string, query?: TypedFetchOptions['query']): string {
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url;
}

/**
 * Minimal typed fetch wrapper. `T` is the expected (already-typed) response
 * body — pass `ResponseBodyOf<path, method>` for full end-to-end typing, or
 * omit it for `unknown`. Throws {@link ApiError} on non-2xx responses.
 */
export async function typedFetch<T = unknown>(
  url: string,
  options: TypedFetchOptions = {},
): Promise<T> {
  const { method = 'get', body, headers = {}, query, signal, fetchImpl } = options;
  const doFetch = fetchImpl ?? fetch;

  const requestHeaders: Record<string, string> = { ...headers };
  const init: Parameters<typeof fetch>[1] = { method: method.toUpperCase(), signal };
  if (body !== undefined) {
    requestHeaders['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  init.headers = requestHeaders;

  const res = await doFetch(appendQuery(url, query), init);
  if (!res.ok) {
    throw new ApiError(res.status, await res.text().catch(() => ''));
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? (JSON.parse(text) as T) : (undefined as T));
}

/** Path/query parameters accepted by the client's request methods. */
export interface RequestParams {
  path?: Record<string, string | number>;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/**
 * A tiny, fully-typed client over the OpenAPI contract.
 *
 * @param baseUrl  API origin (e.g. `https://landfall.app/api`).
 * @param getToken Optional bearer-token supplier; awaited per request and, when
 *                 it yields a value, sent as `Authorization: Bearer <token>`.
 */
export function createApiClient(
  baseUrl: string,
  getToken?: () => string | undefined | Promise<string | undefined>,
  fetchImpl: typeof fetch = fetch,
) {
  const base = baseUrl.replace(/\/+$/, '');

  function buildUrl(path: string, pathParams?: RequestParams['path']): string {
    let resolved = path;
    if (pathParams) {
      for (const [key, value] of Object.entries(pathParams)) {
        resolved = resolved.replace(`{${key}}`, encodeURIComponent(String(value)));
      }
    }
    return `${base}${resolved}`;
  }

  async function authHeaders(): Promise<Record<string, string>> {
    const token = getToken ? await getToken() : undefined;
    return token ? { authorization: `Bearer ${token}` } : {};
  }

  async function request<T>(
    method: HttpMethod,
    path: string,
    params: RequestParams = {},
    body?: unknown,
  ): Promise<T> {
    return typedFetch<T>(buildUrl(path, params.path), {
      method,
      body,
      query: params.query,
      signal: params.signal,
      headers: { ...(await authHeaders()), ...params.headers },
      fetchImpl,
    });
  }

  return {
    /** Issue a typed `GET` against a path template from the contract. */
    get<P extends PathsForMethod<'get'>>(
      path: P,
      params?: RequestParams,
    ): Promise<ResponseBodyOf<P, 'get'>> {
      return request<ResponseBodyOf<P, 'get'>>('get', path as string, params);
    },
    /** Issue a typed `POST` with a typed JSON body. */
    post<P extends PathsForMethod<'post'>>(
      path: P,
      body?: RequestBodyOf<P, 'post'>,
      params?: RequestParams,
    ): Promise<ResponseBodyOf<P, 'post'>> {
      return request<ResponseBodyOf<P, 'post'>>('post', path as string, params, body);
    },
    /** Issue a typed `PUT` with a typed JSON body. */
    put<P extends PathsForMethod<'put'>>(
      path: P,
      body?: RequestBodyOf<P, 'put'>,
      params?: RequestParams,
    ): Promise<ResponseBodyOf<P, 'put'>> {
      return request<ResponseBodyOf<P, 'put'>>('put', path as string, params, body);
    },
    /** Issue a typed `PATCH` with a typed JSON body. */
    patch<P extends PathsForMethod<'patch'>>(
      path: P,
      body?: RequestBodyOf<P, 'patch'>,
      params?: RequestParams,
    ): Promise<ResponseBodyOf<P, 'patch'>> {
      return request<ResponseBodyOf<P, 'patch'>>('patch', path as string, params, body);
    },
    /** Issue a typed `DELETE`. */
    delete<P extends PathsForMethod<'delete'>>(
      path: P,
      params?: RequestParams,
    ): Promise<ResponseBodyOf<P, 'delete'>> {
      return request<ResponseBodyOf<P, 'delete'>>('delete', path as string, params);
    },
  };
}

/** The shape returned by {@link createApiClient}. */
export type ApiClient = ReturnType<typeof createApiClient>;
