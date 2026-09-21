# Contract: resource page read

`GET /o/:slug/resources?key=<entityKey, URL-encoded>`

Guards: `SessionAuthGuard`, `PoliciesGuard`, `@RequirePermission('member', organization)` (the
incidents controller's pattern). `:key` is `entityKey` URL-encoded (`cloudfront_distribution:E123ABC`).
Read-only; tenant-scoped inside `withTenant`.

## Response 200

```json
{
  "entity": { "kind": "cloudfront_distribution", "id": "E123ABC" },
  "key": "cloudfront_distribution:E123ABC",
  "architecture": { "id": "el_1", "elementType": "external_dependency", "title": "CloudFront (checkout)", "summary": "…", "confidence": "established", "href": "/?org=1&slug=acme&tab=architecture" },
  "triggered": [ { "id": "…", "number": 42, "displayId": "Acme 42", "title": "CloudFront 5xx spike", "status": "investigating", "severity": "sev2", "createdAt": "…" } ],
  "widgets": [
    { "incident": { "id": "…", "number": 42, "…": "…" },
      "widgets": [ { "widgetId": "w-5xx", "title": "5xx rate · eu-west-1", "type": "chart", "builtAt": "…" } ] }
  ],
  "totals": { "triggered": 1, "widgets": 3 }
}
```

`architecture` is `null` when no element key matches. Lists hold at most 50 incidents each, most
recent first; `totals` are the full counts.

## Errors

400 malformed key; 401/403 as usual; 404 never (an unreferenced entity returns empty lists).

## Client

`libs/org-ui/src/api/resources.ts` `getResourcePage(slug, key)`; `libs/warroom-ui` does not call it
(the info view only links).
