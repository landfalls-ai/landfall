#!/usr/bin/env node
/*
 * Generate editable slide versions of the two investor documents, in their
 * original design, for editing in Apple Keynote (which opens .pptx natively)
 * or PowerPoint:
 *   pitch/LandfallOnePager.pptx
 *   pitch/LandfallExtendedBrief.pptx
 *
 * Every band, box and text block is its own editable object. Fonts: Silkscreen,
 * IBM Plex Sans, IBM Plex Mono (OFL, vendored in ./fonts; install them on the
 * editing machine or Keynote will substitute).
 *
 * Style rule (binding): no em dashes, arrows, or decorative symbols beyond the
 * middot separators the original design already used.
 *
 * Usage: node pitch/one_pager/generate_pptx.js
 */
const pptxgen = require("pptxgenjs");
const path = require("path");

const HERE = __dirname;
const REPO = path.resolve(HERE, "..", "..");

const INK = "04122E", BLUE = "0043CE", BAND = "EDF5FF", PALE = "EEF4FF",
      LINK = "D0E2FF", RED = "FA4D56", GREEN = "0E6027", CYAN = "3DDBD9",
      WHITE = "FFFFFF";
const SILK = "Silkscreen", SANS = "IBM Plex Sans", MONO = "IBM Plex Mono";

function newDoc(title) {
  const p = new pptxgen();
  p.defineLayout({ name: "LETTER_P", width: 8.5, height: 11 });
  p.layout = "LETTER_P";
  p.author = "Jonathan Pick";
  p.title = title;
  return p;
}

function header(slide, docLabel) {
  slide.addShape("rect", { x: 0, y: 0, w: 8.5, h: 0.94, fill: { color: INK }, line: { type: "none" } });
  slide.addImage({ path: path.join(HERE, "assets", "anchor-dark.png"), x: 0.40, y: 0.13, w: 0.27, h: 0.27 });
  slide.addText("LANDFALL", { x: 0.72, y: 0.08, w: 2.9, h: 0.38, isTextBox: true, margin: 0,
    fontFace: SILK, bold: true, fontSize: 17, charSpacing: 2, color: WHITE, align: "left", valign: "middle" });
  slide.addText("An incident scatters your team across five surfaces and five AI agents. Landfall pulls the whole response into one live war room.",
    { x: 0.40, y: 0.42, w: 4.75, h: 0.44, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 9, color: PALE, align: "left", valign: "top", lineSpacing: 12 });
  slide.addText([
    { text: docLabel + " · August 2026", options: { color: PALE, breakLine: true } },
    { text: "landfalls.ai", options: { color: LINK, breakLine: true } },
    { text: "jhonny@landfalls.ai", options: { color: LINK } },
  ], { x: 5.05, y: 0.15, w: 2.3, h: 0.58, isTextBox: true, margin: 0,
      fontFace: MONO, fontSize: 8.2, align: "right", valign: "top", lineSpacing: 11.5 });
  slide.addImage({ path: path.join(REPO, "beacon-org-icon-dark.png"), x: 7.42, y: 0.12, w: 0.67, h: 0.67 });
}

function label(slide, text, x, y, opts = {}) {
  slide.addText(text, Object.assign({ x, y, w: opts.w || 2.4, h: 0.17, isTextBox: true, margin: 0,
    fontFace: SILK, fontSize: opts.size || 8.2, charSpacing: 1, color: opts.color || BLUE,
    align: "left", valign: "top" }, opts.extra || {}));
}

function pillarBoxes(slide, boxes, y, h) {
  const gap = 0.17, bw = (8.5 - 0.84 - 3 * gap) / 4;
  boxes.forEach((b, i) => {
    const x = 0.42 + i * (bw + gap);
    slide.addShape("rect", { x, y, w: bw, h, fill: { color: WHITE }, line: { color: BLUE, width: 1 } });
    slide.addText([
      { text: b[0], options: { fontFace: SILK, fontSize: 6.8, color: BLUE, charSpacing: 0.5, breakLine: true } },
      { text: b[1], options: { fontFace: SANS, fontSize: 8, color: INK, lineSpacing: 10.8 } },
    ], { x: x + 0.09, y: y + 0.07, w: bw - 0.18, h: h - 0.14, isTextBox: true, margin: 0,
        align: "left", valign: "top", paraSpaceAfter: 4 });
  });
}

/* =========================== One-pager =========================== */
function buildOnePager() {
  const doc = newDoc("Landfall Pre-seed Brief");
  const s = doc.addSlide();
  s.background = { color: WHITE };
  header(s, "Pre-seed brief");

  // Problem, left column
  label(s, "THE PROBLEM", 0.42, 1.10);
  s.addText("ONE INCIDENT. FIVE INVESTIGATIONS. NOBODY SEES THE OTHER FOUR.",
    { x: 0.42, y: 1.28, w: 5.45, h: 0.52, isTextBox: true, margin: 0,
      fontFace: SILK, bold: true, fontSize: 11.2, color: INK, align: "left", valign: "top", lineSpacing: 15 });
  s.addText("AI didn't fix incident fragmentation. It multiplied it.",
    { x: 0.42, y: 1.86, w: 5.17, h: 0.20, isTextBox: true, margin: 0,
      fontFace: SANS, bold: true, fontSize: 9.6, color: INK, align: "left", valign: "top" });
  s.addText("An alert fires and the response shatters: a Slack channel, a Zoom bridge, and five responders each opening the AI they already work in (Claude Code, Cursor, Copilot). Each investigates in a private session nobody else can see; findings travel by paste, screenshot, and DM. Two responders chase the same hypothesis without knowing it.",
    { x: 0.42, y: 2.12, w: 5.17, h: 0.80, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 8.5, color: INK, align: "left", valign: "top", lineSpacing: 11.2 });
  s.addText("Every manager who needs status breaks an investigator's focus for a picture that is stale by the time it is relayed upward, and every layer of management pays that tax again. Afterward the postmortem is archaeology, dug out of scrollback and five private AI transcripts that closed with five laptops. None of it carries to the next incident.",
    { x: 0.42, y: 2.96, w: 5.17, h: 0.95, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 8.5, color: INK, align: "left", valign: "top", lineSpacing: 11.2 });
  s.addText("In the agent era, context sharing is the coordination problem.",
    { x: 0.42, y: 3.94, w: 5.17, h: 0.20, isTextBox: true, margin: 0,
      fontFace: SANS, bold: true, fontSize: 8.5, color: INK, align: "left", valign: "top" });
  s.addText([
    { text: "TODAY", options: { fontFace: SILK, fontSize: 7.6, color: RED, charSpacing: 0.5 } },
    { text: " · Five invisible investigations.    ", options: { fontFace: SANS, fontSize: 9, color: INK } },
    { text: "WITH LANDFALL", options: { fontFace: SILK, fontSize: 7.6, color: GREEN, charSpacing: 0.5 } },
    { text: " · One room, one live context.", options: { fontFace: SANS, fontSize: 9, color: INK } },
  ], { x: 0.42, y: 4.20, w: 6.6, h: 0.2, isTextBox: true, margin: 0, align: "left", valign: "top" });

  // Sidebar
  s.addShape("line", { x: 5.98, y: 1.30, w: 2.10, h: 0, line: { color: INK, width: 1.5 } });
  label(s, "WHO IT'S FOR", 5.98, 1.42, { size: 7.4 });
  s.addText([
    { text: "Buys: ", options: { bold: true } }, { text: "the VP Engineering or Head of SRE who pays the status tax and owns the postmortem.", options: { breakLine: true } },
    { text: "Uses: ", options: { bold: true } }, { text: "SREs, on-call engineers, and incident commanders, plus the AI agents they already bring.", options: { breakLine: true } },
    { text: "Lands: ", options: { bold: true } }, { text: "freemium, with the first responders, via an open-source connector.", options: {} },
  ], { x: 5.98, y: 1.62, w: 2.10, h: 1.6, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 8, color: INK, align: "left", valign: "top", lineSpacing: 11, paraSpaceAfter: 5 });

  // Solution band
  s.addShape("rect", { x: 0, y: 4.48, w: 8.5, h: 2.45, fill: { color: BAND }, line: { type: "none" } });
  s.addShape("line", { x: 0, y: 4.48, w: 8.5, h: 0, line: { color: INK, width: 2 } });
  s.addShape("line", { x: 0, y: 6.93, w: 8.5, h: 0, line: { color: INK, width: 2 } });
  label(s, "THE SOLUTION", 0.42, 4.62);
  s.addText("ONE LIVE WAR ROOM, FROM FIRST ALERT TO ALL-CLEAR.",
    { x: 1.72, y: 4.59, w: 6.4, h: 0.2, isTextBox: true, margin: 0,
      fontFace: SILK, bold: true, fontSize: 10.6, color: INK, align: "left", valign: "top" });
  s.addText([
    { text: "Humans and AI agents work as one crew, in the open. Talk or type: voice conversation is built into every room alongside chat, and both feed one timeline. Leads branch into sub-investigations with their own dashboards, artifacts upload straight into the room, and Slack, Teams and Zoom stay wired in. ", options: {} },
    { text: "Detection tools find the issue; Landfall keeps everyone, human and agent, synchronized on one timeline while they resolve it.", options: { bold: true } },
    { text: " It never changes production itself: agents propose, a permitted human executes. The room opens itself from the alert you already have, so ", options: {} },
    { text: "responders never have to remember a new tool in the middle of an outage.", options: { bold: true } },
  ], { x: 0.42, y: 4.87, w: 7.66, h: 0.72, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 8.5, color: INK, align: "left", valign: "top", lineSpacing: 11.2 });
  pillarBoxes(s, [
    ["BRING YOUR OWN AGENT", "One open-source connector brings each responder's own AI (Claude Code, Cursor, Copilot) into the room. Nobody changes tools."],
    ["STATUS WITHOUT THE INTERRUPT", "Managers read live impact, hypothesis, fixes and ETA straight from the room, and the timeline compiles into the postmortem draft."],
    ["GENERATIVE CANVAS", "The incident dashboard materializes from the signals this incident touches, read-only. Every sub-investigation gets its own."],
    ["INCIDENT MEMORY", "Findings are corroborated (agents can never outvote the humans), then kept. The next crew starts ahead."],
  ], 5.68, 1.12);

  // Lower two columns
  const LW = 3.62, RXX = 4.46, RW = 3.62;
  label(s, "WHY NOW", 0.42, 7.10, { size: 7.6 });
  s.addText("The AI SREs (Resolve.ai at a $1B valuation, Datadog's Bits AI) find the issue first, and every responder now arrives with their own agent. The resolution that follows is what nobody owns.",
    { x: 0.42, y: 7.24, w: LW, h: 0.62, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.5, color: INK, valign: "top", lineSpacing: 11.2 });
  label(s, "WHY WE WIN", 0.42, 7.94, { size: 7.6 });
  s.addText("incident.io and Rootly own the Slack-channel room, where an AI is one more solo investigator, and a chat stream can't hold what shared investigation needs: a live canvas, corroborated findings, a queryable timeline. Every incumbent ships its own investigation agent, so none can be neutral about the agent a responder brings; that neutrality is the product.",
    { x: 0.42, y: 8.08, w: LW, h: 1.0, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.5, color: INK, valign: "top", lineSpacing: 11.2 });
  label(s, "MARKET & BUSINESS MODEL", 0.42, 9.12, { size: 7.6, w: 3.2 });
  s.addText("~$4.5B incident-management software, priced per responder: the wedge expands with AI-agent adoption, not telemetry volume. Freemium up to a seat and incident threshold; Premium unlocks the security tier (SSO/SCIM, RBAC, audit); Enterprise adds self-hosted deployment. Landed bottom-up by an open-source connector.",
    { x: 0.42, y: 9.26, w: LW, h: 0.85, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.5, color: INK, valign: "top", lineSpacing: 11.2 });

  label(s, "TRACTION", RXX, 7.10, { size: 7.6 });
  s.addShape("rect", { x: RXX, y: 7.24, w: RW, h: 1.02, fill: { color: BAND }, line: { color: INK, width: 1.2 } });
  s.addText("Live and demoable today: a war room with voice and chat in one thread, where Beacon and responders' own agents investigate one incident in shared context on connected AWS and observability accounts, read-only. Two design-partner conversations active, two more queued.",
    { x: RXX + 0.12, y: 7.34, w: RW - 0.24, h: 0.84, isTextBox: true, margin: 0,
      fontFace: SANS, bold: true, fontSize: 8.3, color: INK, valign: "top", lineSpacing: 11.4 });
  label(s, "FIELD VALIDATION", RXX, 8.42, { size: 7.6 });
  s.addText("The incident-response team at a global-scale tech company confirmed the pain: their highest-severity outage took the company down for hours, and the postmortem couldn't reconstruct what fixed it. They are attempting an internal build, a spend only their scale affords.",
    { x: RXX, y: 8.56, w: RW, h: 0.80, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.5, color: INK, valign: "top", lineSpacing: 11.2 });
  s.addText("Shipped: multi-tenant, SSO/SCIM, RBAC, hash-chained audit, realtime rooms. Agents propose; a permitted human executes.",
    { x: RXX, y: 9.42, w: RW, h: 0.40, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.5, color: INK, valign: "top", lineSpacing: 11.2 });

  // Footer band
  s.addShape("rect", { x: 0, y: 10.14, w: 8.5, h: 0.86, fill: { color: INK }, line: { type: "none" } });
  label(s, "TEAM", 0.42, 10.24, { size: 7.6, color: CYAN });
  s.addText("Jonathan Pick, founder & CEO. Architected a regulated fintech's multi-region AWS footprint and built its NOC and SOC: SIEM, incident management, escalation, runbooks. Took the company through EY and BDO audits. A decade on call.",
    { x: 0.42, y: 10.38, w: 4.45, h: 0.56, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.1, color: WHITE, valign: "top", lineSpacing: 11 });
  label(s, "THE ASK", 6.94, 10.24, { size: 7.6, color: CYAN, w: 1.14, extra: { align: "right" } });
  s.addText("Raising $2M · 24 months: four design partners in production, first paid teams, and 80% of incident work happening inside the room.",
    { x: 5.05, y: 10.38, w: 3.03, h: 0.42, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.4, color: WHITE, align: "right", valign: "top", lineSpacing: 11.2 });
  s.addText("jhonny@landfalls.ai", { x: 5.9, y: 10.80, w: 2.18, h: 0.15, isTextBox: true, margin: 0,
    fontFace: MONO, fontSize: 8.2, color: CYAN, align: "right", valign: "top" });

  return doc.writeFile({ fileName: path.join(REPO, "pitch", "LandfallOnePager.pptx") });
}

/* =========================== Extended brief =========================== */
function buildBrief() {
  const doc = newDoc("Landfall Pre-seed Brief (Extended)");
  const s = doc.addSlide();
  s.background = { color: WHITE };
  header(s, "Pre-seed brief");

  // Problem left column
  label(s, "THE PROBLEM", 0.42, 1.08);
  s.addText("ONE INCIDENT. FIVE INVESTIGATIONS. NOBODY SEES THE OTHER FOUR.",
    { x: 0.42, y: 1.26, w: 3.75, h: 0.68, isTextBox: true, margin: 0,
      fontFace: SILK, bold: true, fontSize: 10.2, color: INK, valign: "top", lineSpacing: 14 });
  s.addText("AI didn't fix incident fragmentation. It multiplied it. An alert fires and within minutes there is a Slack channel, a Zoom bridge, and five responders each opening the AI assistant they already work in: Claude Code, Cursor, Copilot. Each one investigates in its own private session, and what it learns is shared by paste, screenshot, and DM.",
    { x: 0.42, y: 2.00, w: 3.64, h: 1.05, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.4, color: INK, valign: "top", lineSpacing: 11.6 });
  s.addText("The state of the incident lives nowhere: two responders chase the same hypothesis without knowing it, and a manager chasing status pulls an investigator out of the flow for a picture that is already stale. Afterward the postmortem is archaeology, and none of it carries to the next incident. In the agent era, context sharing is the coordination problem.",
    { x: 0.42, y: 3.10, w: 3.64, h: 1.05, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.4, color: INK, valign: "top", lineSpacing: 11.6 });

  // Right: maps
  const RXX = 4.42, mw = 1.70, mgap = 0.17, mh = mw * 360 / 504;
  [["map-today.png", "TODAY", RED, "Five responders, five investigations. Nobody sees the other four."],
   ["map-with.png", "WITH LANDFALL", GREEN, "One war room, every human and agent on the same live context."]].forEach((m, i) => {
    const x = RXX + i * (mw + mgap);
    s.addImage({ path: path.join(HERE, "assets", m[0]), x, y: 1.08, w: mw, h: mh });
    s.addShape("rect", { x, y: 1.08, w: mw, h: mh, fill: { type: "none" }, line: { color: INK, width: 1.4 } });
    label(s, m[1], x, 1.08 + mh + 0.06, { size: 6.6, color: m[2], w: mw });
    s.addText(m[3], { x, y: 1.08 + mh + 0.20, w: mw, h: 0.52, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 7.9, color: INK, valign: "top", lineSpacing: 10.4 });
  });
  const wy = 1.08 + mh + 0.80;
  s.addShape("line", { x: RXX, y: wy, w: 8.5 - 0.42 - RXX, h: 0, line: { color: INK, width: 1.4 } });
  label(s, "WHO IT'S FOR", RXX, wy + 0.10, { size: 7.2 });
  s.addText("SREs, on-call engineers, and incident responders, plus the managers and stakeholders pulled in. Bought by engineering leadership; lands freemium via an open-source connector; Premium security tier; Enterprise, self-hosted.",
    { x: RXX, y: wy + 0.26, w: 8.5 - 0.42 - RXX, h: 0.55, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 7.9, color: INK, valign: "top", lineSpacing: 10.4 });

  // Product band
  s.addShape("rect", { x: 0, y: 4.30, w: 8.5, h: 2.52, fill: { color: BAND }, line: { type: "none" } });
  s.addShape("line", { x: 0, y: 4.30, w: 8.5, h: 0, line: { color: INK, width: 2 } });
  s.addShape("line", { x: 0, y: 6.82, w: 8.5, h: 0, line: { color: INK, width: 2 } });
  label(s, "THE PRODUCT", 0.42, 4.44);
  s.addText("ONE LIVE WAR ROOM, FROM FIRST ALERT TO ALL-CLEAR.",
    { x: 1.68, y: 4.41, w: 6.4, h: 0.2, isTextBox: true, margin: 0,
      fontFace: SILK, bold: true, fontSize: 10.6, color: INK, valign: "top" });
  s.addText("When something breaks, Landfall spins up a war room: shared chat and voice where humans and AI agents are first-class crew, synchronized on one live timeline. Beacon, the diagnosis agent, investigates out loud and materializes a live dashboard from the evidence it finds; anyone in the room reshapes it with a prompt. Leads branch into sub-investigations with their own dashboards, artifacts upload straight into the room, and everything the room learns flows into the incident memory. Slack and Teams stay wired in: alerts and join links land there, briefs post back.",
    { x: 0.42, y: 4.69, w: 7.66, h: 0.88, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.5, color: INK, valign: "top", lineSpacing: 11.6 });
  pillarBoxes(s, [
    ["GENERATIVE CANVAS", "Live queries against whatever is connected when the incident opens. A renamed metric or new log shape breaks nothing: nothing is pre-built."],
    ["BRING YOUR OWN AGENT", "An open-source connector wires each responder's own AI into the room. No more pasting output into chat."],
    ["INCIDENT MEMORY", "The org's second brain: every closed incident leaves corroborated context, so the next crew through rough sea knows where the obstacles are."],
    ["HUMAN IN THE LOOP", "Agents propose; a permitted human executes. Landfall never touches production, and the timeline compiles itself into the postmortem."],
  ], 5.60, 1.16);

  // Three columns
  const colw = 2.38, C1 = 0.42, C2 = 3.06, C3 = 5.70;
  label(s, "WHY NOW", C1, 6.98, { size: 7.6 });
  s.addText([
    { text: "Every responder now has an AI agent holding its own private slice of the incident; nothing was built for where the coordination problem moved.", options: { breakLine: true } },
    { text: "The AI SREs are validated and well funded: Resolve.ai is a $1B company, and Datadog shipped Bits AI SRE. They find the issue first and hand over the first context; the human investigation that follows is what nobody owns.", options: { breakLine: true } },
    { text: "And teams don't hand AI the fix: production changes stop for review and approval before a permitted human executes. Keeping everyone synchronized through that loop is our home turf.", options: {} },
  ], { x: C1, y: 7.12, w: colw, h: 2.05, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 7.9, color: INK, valign: "top", lineSpacing: 10.7, paraSpaceAfter: 6 });
  s.addShape("rect", { x: C1, y: 9.30, w: colw, h: 0.44, fill: { color: WHITE }, line: { color: BLUE, width: 1 } });
  s.addText([
    { text: "MARKET   ~$4.5B IT incident software", options: { breakLine: true } },
    { text: "ADJACENT ~$19B AIOps, 20%+ CAGR", options: {} },
  ], { x: C1 + 0.10, y: 9.36, w: colw - 0.2, h: 0.34, isTextBox: true, margin: 0,
      fontFace: MONO, fontSize: 7.4, color: BLUE, valign: "top", lineSpacing: 10.5 });

  label(s, "WHERE WE WIN", C2, 6.98, { size: 7.6 });
  s.addText([
    { text: "incident.io and Rootly own today's Slack-channel room, where an AI is one more solo investigator. Landfall is built on primitives a chat stream can't express: a live canvas as shared state, findings the crew corroborates or contests, a timeline every agent can query.", options: { breakLine: true } },
    { text: "The AI SREs find the issue; we don't compete on detection, and Landfall never changes production itself. Every incumbent ships its own agent, so none can be neutral about the one a responder brings; resolution belongs to responders, validating a root cause once instead of five times.", options: { breakLine: true } },
    { text: "And the moat compounds: every closed incident feeds the incident memory, exactly what that outage's postmortem was missing. Every action is audited and human-approved: the room regulated teams can use.", options: {} },
  ], { x: C2, y: 7.12, w: colw, h: 2.65, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 7.9, color: INK, valign: "top", lineSpacing: 10.7, paraSpaceAfter: 6 });

  label(s, "WHAT'S BUILT", C3, 6.98, { size: 7.6 });
  s.addShape("rect", { x: C3, y: 7.12, w: colw, h: 1.28, fill: { color: WHITE }, line: { color: BLUE, width: 1 } });
  s.addText([
    { text: "FIELD VALIDATION", options: { fontFace: SILK, fontSize: 6.6, color: BLUE, charSpacing: 0.5, breakLine: true } },
    { text: "The incident response team at a global-scale tech company confirmed the pain and is attempting an internal build, a spend only their scale affords. That same week their highest-severity outage took the company down for hours, and the postmortem couldn't reconstruct what had fixed it.", options: { fontFace: SANS, fontSize: 7.4, color: INK, lineSpacing: 9.8 } },
  ], { x: C3 + 0.09, y: 7.19, w: colw - 0.18, h: 1.16, isTextBox: true, margin: 0, valign: "top", paraSpaceAfter: 3 });
  s.addText([
    { text: "· Two design-partner conversations active, two more queued.", options: { breakLine: true } },
    { text: "· A war room live today: voice and chat in one thread, timeline captured as it happens.", options: { breakLine: true } },
    { text: "· Multi-tenant: SSO/SCIM, RBAC, audit trail, realtime rooms, billing.", options: { breakLine: true } },
    { text: "· Beacon investigates connected AWS and observability accounts, read-only.", options: {} },
  ], { x: C3, y: 8.50, w: colw, h: 1.45, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 7.9, color: INK, valign: "top", lineSpacing: 10.7, paraSpaceAfter: 4 });

  // Footer band
  s.addShape("rect", { x: 0, y: 10.06, w: 8.5, h: 0.94, fill: { color: INK }, line: { type: "none" } });
  label(s, "TEAM", 0.42, 10.16, { size: 7.4, color: CYAN });
  s.addText("Jonathan Pick, founder & CEO: infrastructure architect, a decade on call. Built a regulated fintech's NOC and SOC and took it through EY and BDO audits.",
    { x: 0.42, y: 10.30, w: 3.35, h: 0.56, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.1, color: WHITE, valign: "top", lineSpacing: 11 });
  label(s, "THE ASK", 4.06, 10.16, { size: 7.4, color: CYAN });
  s.addText("Raising $2M: four design partners to production, first paid teams.",
    { x: 4.06, y: 10.30, w: 1.85, h: 0.5, isTextBox: true, margin: 0, fontFace: SANS, fontSize: 8.1, color: WHITE, valign: "top", lineSpacing: 11 });
  s.addText([
    { text: "TWO LANDFALLS,", options: { breakLine: true } },
    { text: "ONE VOYAGE.", options: {} },
  ], { x: 6.20, y: 10.14, w: 1.9, h: 0.34, isTextBox: true, margin: 0,
      fontFace: SILK, bold: true, fontSize: 7.6, color: WHITE, charSpacing: 0.5, valign: "top", lineSpacing: 10.5 });
  s.addText("The storm hits the coast. The sailor sights the shore. We live in between.",
    { x: 6.20, y: 10.52, w: 1.9, h: 0.4, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 7.4, color: LINK, valign: "top", lineSpacing: 10 });

  return doc.writeFile({ fileName: path.join(REPO, "pitch", "LandfallExtendedBrief.pptx") });
}

Promise.all([buildOnePager(), buildBrief()]).then(files => {
  console.log("wrote:", files.join(", "));
}).catch(e => { console.error(e); process.exit(1); });
