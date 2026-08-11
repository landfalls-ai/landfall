# Contract: the server event canon

**Feature**: 102-product-instrumentation

This is the externally-observable contract of what leaves the system. It is a contract in the
sense that matters here: **an assertion about what is never sent**, checkable against a live
sample.

---

## Emitter interface

```ts
interface ProductAnalytics {
  /** Emit an event for a known person. Never throws. Never blocks a request. */
  capture(userId: string | null, event: ServerEventName, props: AllowedProps): void;

  /** Flush pending events. Called on shutdown only. */
  shutdown(): Promise<void>;
}
```

**Guarantees**

| Guarantee | Meaning |
|---|---|
| Never throws | A caller may invoke it with no try/catch and no `await` |
| Never blocks | Returns synchronously; delivery happens off the request path |
| Inert when unconfigured | With no salt or no key, does nothing and reports nothing |
| Filters, does not reject | An unlisted property is dropped silently; the event still sends |
| Anonymous when `userId` is null | Used for failed sign-in, which has no authenticated person |

The "filters, does not reject" rule is deliberate. The alternative, throwing on a bad property,
would mean a mistake in analytics could break a sign-in. FR-006 forbids that, so the safe
direction is to lose a property rather than a request.

---

## What is sent

For each event: a name from the closed canon, a pseudonym or nothing, and properties drawn from
the closed value domains in `data-model.md` §2.

## What is never sent

This list is the contract. It is verified by inspecting a live sample (SC-006), not asserted.

- Email addresses, in any form, hashed or otherwise
- Display names, usernames, or any human-readable person identifier
- Organization names or slugs
- Incident titles, chat message bodies, finding text, hypothesis statements, widget contents
- File names or artifact contents
- Raw account identifiers, tenant identifiers or incident identifiers
- IP addresses
- Full page addresses, query strings or referrers beyond a bare host
- Any string authored by a person

The last line is the general rule and the others are instances of it. **If a value could have been
typed by a human, it does not leave the system.**

---

## Why this contract is load-bearing

The privacy notice published at `docs.landfalls.ai/privacy` states that the analytics processor
receives pseudonymous events only, and the counsel briefing pack repeats it as a checkable claim.
This feature adds server-side emission, which is the first time analytics events are constructed
somewhere with unrestricted access to every name, email address and incident body in the database.

The allowlist chokepoint is what keeps the published statement true. That is why it is a shared
library function rather than a convention, why it filters rather than trusts, and why SC-006
requires looking at real captured events rather than reasoning about the code.

---

## Ownership contract

No event name may appear in both the browser canon and the server canon. Asserted by
`libs/product-analytics/test/ownership.spec.ts`, alongside the existing `event-names.spec.ts` which
already reads all three copies of the browser canon from disk and refuses to let them drift.

Violating this does not produce an error. It produces a chart that is quietly wrong by a factor of
two, which is exactly the class of defect this feature exists to eliminate, so it is enforced by a
test rather than by review.
