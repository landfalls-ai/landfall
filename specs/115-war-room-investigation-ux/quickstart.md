# Quickstart: War Room Investigation UX

## Automated verification

**`libs/artifacts` (unit)**:
1. `classifySafeRenderMode('text/markdown')` → `'markdown'` (new case).
2. Every other existing `classifySafeRenderMode` case unchanged (regression).

**`apps/web` (unit, React Testing Library)**:
3. An artifact with `contentType: 'text/markdown'` renders visible formatting
   (e.g. an `<h1>`/`<ul>` element present in the rendered output) — SC-001.
4. An artifact with `contentType: 'text/markdown'` but a stored (historical)
   `safeRenderMode: 'text'` STILL renders as Markdown (proves the client-side
   `contentType` check, not just the stored value, drives rendering).
5. An HTML artifact still renders inside a `sandbox=""` iframe with no
   `allow-scripts` — regression proof for SC-005.
6. Entering a sub-investigation with 1+ shared artifacts shows the count in
   the header, verified WITHOUT scrolling the widget wall (SC-002).
7. Entering a sub-investigation with 0 shared artifacts shows no artifact
   indicator at all (SC-003).
8. Two presence rows sharing the same `humanActorId` but different
   `agentInstanceId` render as two distinct, distinguishable chips (no React
   duplicate-key warning).
9. With 2+ investigators each having posted a finding, opening investigator
   A's sub-investigation shows investigator B's finding in a clearly
   separate, distinguishable "Other investigators" section (SC-004).
10. An `agent.finding` (diagnosis-agent) event is NEVER included in the
    "Other investigators" section, regardless of who's viewed (FR-008).
11. A single-investigator room shows no "Other investigators" section at all
    (no empty placeholder — third Edge Case).

## Manual verification (live, matches how this feedback was originally given)

1. Share a Markdown artifact (headings, a list, bold text) into a live war
   room; open it. Confirm actual formatting renders, inline in the wall, not
   a small popup.
2. Share an HTML artifact; confirm it still renders visually and inertly
   (open dev tools, confirm no script from the artifact executes against the
   app's own page).
3. As a second participant, click into the artifact-sharing investigator's
   sub-investigation. Confirm the artifact count is visible immediately,
   before scrolling past their widgets.
4. With 2+ investigators connected (including at least one from a second
   session of the SAME person, if practical), confirm each presence chip is
   visually distinguishable and confirm the "Other investigators" section
   appears correctly cross-referencing everyone except the diagnosis agent.

## Regression check

Run `apps/web`'s existing `ArtifactViewer`/`ArtifactList`/`CanvasPanel`/
`CrewFilter` test suites before and after — every pre-existing case (HTML
sandboxing, image/PDF inline rendering, plain-text/CSV/JSON escaping,
empty-artifacts no-render) must remain green, since this feature adds new
render paths and reorganizes layout without removing any existing
capability.
