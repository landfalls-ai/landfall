import { HttpException } from '@nestjs/common';

/**
 * SCIM 2.0 (RFC 7643 / 7644) schema URNs and shared JSON shapes used by the
 * inbound provisioning adapter. Per research.md §4 this is a thin, hand-rolled
 * adapter (no third-party SCIM server library) covering the subset of the
 * protocol the contract (`contracts/scim.md`) requires.
 */

export const SCIM_USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
export const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';
export const SCIM_LIST_RESPONSE_SCHEMA =
  'urn:ietf:params:scim:api:messages:2.0:ListResponse';
export const SCIM_PATCH_OP_SCHEMA =
  'urn:ietf:params:scim:api:messages:2.0:PatchOp';
export const SCIM_ERROR_SCHEMA =
  'urn:ietf:params:scim:api:messages:2.0:Error';
export const SCIM_SERVICE_PROVIDER_CONFIG_SCHEMA =
  'urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig';

/** A SCIM multi-valued email attribute. */
export interface ScimEmail {
  value: string;
  primary?: boolean;
  type?: string;
}

/** A SCIM group reference as it appears on a User or in a Group resource. */
export interface ScimGroupRef {
  value?: string;
  display?: string;
  displayName?: string;
}

/** Inbound `POST/PUT /Users` payload (loosely typed — IdPs vary). */
export interface ScimUserPayload {
  schemas?: string[];
  userName?: string;
  externalId?: string;
  active?: boolean;
  emails?: ScimEmail[];
  groups?: ScimGroupRef[];
  name?: { givenName?: string; familyName?: string; formatted?: string };
  displayName?: string;
}

/** A single operation inside a SCIM PATCH request. */
export interface ScimPatchOperation {
  op: string;
  path?: string;
  value?: unknown;
}

/** Inbound `PATCH /Users/:id` PatchOp payload. */
export interface ScimPatchOp {
  schemas?: string[];
  Operations?: ScimPatchOperation[];
}

/** Inbound `POST/PATCH /Groups` payload. */
export interface ScimGroupPayload {
  schemas?: string[];
  displayName?: string;
  externalId?: string;
  members?: ScimGroupRef[];
}

/** A SCIM User resource returned to the caller. */
export interface ScimUserResource {
  schemas: string[];
  id: string;
  userName: string;
  active: boolean;
  emails: ScimEmail[];
  groups: Array<{ value: string; display: string }>;
  meta: { resourceType: 'User'; location: string };
}

/** A SCIM ListResponse envelope. */
export interface ScimListResponse<T> {
  schemas: string[];
  totalResults: number;
  itemsPerPage: number;
  startIndex: number;
  Resources: T[];
}

/**
 * Builds a SCIM error as a NestJS {@link HttpException}. The response body is
 * the RFC 7644 §3.12 error object (`urn:ietf:params:scim:api:messages:2.0:Error`)
 * and the HTTP status matches `status`.
 */
export function scimError(
  status: number,
  detail: string,
  scimType?: string,
): HttpException {
  const body: Record<string, unknown> = {
    schemas: [SCIM_ERROR_SCHEMA],
    detail,
    status: String(status),
  };
  if (scimType) {
    body['scimType'] = scimType;
  }
  return new HttpException(body, status);
}

/** Coerces a SCIM boolean-ish value (`true`, `"true"`, `"False"`, …) to a boolean. */
export function coerceScimBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') {
      return true;
    }
    if (normalized === 'false') {
      return false;
    }
  }
  return undefined;
}

/** Extracts the primary (or first) email address from a SCIM user payload. */
export function extractEmail(payload: ScimUserPayload): string | undefined {
  if (typeof payload.userName === 'string' && payload.userName.includes('@')) {
    return payload.userName.trim();
  }
  const emails = payload.emails ?? [];
  const primary = emails.find((e) => e.primary && typeof e.value === 'string');
  const first = emails.find((e) => typeof e.value === 'string');
  const chosen = primary ?? first;
  if (chosen) {
    return chosen.value.trim();
  }
  if (typeof payload.userName === 'string' && payload.userName.length > 0) {
    return payload.userName.trim();
  }
  return undefined;
}

/**
 * Parses a simple SCIM `eq` filter such as `userName eq "user@example.com"`,
 * returning the attribute and its target value. Only the single-clause `eq`
 * form the contract requires is supported.
 */
export function parseEqFilter(
  filter: string,
): { attribute: string; value: string } | undefined {
  const match = /^\s*(\w+)\s+eq\s+"(.*)"\s*$/i.exec(filter);
  if (!match) {
    return undefined;
  }
  return { attribute: match[1], value: match[2] };
}

/** RFC 4122 UUID (any version), case-insensitive. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when `id` is a well-formed UUID (used to fail SCIM lookups fast). */
export function isUuid(id: string): boolean {
  return UUID_RE.test(id);
}
