# UX best practices (research agent report, 2026-10-18)

## 1. Hidden help (tooltip, toggletip, inline, panel)
- Never hide anything needed to finish or safely decide: required format, errors, consequences of destructive actions. Tooltips vanish and do not exist on touch. NN/g https://www.nngroup.com/articles/tooltip-guidelines/ ; Atlassian https://atlassian.design/components/tooltip/usage ; Carbon https://carbondesignsystem.com/components/tooltip/usage/
- Tooltips: name an icon-only button, full text of truncated content, a shortcut, same data in another format. Interactive elements only; never repeat a visible label. GitLab Pajamas https://design.gitlab.com/components/tooltip ; Primer https://primer.style/components/tooltip/guidelines
- Length: one line. Anything longer, task-required, or containing links -> toggletip/popover (click/Enter, Esc closes). Carbon; Pajamas.
- Touch has no hover: visible info icon that is a real <button>. Do not rely on title attr. https://inclusive-components.design/tooltips-toggletips/
- WCAG 1.4.13: dismissible (Esc), hoverable, persistent; show on focus; role=tooltip + aria-describedby. https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html ; https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/
- Timing: ~500ms show delay (Pajamas); instant for peers once one is open (Vercel). Vercel: "prefer inline explanations; use tooltips as a last resort". https://vercel.com/design/guidelines

## 2. Progressive disclosure
- Initial view holds what most users need; max two disclosure levels; label the trigger. https://www.nngroup.com/articles/progressive-disclosure/
- One primary button per view/section. https://atlassian.design/components/button/usage
- Menu button for equal page actions; combo button when one dominates; overflow menu per row/card; destructive last below divider. https://carbondesignsystem.com/components/menu-buttons/usage/
- Details/disclosure only for content some users need. https://design-system.service.gov.uk/components/details/
- Hick's law https://lawsofux.com/hicks-law/ ; incident.io UI refresh: hover reveals more "so you're not bombarded". https://incident.io/changelog/ui-refresh
- (inference) toolbar: 1 primary, <=2 secondary, rest in a menu.

## 3. Tables and row actions
- <=2 inline row actions, else kebab in last column. NN/g https://www.nngroup.com/articles/data-tables/ ; Carbon data table https://carbondesignsystem.com/components/data-table/usage/ ; PatternFly https://www.patternfly.org/components/table/design-guidelines
- Hover-only reveal needs touch fallback; primary row action never hover-only.
- Bulk: checkboxes + batch bar on selection.
- First column human-readable identifier; freeze headers; side panel editing (nonmodal).

## 4. Responsive
- Breakpoints where layout breaks (Tailwind 640/768/1024/1280/1536; Carbon 672/1056/1312/1584). https://tailwindcss.com/docs/responsive-design
- StatCounter desktop Aug 2026: 1920x1080 22%, 1536x864 ~7%, 1366x768 ~5%. Test 1366x768 and 1536x864. https://gs.statcounter.com/screen-resolution-stats/desktop/
- Media queries for shell, container queries for widgets/cards. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries
- No horizontal page scroll; WCAG Reflow 320px; tables scroll in own container, sticky first column, or stack. https://www.w3.org/WAI/WCAG22/Understanding/reflow.html ; https://www.nngroup.com/articles/mobile-tables/
- Left nav with collapsible sidebar. https://www.nngroup.com/articles/vertical-nav/
- Target size WCAG 2.5.8 24x24; 44px touch. https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html

## 5. Microcopy
- Visible labels; never placeholder as label. https://www.nngroup.com/articles/form-design-placeholders/
- Hint text only when it helps most users; one short sentence. https://design-system.service.gov.uk/components/text-input/
- Empty state: title + one sentence + one action. https://carbondesignsystem.com/patterns/empty-states-pattern/ ; https://www.nngroup.com/articles/empty-state-interface-design/
- Page header: breadcrumbs, title, actions, filters; no description element (Atlassian). https://atlassian.design/components/page-header/usage ; Linear redesign https://linear.app/now/how-we-redesigned-the-linear-ui
- Concise text +58% usability (NN/g, 1997). https://www.nngroup.com/articles/concise-scannable-and-objective-how-to-write-for-the-web/
- Pull help over push help. https://www.nngroup.com/articles/help-and-documentation/

## 6. Incident density
- Stress narrows attention: focused screens, ordered actions, safe defaults. https://www.smashingmagazine.com/2025/11/designing-for-stress-emergency/
- Operational dashboards = quick checks; position/length first, color secondary. https://www.nngroup.com/articles/dashboards-preattentive/
- Status = color + icon/shape + text, <=6 states. https://carbondesignsystem.com/patterns/status-indicator-pattern/
- Small ranked severity set, same order everywhere. https://docs.incident.io/incidents/severities
- Minimize cognitive load. https://www.nngroup.com/articles/minimize-cognitive-load/
- Avoid modals except irreversible actions. https://www.nngroup.com/articles/modal-nonmodal-dialog/

## 7. Settings
- Left nav grouped by subject; tabs hard to scan past 7-8; deep-linkable sections.
- Save by impact, one pattern per page; Save enabled only after change; warn on unsaved nav. https://grafana.com/developers/saga/patterns/save/
- Danger zone last, specific red label, friction scales with blast radius. https://primer.style/product/scenario-patterns/delete

## Reviewer checklist
1. Fits 1366x768, 1536x864, 390 wide; no page horizontal scroll.
2. Chrome leaves most height to content.
3. One primary per view/section.
4. Toolbar: 1 primary + <=2 secondary; rest in menu; destructive last.
5. Rows: <=2 inline actions or kebab; primary not hover-only.
6. Bulk: checkboxes + batch bar.
7. Icon-only buttons have name + tooltip.
8. No required format/error/state/destructive consequence in a tooltip.
9. Tooltips one line; longer help = toggletip.
10. Tooltips on focus, Esc, hoverable.
11. Every hover reveal has touch + keyboard path.
12. Subtitles/instruction paragraphs restating title removed or behind info icon.
13. Visible labels; no placeholder-as-label.
14. Hint text only when it helps most users.
15. Empty states: title + sentence + action.
16. Status: color+icon+text, <=6 states, consistent severity order.
17. Targets >=24px, 44px touch.
18. Disclosure <=2 levels.
19. Settings grouped, one save pattern, danger zone last.
20. Count controls/text blocks before and after.
