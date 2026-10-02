# Tasks: the second brain as a vault

## Track B (backend), branch `20261002-second-brain-vault`

- [ ] B1 `libs/brain-vault`: types, file names, frontmatter, lesson / resource / incident / improvement pages, index, log, health, start page, `AGENTS.md`, notes README, `.base` views, architecture canvas, skills, `types.json`; `linksOf`, `resolvePath`, `searchVault`; unit tests (determinism, every link resolves, file-name safety, no UUID with ids omitted, frontmatter parses as YAML, canvas and base files parse)
- [ ] B2 `LearningReviewStore.listComplete`, tenant-wide reads needed for the dump; `MemoryVaultService` (assemble, render, cache); demo rooms excluded
- [ ] B3 `MemoryVaultController`: `tree`, `page` (with redirect from an earlier title and nearest matches on 404), `archive` (zip, headers, audit record); specs
- [ ] B4 Connector: `brain_index`, `brain_search`, `brain_read`, `brain_recent_changes`; prompts; instructions; catalog and integration specs updated
- [ ] B5 Verification: typecheck and unit suites green; one real export unpacked and checked for link integrity

## Track U (interface), branch `20261002-second-brain-vault-ui`

- [ ] U1 API clients + Edge allowlist rows
- [ ] U2 `WikiView`: tree, page view (properties, Markdown with wiki links, callouts, block targets), backlinks, outgoing links, local graph, quick switcher; address `view=wiki&page=`
- [ ] U3 Links between the Wiki view and List, Map and the why panel
- [ ] U4 Download for Obsidian; Connect dialog
- [ ] U5 Docs pages
- [ ] U6 Tests, Playwright, screenshots

## Integration

- [ ] I1 Merge U into B; typecheck
- [ ] I2 Local run: export, unpack, open the wiki view, read through the connector
- [ ] I3 PR; deploy with the rest after 2026-10-04
