// postmortems.ts: the query of `GET /o/:slug/postmortems` (specs/20260911-153730-org-signin-dashboard,
// research.md R5a; narrowed in the follow-up to specs/20261018-ui-overhaul review of phase 3).
import type { z } from 'zod';
import { ListIncidentsQuerySchema } from './incidents';

/**
 * The org-wide postmortems list pages the way the incident list does (the same
 * `limit` bounds and opaque `cursor`), but it has no Open / Closed view and no
 * search: every row is a draft postmortem. It takes the incident schema's two
 * paging fields, so they cannot drift apart. It is not strict: like every other
 * query schema here it strips unknown keys, so an old caller that still sends
 * `status` or `q` gets the list back instead of a 400.
 */
export const ListPostmortemsQuerySchema = ListIncidentsQuerySchema.pick({ limit: true, cursor: true });
export type ListPostmortemsQuery = z.infer<typeof ListPostmortemsQuerySchema>;
