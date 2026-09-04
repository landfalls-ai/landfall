# Contract: MCP and edge surfaces

## Edge contributions (`POST .../edge/contributions`, kind `widget`)

- `widgetType` must be a catalog type (legacy four still valid). Unknown → `400` listing the types.
- `data` is validated with `validateWidgetData`; invalid → `400` with the first error. Nothing is
  appended on refusal.
- `geo` data may name `place` only; the server fills coordinates before appending (the browser
  also resolves, so older events render).
- Payload stays closed: `{ widgetType, title, data, publishedVia, capturedAt }`.

## Hosted connector (`libs/mcp-gateway`)

New read tool `describe_widget_types` (`mcp:read`, `readOnly: true`, no arguments): returns the
agent view of the catalog. Static; no incident argument.

## Local CLI (`landfalls-ai/landfall-cli`, follow-up PR after this feature lands)

- `share_with_room.widget.widgetType` and the worker-only `post_widget` enum: every catalog type.
- New tool `describe_widget_types`: reads `widgetCatalog` from the context frame (no new endpoint
  needed offline; `GET /o/:slug/widgets/catalog` for the full view with examples).
- Until that PR ships, the CLI's four legacy types keep working unchanged.
