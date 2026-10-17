# Verification: On-Call Contact Details

## What ran

| Check | Result |
|---|---|
| contracts / oncall / comms | 326, 255 and 116 passed. New: `member-contact.spec.ts` (6), `paging-contact.spec.ts` (10), `contact-choice.spec.ts` (4) |
| core-api full unit suite | 375 suites, 4059 tests passed |
| org-ui / web | 652 passed, plus 4 invitation-step tests |
| No-contact paging output | deep-equal to a fixture generated from the paging code before this feature (`libs/oncall/test/fixtures/paging-before-contact.json`) |
| Structural privacy test | no timeline payload carries a phone, time zone or contact-order value or field |
| `member-contact.integration-spec.ts` (Testcontainers, RLS as `landfall_app`), run alone | 6 of 6 |
| `nx build core-api` | `dist/apps/core-api/package.json` lists `"libphonenumber-js": "1.13.14"` |
| `nx affected` lint, typecheck and test | every project passed except `edge`. Its failures are environmental in this shared checkout: the `external/landfall-cli` submodule is checked out at another session's commit (8f4ecf2, not the pin a7c98a8), and the updater and bundle tests read a stale local Edge build. CI runs Edge with the pinned submodule. |
| Live local stack (screenshots in `screenshots/`) | reminder banner, Your settings → Contact, the invitation step, on-call layer badges with an admin reveal, and the phone error under the field |

## Defects found by the screenshots and fixed

- **Phone validation.** "+44 7700 900123" passed the browser check but failed the server's (libphonenumber treats that range as invalid), and the form showed only "Validation failed". The form now uses the server's validator, and server field issues show under their field.
- **Layer editor.** Actions were misaligned per row. The fix is a grid, and a first attempt lost to a later-loaded rule of the same specificity; it was fixed and re-shot.
- **Reminder banner.** It was cramped and could cover page actions. It is now single-line, the page gets extra bottom padding while it shows, and it is hidden on the Contact tab.
- **Contact form.** Up/Down did not look like buttons. Two em dashes were removed from the invitation page.

## What could not run

- **Phone delivery.** Out of scope; no provider has been chosen.
- **The war-room/ledger "phone not yet supported" note on a live page.** Covered by unit and integration tests, not screenshotted.
- **Production data.** At deploy, every existing member sees the reminder banner until they add details. That is by design (banner, never a modal).

## Local environment notes

- The local seeded responders lacked OpenFGA member tuples (local data only).
- The Vite dev server's React StrictMode runs the invitation accept effect twice, which errors locally. This is pre-existing and does not affect production builds.
