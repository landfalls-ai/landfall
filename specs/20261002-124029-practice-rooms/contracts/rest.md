# Contract: Demo sandbox (`practice`) REST

Authoritative for both tracks. Routes under `o/:slug/practice`, session auth + org `member`. When the
feature is off for the organization, `status` returns `{ enabled: false }` (200) and every other route
returns 404.

```ts
interface ScenarioCard {
  key: string; title: string;
  premise: string;                       // never reveals the cause
  level: 'easy' | 'medium' | 'hard';
  kind: string;                          // e.g. 'Deploy and config', 'Network'
  alertSource: string;                   // e.g. 'CloudWatch alarm'
  minutes: number; people: string;       // '1 to 2', '2 or more'
  needs: string; exercises: string[];
  guided: boolean;                       // easy scenarios carry guided steps
  available: boolean;                    // false = coming soon, not startable
}

interface RunView {
  id: string;
  scenario: ScenarioCard;
  state: 'preparing' | 'running' | 'ended' | 'failed';
  failure: string | null;
  startedBy: { id: string; name: string };
  startedAt: string; solvedAt: string | null; endedAt: string | null;
  incidentId: string | null; incidentDisplayId: string | null;
  roomUrl: string | null;                // `${web}/?warroom=1&slug=…&incident=…`, null while preparing
  sandbox: { endpoint: string; region: string; accessKeyId: string; secretAccessKey: 'test';
             envBlock: string } | null;  // envBlock = four `export …` lines, ready to paste
  briefing: string[];                    // paragraphs
  guidedSteps: Array<{ title: string; do: string; why: string; notice?: string; prompt?: string }>;
  hints: { opened: string[]; total: number };
  vitals: Array<{ label: string; value: string; tone?: 'good' | 'warn' | 'bad' }>;
  debrief: null | {                      // present only once solvedAt is set or the run has ended
    cause: { title: string; detail: string };
    fix: { title: string; detail: string };
    falseLeads: Array<{ title: string; detail: string }>;
    takeaways: string[];
  };
}
```

| Route | Returns |
|---|---|
| `GET status` | `{ enabled: false }` or `{ enabled: true; current: RunView \| null }` (`current` = the organization's run in `preparing` or `running`) |
| `GET catalog` | `{ explanation: string[]; scenarios: ScenarioCard[] }` |
| `POST runs` body `{ scenario: string }` | 201 `RunView` in state `preparing`; 400 unknown or unavailable scenario; 409 `{ code: 'already-running', current: RunView }`; 503 `{ code: 'at-capacity' }` |
| `GET runs/:id` | `RunView` |
| `GET runs/by-incident/:incidentId` | `RunView` or 404 (used by the room's guide card; includes ended runs) |
| `POST runs/:id/hints/next` | `RunView` with one more hint opened (shared by everyone in the demo) |
| `POST runs/:id/end` | 204 |

The join link for a coding agent is not part of `RunView`: links are single use and bound to the person
who mints them, so the page calls the existing `POST /o/:slug/incidents/:id/edge/share-link` when a
person asks for theirs.

Incident lists: a demo room's list item carries `synthetic: true` (from the fold of `demo.marked`), which
the web shows as a Demo pill.
