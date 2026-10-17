# Implementation Plan: On-Call Contact Details at Onboarding

**Branch**: `feat/oncall-contact-details` | **Date**: 2026-10-17 | **Spec**: [spec.md](./spec.md)

## Summary

The feature adds:
- a tenant-scoped, FORCE-RLS `member_contact_details` table (migration `0081`), one row per membership, which cascades with the membership and is erased when the membership leaves `active`;
- self-scoped routes `GET`/`PUT /o/:slug/me/contact` and `POST /o/:slug/me/contact/skip`;
- admin routes `GET /o/:slug/members/contact-status` (reasons only) and `GET /o/:slug/members/:userId/contact` (values, audited);
- phone validation and E.164 normalisation with **`libphonenumber-js`**, adopted (R2), in a shared zod refinement in `libs/contracts`.

The prompt is driven by one server-side fact, `configured`/`skipped`, read by a shell-level prompt in the web app. That covers every join path (invite, owner, SCIM, SSO) without hooking each one. The invitation page also gets an inline step after its password step.

There is a Contact tab in Your settings, mirrored in the desktop app.

The native on-call service extends `memberIssues` with `no-contact` and `phone-first-no-phone`, which the schedule view, the layer editor and the policy editor render.

Paging honours the saved order in `pagingChannelOf`/`responderChannel`. Contact is resolved at send time server-side, so values never enter timeline events.

## Technical Context

**Language/Version**: TypeScript 5, Node 20, React 18
**New dependency**: `libphonenumber-js` (MIT; Google's libphonenumber metadata, small "min" build). Declared in `apps/core-api/package.json`, `libs/contracts` and `apps/web` as needed. Verify that the core-api dist package.json lists it.
**Storage**: migration `0081_member_contact_details` with `ON DELETE CASCADE` from `memberships`, FORCE RLS, the `tenant_isolation` policy and grants to `landfall_app`.
**Testing**: Jest unit tests (contracts validation, the channel-order fold, the service and controllers), Testcontainers integration (prompt state, privacy, erasure on deprovision, cross-org isolation), and org-ui render tests.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | `libphonenumber-js` is adopted for phone parsing (R2). There is no new delivery plumbing, and SMS is deferred until a provider decision is made. |
| II. Security & tenant isolation | PASS | New table with FORCE RLS, read only through `withTenant` plus an explicit tenant filter. Self routes never take a user id. The admin value route is admin-only and audited. `/members` is unchanged, with no phone or email. Values never enter timeline events, agent context, analytics or logs (FR-006); there is a structural test. |
| III. Stateless & N-up safe | PASS | No background state. Erasure happens in the same transaction as the membership status change (SCIM deprovision, removal), with a cascade backstop. |
| IV. Event-sourced truth | PASS | Contact data is personal configuration, not incident state. Changes are audited (`member.contact.updated`, `member.contact.viewed`) without values. The page records name the channel kind only. |
| V. Suggest only, one approval | PASS | No new outbound path. Paging order changes which existing channel a page uses, inside the same comms gate. |
| VI. Monorepo | PASS | `libs/contracts`, `libs/oncall`, `apps/core-api/src/member-contact` (new module), `libs/org-ui`, `apps/web`, `apps/edge`. |
| VII. Test-backed | PASS (planned) | Privacy is asserted structurally (no value in events or analytics), and erasure is covered by an integration test. |

## Project Structure

```text
libs/contracts/src/dto/member-contact.ts       zod: phone refinement (libphonenumber-js), IANA zone, order, emails
libs/persistence/prisma (schema + 0081 migration)
apps/core-api/src/member-contact/              module, service, controllers (self + admin), erasure hook used by SCIM/removal paths
apps/core-api/src/scim/scim.service.ts         call erase in the deprovision/suspend transaction
apps/core-api/src/organizations/*               call erase where a membership is removed or suspended
apps/core-api/src/native-oncall/native-oncall.service.ts   memberIssues reasons += no-contact, phone-first-no-phone
libs/oncall/src/paging.ts (+ types)             contact-ordered channel choice; phone recorded as unsupported
apps/core-api/src/oncall/oncall.service.ts + native-oncall-provider/data   attach contact at send time, not in events
libs/org-ui/src/api/contact.ts, features/settings/ContactSettings.tsx, YourSettingsPage tab, host.ts union
libs/org-ui/src/features/contact/ContactPrompt.tsx (modal step + reminder banner) mounted in apps/web shell
apps/web/src/pages/AcceptInvite.tsx            contact step after password step
libs/org-ui/src/features/oncall/*               warnings from memberIssues
apps/edge: navigation.ts tab union, proxy-allowlist rows
apps/docs: Your settings / on-call guide text
```

## Research (decisions)

- **R1 Storage.** A separate table, not columns. `User` is global, and `Membership` is read widely and rewritten by every SCIM update. A separate table isolates personal data and gives cascade erasure.
- **R2 Phone parsing.** `libphonenumber-js`, the standard JS port of Google's libphonenumber metadata. A hand-written regex cannot validate national numbering plans.
- **R3 Prompt hook.** A shell-level check on `GET /o/:slug/me/contact` (`configured`, `skipped`) catches SCIM and SSO members who never see the invitation page. The invitation page shows the step inline as a better first experience.
- **R4 Reachability flag.** Every member has an account email, so a "no method" flag would never fire. The useful warning is "has not set contact details" (`no-contact`) or "prefers phone but has none" (`phone-first-no-phone`).
- **R5 Paging order.** Walk the saved order. Slack is used if reachable, email uses the account email then the second email, and phone is skipped with a recorded reason. With no saved row, use today's order (byte-identical).
- **R6 Erasure.** Erase in the same transaction as the status change. Deleting the row is the erasure; there is no soft delete.

## Senior design review

Run 2026-10-17 by a more capable model than the plan's author, read-only. It produced 7 MUST-FIX, 8 SHOULD-FIX and 7 NOTE findings. **This table is binding and overrides the text above where they conflict.**

| # | Binding resolution |
|---|---|
| M1 | **One exit path exists: SCIM deprovision** (`scim.service.ts:396-408`; `deleteUser` funnels into it). Nothing writes `suspended`, and memberships are never deleted. `MemberContactService.eraseForMembership(tx, tenantId, userId)` is called inside that `withTenant` transaction before the status update. It is the hook for any future removal route. Every read joins `memberships.status = 'active'`, so a surviving row is invisible. Reactivation needs no hook, because the row is already gone. The FK cascade is documentation only. |
| M2 | **Option (a).** Phone, time zone and order never appear in timeline events, agent context, analytics or logs. The second email is an address of the same class as the account email: when it is used for delivery, it appears in `comms.drafted` exactly as the account email does today. The prompt copy says so. Contact fields are never added to `OnCallResponder`. |
| M3 | `paging.ts` stays pure. `buildPagingNotification`/`responderChannel` take an optional `contact?: {order, secondEmail?, hasPhone}`. When it is absent, the existing path runs unchanged; a deep-equality test proves this against current fixtures. The server helper `resolveContactForResponder(tenantId, responder)` returns `undefined` unless `responderId` is an active member of the tenant. It is called at three send sites: `OnCallService.pageResponders`, `sendEscalationPage`, and the catch-up handoff brief. The saved order applies only to native and schedule-resolved responders, never matched by email. |
| M4 | The "phone not supported" record goes in the `comms.drafted` extra payload: `contactChoice: {preferred, used, note: 'phone-unsupported'}`, kinds only. The war-room renderer for `kind: 'page'` drafts prints the note (locate the file in warroom-ui). |
| M5 | `memberIssues` is **not** overloaded. A new admin-only `GET /o/:slug/members/contact-status` returns `{items: [{userId, state: 'configured' \| 'skipped' \| 'none', phoneFirstNoPhone}]}` with no values, in the new module's own controller with an admin guard. An org-ui hook (`enabled: isAdmin`) drives per-name warnings in LayersEditor, PoliciesPanel targets and the timeline labels. |
| M6 | Self routes key by the resolved `User.id` (`resolveUserId(sub, issuer) ?? sub`, the native-oncall controller pattern). Admin routes use `@RequirePermission('admin', {objectType: 'organization', param: 'slug'})`. |
| M7 | `<ContactPrompt slug>` is mounted inside `.shell`, gated on `useCurrentUser().available && !edgeScope`. The query key is `['contact', slug]` with `staleTime` ≥ 60s and no refetch on focus. A non-member gets a 403, which the hook swallows. **The shell shows a banner only, never a modal** (S3: existing members and demo seats are not interrupted). The full step lives in AcceptInvite. Banner dismissal is session-local. |
| S1 | The invitation accept response gains `organizationSlug`. The contact step goes between the password step and the welcome card in `apps/web/src/invitations/AcceptInvite.tsx`. |
| S2 | Edge: mount the banner in `apps/edge/src/panel/ui/App.tsx` in the org-pages branch. The tab unions in `libs/org-ui/src/host.ts`, `YourSettingsPage.tsx` and `apps/edge/src/panel/ui/navigation.ts` all gain `contact`. Proxy allow-list rows go in for every new `libs/org-ui/src/api/contact.ts` function. |
| S4 | Delivery order always appends the deliverable methods missing from the saved list, in today's order (slack, email), so nobody becomes unreachable. |
| S5 | Admin click-to-reveal of one person's details, on demand only (each reveal is an audited read). |
| S6 | `libphonenumber-js` is declared in `apps/core-api/package.json` and `libs/contracts/package.json`, imported from `libphonenumber-js/min`, and validated with `isValidPhoneNumber` with a leading `+` required; the stored value is `parsePhoneNumber(v).number`. Verify that the core-api dist package.json lists it. Time zone reuses the native on-call validator, and zones.ts provides the picker. |
| S7 | Validation messages never echo the input. Audit metadata carries field names only (`{changed: ['phone']}`). A structural test asserts that the `oncall.resolved` and `comms.drafted` payloads carry no phone, time zone or order. Any analytics event props are `{action}` only, in every copy of the canon. |
| S8 | Migration `0081_member_contact_details`: the 0080 RLS block, `membership_id` FK `ON DELETE CASCADE` with a unique constraint, and an index on `(tenant_id, user_id)`. |
| N3 | Time zone is stored for later quiet hours and shown to admins. Nothing reads it in this slice. |
| N6 | Docs: `apps/docs/src/pages/Administration.tsx` gains the Contact tab, and `NativeOnCall.tsx` gains the warning and paging-order text. |
