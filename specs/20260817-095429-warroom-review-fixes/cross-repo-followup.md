# Cross-repo follow-up: landfalls-ai/landfall-cli

After this feature lands in `dev`:

- `src/narrate.mjs` line ~44: the `note` tool's contribution becomes `{ kind: 'note', body: { text, resource } }` instead of `kind: 'finding'`. The server (this feature) accepts `kind: 'note'` and stores it as `edge.finding` with `contributionKind: 'note'`.
- Optional: the `post_widget` tool description may mention that posting the same title again supersedes the earlier widget (server/UI behaviour from this feature; no CLI code change required).
- Sequence: monorepo PR first (additive), then the CLI PR; an old CLI keeps working exactly as today.
