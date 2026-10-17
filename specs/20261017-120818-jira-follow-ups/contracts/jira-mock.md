# Contract: Jira REST v3 surface used (and mocked)

| Call | Request | Mocked response |
|---|---|---|
| Verify | `GET /rest/api/3/myself` (basic auth) | 200 `{accountId: "mock-account", displayName: "Mock User"}` |
| Project check | `GET /rest/api/3/project/{key}` | 200 `{key, name}`; 404 for an unknown key |
| Create issue | `POST /rest/api/3/issue` with `{fields: {project: {key}, summary, issuetype: {name}, description: ADF}}` | 201 `{id: "10001", key: "MOCK-1", self: ".../rest/api/3/issue/10001"}` |
| Find by label | `GET /rest/api/3/search/jql?jql=labels%3D%22landfall-fu-<id>%22&fields=status` | 200 `{issues: [{key, fields: {status: ...}}]}`, empty when none |
| Read status | `GET /rest/api/3/issue/{key}?fields=status` | 200 `{key, fields: {status: {name: "In Progress", statusCategory: {key: "indeterminate"}}}}`; 404 unknown |

The in-process test fake keeps an in-memory issue map, so tests can create issues, flip a status to `done`, delete an issue, or return 429 or 401.

Atlassian Document Format description (minimal):

```json
{
  "type": "doc",
  "version": 1,
  "content": [
    {"type": "paragraph", "content": [{"type": "text", "text": "..."}]},
    {"type": "paragraph", "content": [{"type": "text", "text": "Incident: Acme 42", "marks": [{"type": "link", "attrs": {"href": "https://app.../o/acme/incidents/..."}}]}]}
  ]
}
```
