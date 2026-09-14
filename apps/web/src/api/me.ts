// One source for `/me` (specs/20260914-090029-edge-desktop-parity, P3e):
// `libs/warroom-ui/src/api/me.ts`. This module re-exports it so every
// `from '../api/me'` / `from '../api'` in this app resolves unchanged.
export {
  ADMIN_ROLES,
  MY_ORGANIZATIONS_KEY,
  getMe,
  getMyOrganizations,
  isAdminRole,
  updateProfile,
  type MeProfile,
  type MyOrganization,
  type UpdateProfileInput,
} from '@landfall/warroom-ui/src/api/me';
