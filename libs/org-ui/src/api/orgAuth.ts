// orgAuth.ts — the organization's sign-in methods, as the Security panel
// reads them (moved out of the web's `orgSignin.ts`, which stays web-only for
// its session-switching half; specs/20260914-090029-edge-desktop-parity P3a).
// Types mirror `libs/contracts/src/dto/tenant-idp.ts` the way the web's did.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export type OrgAuthMethodView =
  | { kind: 'password' }
  | { kind: 'sso'; startUrl: string }
  | { kind: 'keycloak'; startUrl: string };

export interface OrgAuthMethodsView {
  /** Whether this deployment mounts customer federation (`TENANT_IDP_ENABLED`). */
  federationAvailable?: boolean;
  /** Empty ⇒ sign-in is unavailable for this organization (FR-003). */
  methods: OrgAuthMethodView[];
}

export async function getOrgAuthMethods(slug: string): Promise<OrgAuthMethodsView> {
  return fetchJson(`${orgPath(slug)}/auth/methods`);
}
