# Quickstart: see the Ledger on a real room

## Unit tests (no stack)

```bash
pnpm nx test warroom-ui -- governance
pnpm nx test warroom-ui -- ChatStream
pnpm nx test org-ui -- plainLabels
pnpm nx test core-api -- vetting.service
pnpm nx run-many -t lint,typecheck -p warroom-ui org-ui web edge docs core-api
```

## A local room with every state

The operator's stack runs on :3001 (core-api) and :5173 (web); never stop it. Use a second pair
from this worktree (see `local-canvas-review-recipe`): core-api on `PORT=3002`, web on 5174 with
`VITE_API_BASE=http://localhost:3002`.

1. `pnpm nx run diagnosis-agent:collab-harness -- --users=2 --agents-per-user=1 --keep`
   against 3002 with `ADMISSION_GATE_ENABLED=true`. It leaves two members, each with an agent, in
   one room, with gated findings waiting.
2. In the web app as one member: vote one finding Relevant (it enters), challenge it from the other
   member ("Start a removal vote") and vote to remove from the first (it leaves), restore it, pin a
   chat row, advance the stage, and propose one item by hand.
3. Open the Context tab. Check, without clicking: order is oldest first, each row names its
   proposer and voters, "accepted HH:MM" / "removed HH:MM" appear, the stage divider and the pin line
   are present, and the item that was removed and restored is one row.
4. Open rows: every vote appears once; agent evidence says "not counted"; the removed-and-restored
   item's story shows both.
5. In chat, press "review" on a still-staged claim: the Context tab opens on that row.
6. Press J, K, Enter, E in the ledger; type J in a reason field and confirm no shortcut fires.

## Screenshots for the record

Playwright against 5174 (the Chrome extension cannot render localhost), light and dark, at
1280×800 and at 420px (Edge panel width). Then the deployed room on app.landfalls.ai after merge.

## Edge

`pnpm nx serve edge`, open an incident's Context tab in the panel, and check the same list at panel
width. No "Copy link" control is expected there.
