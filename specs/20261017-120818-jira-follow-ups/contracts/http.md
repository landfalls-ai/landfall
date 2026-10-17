# Contract: HTTP routes

All routes sit under `/o/:slug/incidents/:incidentId/follow-ups`. Guards are `SessionAuthGuard` and `PoliciesGuard`, with `member` permission, and a 404 for another organization's incident. Write routes take `expectedSeq?` only where existing incident write routes do; otherwise conflicts are retried server-side.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `` | | `{followUps: FollowUpView[], candidates: Candidate[], jira: {connected: boolean, writeEnabled: boolean, projectKey?: string}, pushAllowed: boolean, pushBlockedReason?: 'not-connected'\|'write-disabled'\|'practice-room'}` |
| POST | `` | `{description, ownerUserId?, source?: {kind, ref}}` | `FollowUpView` (201) |
| PATCH | `/:followUpId` | `{description?, ownerUserId?, status?}` (at least one) | `FollowUpView` |
| POST | `/candidates/:candidateKey/dismiss` | | 204 |
| POST | `/:followUpId/jira` | | `{status: 'linked', issueKey, issueUrl}`, `{status: 'in-progress'}` (202), or 409 `{reason: 'already-linked'\|'push-not-allowed'}` or 502 `{reason}` on a Jira failure |

Validation:
- `description` is trimmed, 1 to 2000 characters, with control characters stripped.
- The owner is resolved server-side to a display name. An `ownerUserId` that is not a member of the organization is a 400.

`GET` writes nothing. It reports an unfinished push as `in-progress`. Reconciliation runs at push time and in the sync tick (review finding 11).

The push route is throttled to 10 per minute (`@Throttle`). The UI api functions live in `libs/org-ui/src/api/followUps.ts`, plus `listMembers` for `GET /o/:slug/members`, and each has an Edge proxy allow-list row.

## Integration (existing generic surface)

The integration id `jira` appears in the existing integrations list, wizard and verify routes. No new integration routes are added.
