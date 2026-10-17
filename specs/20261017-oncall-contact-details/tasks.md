# Tasks: On-Call Contact Details

**Input**: spec.md and plan.md. The plan's **Senior design review** table (M1 to M7, S1 to S8) is binding.
**Tests**: required.

## Backend

- [ ] T001 Add `libphonenumber-js` to `apps/core-api/package.json` and `libs/contracts/package.json`, then reinstall. Create `libs/contracts/src/dto/member-contact.ts`:
  - phone: a leading `+` required, `isValidPhoneNumber` from `libphonenumber-js/min`, normalised to E.164;
  - IANA zone: reuse the native on-call validator;
  - order: unique values from `slack | email | phone`;
  - optional second email.
  - Messages never echo the input.
  - Tests.
- [ ] T002 Migration `0081_member_contact_details` and the Prisma model per S8, then `db:generate`.
- [ ] T003 `apps/core-api/src/member-contact/`:
  - `MemberContactService`: get self, upsert self, skip self; `contactStatus` (admin, states only); get one (admin, audited `member.contact.viewed`); `eraseForMembership(tx, tenantId, userId)`; `resolveContactForResponder(tenantId, responder)`. Every read joins active memberships.
  - Controllers: self routes keyed by the resolved user id (M6), and admin routes with `@RequirePermission('admin', …)`.
  - Upserts audited as `member.contact.updated`, with metadata `{changed: [...]}`.
  - Module wired in `app.module`.
  - Unit tests, including another org's 404, a non-member's 403 and a member reading someone else.
- [ ] T004 `scim.service.ts` deprovision: call `eraseForMembership` inside the same transaction, before the status update (M1). Test it.
- [ ] T005 `libs/oncall/src/paging.ts` and types: an optional `contact` input on `responderChannel` and `buildPagingNotification`. Walk the order, append the missing deliverable methods (S4), skip phone with a note. A deep-equality test proves output is unchanged with no contact (M3).
- [ ] T006 The three send sites call `resolveContactForResponder` and pass `contact`:
  - `OnCallService.pageResponders`;
  - `sendEscalationPage`;
  - the catch-up handoff brief.
  - Each adds `contactChoice` (kinds only) to the `comms.drafted` extra (M4).
  - A structural test asserts that the `oncall.resolved` and `comms.drafted` payloads carry no phone, time zone or order (S7).
- [ ] T007 The invitation accept response gains `organizationSlug` (S1). Update the contracts and the test.
- [ ] T008 `apps/core-api/test/integration/member-contact.integration-spec.ts`:
  - self save and read;
  - prompt state;
  - admin status and an audited reveal;
  - a non-admin refused;
  - cross-org isolation;
  - SCIM deprovision erases, and reactivation shows the member unconfigured;
  - a page to a native responder with order `email` goes by email even when Slack is reachable, and `contactChoice` is recorded.

## Frontend

- [ ] T009 `libs/org-ui/src/api/contact.ts`, with Edge proxy allow-list rows (S2).
- [ ] T010 `ContactSettings` in `libs/org-ui/src/features/settings/` and a `contact` tab in YourSettingsPage, with the tab unions in `host.ts` and `apps/edge/src/panel/ui/navigation.ts`. Copy:
  - who sees what: "Only you and your organization's admins can see your phone number";
  - that a second email is used like the account email.
- [ ] T011 `ContactPrompt` banner (M7): mounted in the web shell and in the Edge org-pages branch; never shown to guests or agent sessions; one request per organization per session; session-local dismissal.
- [ ] T012 The AcceptInvite contact step (S1), between the password step and the welcome card. Save or "Not now" (skip).
- [ ] T013 On-call warnings (M5): a `useContactStatus` hook (admin only) with per-name badges in LayersEditor, PoliciesPanel targets and the timeline, plus an admin click-to-reveal (S5).
- [ ] T014 The war-room page-draft renderer shows the `contactChoice` note (M4).
- [ ] T015 Docs: `Administration.tsx` (Your settings tabs) and the `NativeOnCall.tsx` text (N6).

## Ship

- [ ] T016 `nx affected` lint, typecheck and test (with submodules), the integration spec run alone, and the core-api build lists `libphonenumber-js`.
- [ ] T017 Screenshots: the invitation step, the Contact settings tab, the reminder banner, and the warnings in the layer editor. `verification.md`.
- [ ] T018 PR, merge when green, confirm the deploy.
