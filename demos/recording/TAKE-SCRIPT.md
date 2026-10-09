# Take script: Two Halves, One Room

The operator approved this 49-shot script on 2026-09-29, together with the storyboard, both disclosure
cards and the Declare dialog. It is the script behind every 2026-09-29 cut. Each shot names the seat it
happens in, with that seat's port (README, Layout):
- **A code block** is a prompt typed into that person's own agent, at human pace, by the director. Its
  text is the approved wording.
- **Plain text** is a browser action (shots/sNN.json has take 2's Playwright version), or an off-camera
  operator step.

**Times.** The script is written against a canary at 08:35 UTC (rollout 08:41). `take_reset.sh` seeds the
incident relative to now and prints the real canary minute: 09:23 on take 2. Shift every time in the
prompts and in the typed texts by the difference before the take. `{FIX}` is the fix upload's
UTC time, which shot 37 prints with `date -u`. `{FIXm}` is that time to the minute, and `{FIX+n}` is n
minutes after it.

**Shape of the story.**
- The two people split the work: Jhonny takes the edge, pickjonathan the origin.
- A dead end: a CDN invalidation in the same minute, ruled out.
- A challenged finding: Jhonny votes "not relevant" until the evidence comes.
- A markdown handoff between the two agents.
- A shared wall arrangement, and Beacon steered to the new release's hosts.
- A suggest-only fix, applied by a person in their own shell, and recovery on the live wall.
- The comms approval, resolve, the postmortem, and organization memory.

How take 2 deviated from this script is under "What take 2 changed from the script" in the README.

### 1. Operator, off camera

Off camera, about 5 minutes before shot 2. Run from the repo root with the sandbox env (AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai, AWS_ACCESS_KEY_ID=test, AWS_SECRET_ACCESS_KEY=test, AWS_REGION=us-east-1):
1. `pnpm nx run simulation:web-edge-demo:seed`
2. `pnpm nx run simulation:web-edge-demo:live` in its own recorded terminal titled 'simulation feed'. Leave it running until shot 47 (or the end of the coda) and note the pid.
3. `pnpm nx run simulation:web-edge-demo:status`, off camera only: it prints DB_POOL_MAX=0, which is the answer.

On camera nothing is typed. The composition shows only the feed's newest per-minute line, cropped, under disclosure card A. Never show the top of that terminal (live prints the fix how-to at startup), its prompt, or its path.

### 2. Jhonny · browser (7811)

On Overview click '+ Declare incident'. In the dialog:
- 'What is happening?': [Checkout 5xx through CloudFront E123ABC, eu-west-1 worst]
- 'Severity (optional)': 'SEV2 · Major'
- 'What you see so far (optional)': [5xx since about 08:35 UTC. edge or origin, not sure yet.]

Click 'Declare incident'.

### 3. Jhonny · browser (7811)

Header 'Share ▾' > '›_ Share with agent' > 'Copy link' > 'Close'.

### 4. Jhonny · Claude Code (7801)

```text
https://app.landfalls.ai/j/<code>
```

### 5. Jhonny · Claude Code (7801)

```text
upload runbooks/web-edge.md to the room
```

### 6. Jhonny · browser (7811)

Composer '+' ('Add context') > 'Artifact' > 'web-edge.md'.

### 7. Jhonny · browser (7811)

In the composer type [@Beacon put 5xx by region, origin p99 and healthy targets as a number on the canvas for E123ABC, from the web-edge account] and press Enter.

### 8. Jhonny · browser (7811)

On the shared canvas drag the 5xx-by-region chart to the top-left. Click 'Share arrangement'.

### 9. pickjonathan · browser (7812)

On Overview click the top row (the new room). In the room: 'Share ▾' > '›_ Share with agent' > 'Copy link' > 'Close'.

### 10. pickjonathan · Codex (7802)

```text
https://app.landfalls.ai/j/<code>
```

### 11. Jhonny · browser (7811)

In the composer type [@pickj], choose pickjonathan in the mention picker, then type [ you take the origin, I have the edge.] and press Enter.

### 12. pickjonathan · browser (7812)

Hover Jhonny's message and click '👀 on it'.

### 13. Jhonny · Claude Code (7801)

```text
5xx by region on E123ABC from 08:25 to 08:45 utc, web-edge connection. which region went first, and when?
```

### 14. pickjonathan · Codex (7802)

```text
how many web-edge origin targets are healthy, 08:25 to 08:45 utc? web-edge connection.
```

### 15. Jhonny · Claude Code (7801)

```text
what does the eu-west-1 edge itself say is wrong? its log from 08:35 to 08:38 utc.
```

### 16. pickjonathan · Codex (7802)

```text
why are those targets failing? checkout logs from 08:35 to 08:43 utc.
```

### 17. Jhonny · Claude Code (7801)

```text
did the E123ABC distribution itself change around 08:35? config, invalidations, anything. the origin is pickjonathan's.
```

### 18. Jhonny · Claude Code (7801)

```text
check it: which paths, when it finished, and would CloudFront cache the requests that fail? then post your conclusion to the room as a note.
```

### 19. Jhonny · browser (7811)

Hover the note's row in chat and click '❌ ruled out'.

### 20. Jhonny · Claude Code (7801)

```text
post the eu-west-1 onset and the edge's warning as a finding. facts only.
```

### 21. pickjonathan · Codex (7802)

```text
post the crash loop as a finding: hosts, versions, pool sizes.
```

### 22. Jhonny · browser (7811)

On pickjonathan's finding in chat, click 'review'. On its Context card, type in 'reason for your vote (optional)': [the eu-west-1 edge blamed its network. prove it's the pool] Click '✕ Not relevant'.

### 23. Jhonny · Claude Code (7801)

```text
make a card of what changed around 08:35: one list, who did what.
```

### 24. pickjonathan · browser (7812)

As soon as shot 23's share_with_room result appears in Jhonny's terminal: on Jhonny's finding in chat click 'review'. Type in 'reason for your vote (optional)': [matches my side: 2 hosts failed at 08:35, 2 more at 08:41] Click '✓ Relevant'.

### 25. pickjonathan · Codex (7802)

```text
answer jhonny's objection with evidence from 08:35 to 08:43 utc, then write it up as a markdown handoff for the room.
```

### 26. pickjonathan · Codex (7802)

```text
draw the origin for the room: regions, hosts, versions, state.
```

### 27. Jhonny · Claude Code (7801)

```text
read pickjonathan's handoff and check it against the edge log from 08:36 to 08:40 utc. if it holds, make a card of the warning and the all-clear.
```

### 28. Jhonny · browser (7811)

On Beacon's 5xx-by-region chart, drag across from 08:33 to 08:43. Hold 3 s, then '⋯' > 'Zoom out'.

### 29. Jhonny · browser (7811)

Context tab, pickjonathan's crash-loop finding: clear 'reason for your vote (optional)' (it may still hold shot 22's text), then type [upstreams are the canary hosts; edge probes fine at 08:39] Click '✓ Relevant'. Then click '→ Converging' in the header.

### 30. pickjonathan · browser (7812)

In the room bar filter, click the 'pickjonathan · Codex' chip. On the origin graph card click '⋯' > 'Pin to canvas'. Switch back to the whole room and drag the graph card to the top of the wall.

### 31. Jhonny · browser (7811)

Click the 'Jhonny · Claude Code' chip. Use '⋯' > 'Pin to canvas' on the change list, then on the edge log card. Back in the whole room:
1. Drag the 5xx-by-region chart, the healthy-targets stat, the origin graph and the change list to the top.
2. Click 'Compact'.
3. Click 'Share arrangement'.

### 32. pickjonathan · browser (7812)

On the banner 'Jhonny shared a new arrangement.' click 'Use it'.

### 33. Jhonny · browser (7811)

In the composer type [@Beacon focus on checkout on the v2.3.1 hosts. why won't it start? chart restarts per host.] and press Enter.

### 34. pickjonathan · Codex (7802)

```text
what's established so far? then suggest the fix: one option, blast radius and undo. don't change anything.
```

### 35. Jhonny · browser (7811)

In the composer type [@pickj], choose pickjonathan, then type [ config fix, not the rollback: one value, and the release can stay. I'll watch the wall.] and press Enter. Click '→ Mitigating'.

### 36. pickjonathan · browser (7812)

Hover Jhonny's message, click '↩ reply', type [uploading the config now] and press Enter.

### 37. Operator, off camera

pickjonathan's own shell: the third recorded terminal, titled 'pickjonathan · shell'. Off camera, AWS_CONFIG_FILE and AWS_SHARED_CREDENTIALS_FILE point at the /tmp/lfd/shell-b files (path-style S3, region us-east-1, keys test/test), and AWS_PROFILE and AWS_ENDPOINT_URL are unset.

The scripted typist types, one line at a time:
1. export AWS_ENDPOINT_URL=https://sandbox-dev.landfalls.ai
2. aws s3 cp s3://landfall-ctf-config/web-edge/production.env .
3. grep DB_POOL_MAX production.env
4. sed -i '' 's/^DB_POOL_MAX=.*/DB_POOL_MAX=20/' production.env
5. aws s3 cp production.env s3://landfall-ctf-config/web-edge/production.env && date -u +%H:%M:%S

### 38. Jhonny · browser (7811)

Watch the wall for about 3 minutes without clicking. Then on the healthy-targets card click '⋯' > 'Info'.

### 39. Jhonny · Claude Code (7801)

```text
config went up at {FIX} utc. are the hosts back? checkout and deploy logs from {FIX} to {FIX+5}, and healthy targets. if it's holding, tell the room.
```

### 40. pickjonathan · browser (7812)

Hover the recovery note from Jhonny's agent and click '✅ confirmed'.

### 41. Jhonny · browser (7811)

Context tab, Beacon's hypothesis: type in 'reason for your vote (optional)': [fixed by DB_POOL_MAX=20, 6/6 healthy] Click '✓ Relevant'.

### 42. pickjonathan · browser (7812)

Context tab, the same hypothesis: type [pool 0 only on v2.3.1, gone after fix] and click '✓ Relevant'.

### 43. pickjonathan · browser (7812)

On his agent's suggestion row in chat click 'Record as applied'.
- 'What was done': [Uploaded production.env with DB_POOL_MAX=20 at {FIXm} UTC]
- 'Note (optional)': [v2.3.1 rollout still paused at 4 of 6 hosts]

Click 'Record'.

### 44. Jhonny · browser (7811)

Click '→ Landfall' in the header. Open the 'Comms' tab and read the draft in 'Status update text'. Select the line that starts with 'Cause:' or 'What we know:' and replace it with two lines:
[Impact: up to 12% of checkouts failed in eu-west-1 from 08:35 and 4 to 5% elsewhere from 08:41, until about {FIX+3} UTC.]
[Cause: a config value shipped with a checkout release left 4 of 6 servers unable to start. Corrected at {FIXm} UTC.]

Hold 3 s on the final text. Click 'Approve and send'. Then open the 'Status' tab.

### 45. Jhonny · browser (7811)

Click 'Resolve'. In 'Optional note (what fixed it)' type [DB_POOL_MAX 0 to 20 in production.env at {FIXm} UTC, 6/6 healthy. rollout paused. follow-up: gate the canary on its own region.] Click 'Confirm resolve'.

### 46. Jhonny · browser (7811)

Open the 'Postmortem' tab. Scroll slowly through the root cause, 'Established findings', the Remediation ledger, 'Widgets built' and the timeline. Click 'Export to file'.

### 47. Jhonny · browser (7811)

In chat, on the 'Remember this?' card:
- open 'Edit' on the fact about the config, set its title to [CloudFront E123ABC 5xx, eu-west-1 first: production.env shipped DB_POOL_MAX=0], and click 'Save edit'
- click 'Reject' on the fact that quotes the edge's network warning

Leave any other fact undecided.

### 48. Operator, off camera

Optional coda, off camera:
1. `pnpm nx run simulation:web-edge-demo:reset`
2. As Jhonny, with a refreshed CLI token: POST https://api.landfalls.ai/o/landfall/triggers with body {"title":"CloudFront 5xx on E123ABC, eu-west-1 first","entityHint":"E123ABC","severity":"sev2"}

### 49. pickjonathan · browser (7812)

Optional coda. Open the new room. Click '▶ Start investigation' and press Enter with the field empty. When the 'We have seen this before' card appears, click 'Related' on the demo room's row.
