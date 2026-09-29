# Take 2's browser shots

Each `sNN.json` is the final version of shot NN of [TAKE-SCRIPT.md](../TAKE-SCRIPT.md) as it ran on
2026-09-29: a Playwright function that browser_rec's `/run` executes in the live, recorded page. Run one
against the right seat (7811 is Jhonny's browser, 7812 is pickjonathan's):

```sh
curl -s -X POST localhost:7811/run -H 'content-type: application/json' -d @shots/s02.json
```

Before reusing them, change:
- **The times in the text.** Take 2's canary minute was 09:23; the script's base is 08:35.
- **Selectors, if the UI moved.** They name what the user sees (button text, `aria-label`,
  `data-testid`, `.wr-row`), so a copy change breaks them loudly rather than clicking the wrong thing.

Notes:
- `s03` reads the share link from the dialog's input and returns it. Write it to a file and type it with
  `say.sh`; never print it. The code is visible in the casts, so blur it in the edit.
- `s22` and `s24` go through the Context tab, because the chat row's "review" link can be stale.
- `s47` accepts one proposed fact and rejects the other. It does not edit: the card's Edit fields collapse
  to 21 px (FIXES.md, still open).

Every earlier attempt of each shot is kept in `~/.landfall-demo/take2/shots/`, with take 2's event log
next to them.
