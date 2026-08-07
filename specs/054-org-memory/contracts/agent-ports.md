# Contract: internal read seams (Stories 2 & 3)

These are not HTTP contracts — they're the two in-process interfaces the rest of the platform already uses
to give an agent access to something, extended by exactly one capability each (R8/R9).

## Diagnosis agent: `ports.orgMemory`

Added to the inline `ports` object `DiagnosisService` assembles per run
(`apps/core-api/src/diagnosis/diagnosis.service.ts:133-217`), alongside the existing `ports.data`,
`ports.discover`, and `ports.room`:

```ts
ports.orgMemory = {
  query: async (topic: string): Promise<{ entries: OrgMemorySummary[] }> => {
    try {
      return await withTimeout(orgMemoryService.query(tenantId, topic), ORG_MEMORY_QUERY_TIMEOUT_MS);
    } catch {
      return { entries: [] };   // FR-008: any failure looks identical to "nothing on record"
    }
  },
};
```

**Contract**: never throws; never blocks past its timeout; an empty `entries` array is the *only* failure
signal the agent ever sees, indistinguishable from a genuine empty result. The agent decides whether and how
to use `entries` — this port does not pre-inject anything into the agent's starting context (per the
clarification session: bookkeeping the agent may consult, not infrastructure it depends on).

## Chat-reactive agent: post-filter lookup

`ChatReactionService.react()` (`apps/core-api/src/diagnosis/chat-reaction.service.ts`) gains one more
derived value alongside the existing `findings`/`hyp`/`prop`, computed right after the existing
`excludeQuarantined` → `admittedOnly` composition (~line 158):

```ts
const orgHistory = await orgMemoryService.query(tenantId, questionTopic(question));
```

**Contract**: same failure-hides-as-empty behavior as the diagnosis port. When `orgHistory.entries` is
non-empty and the question is asking "has this happened before" (or similar), the reply cites the specific
source incident(s) (FR-009); when empty, the reply says so plainly rather than inventing an answer — this is
the one place a *human-visible* "nothing on record" string is required by FR-009, as opposed to the
diagnosis port's silent empty array.
