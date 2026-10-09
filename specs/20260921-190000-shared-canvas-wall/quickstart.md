# Quickstart: a wall two responders can both point at

1. Sign in as two different members of the same organization, in two browsers (or one normal +
   one private window), and open the same incident's war room in both.
2. In browser A, arrange the wall: drag a card, resize another.
3. In browser A, click **Share arrangement** (the canvas controls row, beside Compact/Comfortable).
4. In browser B, which has never touched its own wall (`unset`), the arrangement from A appears
   silently — no dialog, nothing to click.
5. In browser B, drag a card to a new position. This diverges browser B from what it was
   following (`following → own`).
6. In browser A, rearrange again and click **Share arrangement** a second time.
7. In browser B, an offer appears: "`<A's display name>` shared a new arrangement — **Use it** /
   **Keep mine**." Clicking **Keep mine** dismisses it (recorded, so it will not reappear for this
   exact share); a THIRD share from A would offer again. Clicking **Use it** adopts it and returns
   browser B to `following`.
8. Reload browser B: the adoption state and the rendered layout both survive (both are
   `localStorage`, keyed the same way `canvasLayout`/`theme` already are).

## What to check in each theme / at phone width

- The offer banner reads clearly and its two buttons are keyboard-reachable (light + dark).
- The Share button sits in the existing `.wr-canvas-controlbar` row without wrapping oddly at
  400px.
