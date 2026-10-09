#!/usr/bin/env node
/*
 * Generate the investor pitch deck:  pitch/LandfallPitchDeck.pptx
 *
 * 12 slides, 16:9, editable in Apple Keynote (opens .pptx natively) or
 * PowerPoint. Same design system as the one-pager / extended brief:
 * navy bands, Silkscreen display, IBM Plex Sans body, IBM Plex Mono
 * metadata, pixel maps and the anchor mark. Copy follows the latest
 * one-pager (2026-08-29 upload) verbatim wherever a slide allows;
 * the extended brief supplies the moat, market adjacency and closing
 * line. Fonts are vendored in ./fonts (install on the editing machine
 * or Keynote will substitute).
 *
 * Style rule (binding): no em dashes, arrows, or decorative symbols
 * beyond the middot separators the original design already used.
 *
 * Usage: node pitch/one_pager/generate_pitch_deck.js
 */
const pptxgen = require("pptxgenjs");
const path = require("path");

const HERE = __dirname;
const REPO = path.resolve(HERE, "..", "..");
const OUT = path.join(REPO, "pitch", "LandfallPitchDeck.pptx");

const INK = "04122E", BLUE = "0043CE", BAND = "EDF5FF", PALE = "EEF4FF",
      LINK = "D0E2FF", RED = "FA4D56", GREEN = "0E6027", CYAN = "3DDBD9",
      WHITE = "FFFFFF", GREY = "5B6472";
const SILK = "Silkscreen", SANS = "IBM Plex Sans", MONO = "IBM Plex Mono";

const W = 10, H = 5.625, MX = 0.55; // 16:9 canvas, side margin

const doc = new pptxgen();
doc.layout = "LAYOUT_16x9";
doc.author = "Jonathan Pick";
doc.title = "Landfall Pitch Deck";

let slideNo = 0;
function newSlide(bg) {
  const s = doc.addSlide();
  s.background = { color: bg };
  slideNo += 1;
  return s;
}

/* Footer strip on content slides: anchor + wordmark left, page no right. */
function footer(s, dark) {
  const fg = dark ? PALE : GREY;
  s.addImage({ path: path.join(HERE, "assets", dark ? "anchor-dark.png" : "anchor.png"), x: MX, y: H - 0.34, w: 0.16, h: 0.16 });
  s.addText("LANDFALL", { x: MX + 0.24, y: H - 0.38, w: 1.6, h: 0.24, isTextBox: true, margin: 0,
    fontFace: SILK, bold: true, fontSize: 9, charSpacing: 1.5, color: fg, align: "left", valign: "middle" });
  s.addText(String(slideNo).padStart(2, "0"), { x: W - MX - 0.6, y: H - 0.38, w: 0.6, h: 0.24,
    isTextBox: true, margin: 0, fontFace: MONO, fontSize: 9, color: fg, align: "right", valign: "middle" });
}

/* Small Silkscreen section label, the design system's kicker. */
function kicker(s, text, x, y, opts = {}) {
  s.addText(text, { x, y, w: opts.w || 4.5, h: 0.24, isTextBox: true, margin: 0,
    fontFace: SILK, fontSize: opts.size || 11, charSpacing: 1.5,
    color: opts.color || BLUE, align: opts.align || "left", valign: "top" });
}

/* Silkscreen display headline. */
function headline(s, text, x, y, w, opts = {}) {
  s.addText(text, { x, y, w, h: opts.h || 1.0, isTextBox: true, margin: 0,
    fontFace: SILK, bold: true, fontSize: opts.size || 22, charSpacing: 0.5,
    color: opts.color || INK, align: opts.align || "left", valign: "top",
    lineSpacing: opts.lineSpacing || (opts.size || 22) * 1.25 });
}

/* ============================ 1 · TITLE ============================ */
{
  const s = newSlide(INK);
  s.addImage({ path: path.join(REPO, "beacon-org-icon.png"), x: W - 1.45, y: 0.45, w: 0.95, h: 0.95 });
  s.addImage({ path: path.join(HERE, "assets", "anchor-dark.png"), x: MX, y: 1.52, w: 0.5, h: 0.5 });
  s.addText("LANDFALL", { x: MX + 0.68, y: 1.38, w: 7.6, h: 0.85, isTextBox: true, margin: 0,
    fontFace: SILK, bold: true, fontSize: 46, charSpacing: 3, color: WHITE, align: "left", valign: "middle" });
  s.addText("An incident scatters your team across five surfaces and five AI agents.\nLandfall pulls the whole response into one live war room.",
    { x: MX, y: 2.55, w: 8.2, h: 0.95, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 17, color: PALE, align: "left", valign: "top", lineSpacing: 25 });
  s.addText("ONE INCIDENT. ONE CONTEXT. ONE ROOM.", { x: MX, y: 3.68, w: 8.2, h: 0.3,
    isTextBox: true, margin: 0, fontFace: SILK, fontSize: 13, charSpacing: 1,
    color: CYAN, align: "left", valign: "top" });
  s.addText([
    { text: "Pre-seed · August 2026", options: { color: PALE, breakLine: true } },
    { text: "landfalls.ai", options: { color: LINK, breakLine: true } },
    { text: "jhonny@landfalls.ai", options: { color: LINK } },
  ], { x: MX, y: 4.35, w: 4.0, h: 0.85, isTextBox: true, margin: 0,
      fontFace: MONO, fontSize: 12, align: "left", valign: "top", lineSpacing: 19 });
  s.addText("Jonathan Pick · Founder & CEO", { x: W - MX - 4.0, y: 4.98, w: 4.0, h: 0.3,
    isTextBox: true, margin: 0, fontFace: MONO, fontSize: 11, color: PALE, align: "right", valign: "top" });
  s.addNotes("Landfall: one live war room for the whole incident response, humans and their AI agents together. Pre-seed, August 2026.");
}

/* ============================ 2 · PROBLEM ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "THE PROBLEM", MX, 0.42);
  headline(s, "ONE INCIDENT. FIVE INVESTIGATIONS.\nNOBODY SEES THE OTHER FOUR.", MX, 0.72, 8.9, { size: 21, h: 0.95 });
  s.addText("AI didn't fix incident fragmentation. It multiplied it.",
    { x: MX, y: 1.78, w: 5.35, h: 0.3, isTextBox: true, margin: 0,
      fontFace: SANS, bold: true, fontSize: 14, color: INK, align: "left", valign: "top" });
  s.addText([
    { text: "An alert fires and the response shatters: a Slack channel, a Zoom bridge, and five responders each opening the AI they already work in (Claude Code, Cursor, Copilot). Each investigates in a private session nobody else can see; findings travel by paste, screenshot, and DM. Two responders chase the same hypothesis without knowing it.", options: { breakLine: true } },
    { text: "Every manager who needs status breaks an investigator's focus for a picture that is stale by the time it is relayed upward, and every layer of management pays that tax again.", options: { breakLine: true } },
    { text: "Afterward the postmortem is archaeology, dug out of scrollback and five private AI transcripts that closed with five laptops. None of it carries to the next incident.", options: {} },
  ], { x: MX, y: 2.14, w: 5.5, h: 2.62, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 11, color: INK, align: "left", valign: "top",
      lineSpacing: 15, paraSpaceAfter: 7 });
  s.addText("In the agent era, context sharing is the coordination problem.",
    { x: MX, y: 4.84, w: 5.5, h: 0.32, isTextBox: true, margin: 0,
      fontFace: SANS, italic: true, bold: true, fontSize: 12, color: BLUE, align: "left", valign: "top" });
  // Right: the TODAY pixel map
  s.addShape("rect", { x: 6.25, y: 1.78, w: 3.2, h: 3.0, fill: { color: BAND }, line: { color: BLUE, width: 1 } });
  s.addImage({ path: path.join(HERE, "assets", "map-today.png"), x: 6.45, y: 1.95, w: 2.8, h: 2.3 });
  s.addText([
    { text: "TODAY", options: { fontFace: SILK, fontSize: 9, color: RED, charSpacing: 1 } },
    { text: " · Five invisible investigations.", options: { fontFace: SANS, fontSize: 10, color: INK } },
  ], { x: 6.45, y: 4.32, w: 2.8, h: 0.3, isTextBox: true, margin: 0, align: "left", valign: "top" });
  footer(s, false);
  s.addNotes("The problem is not detection and not the humans' skill. It is that the response fragments across surfaces and private AI sessions, and the context never becomes shared.");
}

/* ============================ 3 · WHY NOW ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "WHY NOW", MX, 0.42);
  headline(s, "THE COORDINATION PROBLEM JUST MOVED.", MX, 0.72, 8.9, { size: 21, h: 0.5 });
  const cards = [
    ["DETECTION IS SOLVED, AND FUNDED", "The AI SREs are validated and well funded: Resolve.ai is a $1B company, and Datadog shipped Bits AI SRE. They find the issue first and hand over the first context.", "$1B", "RESOLVE.AI VALUATION"],
    ["EVERY RESPONDER BRINGS FIVE AGENTS", "Daily agent use among engineers went 47.3% to 80.8% in a year, at a median of five agents each. A six-person bridge now carries 30 to 60 private agent sessions. Nothing was built for where the coordination problem moved.", "80.8%", "ENGINEERS USING AGENTS DAILY"],
    ["THE THESIS IS FUNDED, NOT FOR THIS", "Dust ($40M, Sequoia) and SageOx ($15M, Canaan) both raised in May 2026 to give humans and agents one shared context. Both are async and project-scoped. Nobody holds shared context inside a live incident.", "$55M", "RAISED ON THIS THESIS IN ONE MONTH"],
  ];
  const gap = 0.3, cw = (W - 2 * MX - 2 * gap) / 3, cy = 1.5, ch = 3.15;
  cards.forEach((c, i) => {
    const x = MX + i * (cw + gap);
    s.addShape("rect", { x, y: cy, w: cw, h: ch, fill: { color: BAND }, line: { color: BLUE, width: 1 } });
    s.addText(c[2], { x: x + 0.2, y: cy + 0.15, w: cw - 0.4, h: 0.6, isTextBox: true, margin: 0,
      fontFace: SILK, bold: true, fontSize: 34, color: BLUE, align: "left", valign: "top" });
    s.addText(c[3], { x: x + 0.2, y: cy + 0.8, w: cw - 0.4, h: 0.22, isTextBox: true, margin: 0,
      fontFace: MONO, fontSize: 7.5, charSpacing: 0.5, color: GREY, align: "left", valign: "top" });
    s.addText(c[0], { x: x + 0.2, y: cy + 1.1, w: cw - 0.4, h: 0.55, isTextBox: true, margin: 0,
      fontFace: SILK, fontSize: 9.5, charSpacing: 0.5, color: INK, align: "left", valign: "top", lineSpacing: 13 });
    s.addText(c[1], { x: x + 0.2, y: cy + 1.7, w: cw - 0.4, h: ch - 1.9, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 10.5, color: INK, align: "left", valign: "top", lineSpacing: 14.5 });
  });
  s.addText("The shared, synchronized context behind that resolution is what nobody owns.",
    { x: MX, y: 4.85, w: 8.9, h: 0.3, isTextBox: true, margin: 0,
      fontFace: SANS, italic: true, bold: true, fontSize: 12, color: BLUE, align: "left", valign: "top" });
  footer(s, false);
  s.addNotes("Why now: detection agents are funded and shipping, every responder carries an agent, and nobody synchronizes the context between them into one shared timeline. '0' on the third card: zero products sync it.");
}

/* ============================ 4 · SOLUTION ============================ */
{
  const s = newSlide(INK);
  kicker(s, "THE SOLUTION", MX, 0.42, { color: CYAN });
  headline(s, "ONE LIVE WAR ROOM, FROM FIRST\nALERT TO ALL-CLEAR.", MX, 0.75, 5.4, { size: 21, color: WHITE, h: 1.15 });
  s.addText([
    { text: "Humans and AI agents work as one crew, in the open. Every message, finding, chart and decision lands in one shared timeline instead of being pasted between threads.", options: { breakLine: true } },
    { text: "Leads branch into sub-investigations with their own dashboards, artifacts upload straight into the room, and Slack, Teams and Zoom stay wired in.", options: { breakLine: true } },
    { text: "Detection tools find the issue; Landfall keeps everyone, human and agent, synchronized on one timeline while they resolve it. It never touches production: the crew resolves the incident in their own tools, as they always did.", options: { breakLine: true } },
    { text: "And the room opens from the alert you already have, so there is nothing new to open at 3am.", options: {} },
  ], { x: MX, y: 1.95, w: 5.4, h: 2.9, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 11.5, color: PALE, align: "left", valign: "top",
      lineSpacing: 15.5, paraSpaceAfter: 8 });
  // Right: the WITH LANDFALL pixel map
  s.addShape("rect", { x: 6.35, y: 1.15, w: 3.1, h: 3.35, fill: { color: WHITE }, line: { color: CYAN, width: 1 } });
  s.addImage({ path: path.join(HERE, "assets", "map-with.png"), x: 6.55, y: 1.35, w: 2.7, h: 2.55 });
  s.addText([
    { text: "WITH LANDFALL", options: { fontFace: SILK, fontSize: 9, color: GREEN, charSpacing: 1, breakLine: true } },
    { text: "One room, one live context.", options: { fontFace: SANS, fontSize: 10, color: INK } },
  ], { x: 6.55, y: 3.95, w: 2.7, h: 0.48, isTextBox: true, margin: 0, align: "left", valign: "top", lineSpacing: 13 });
  footer(s, true);
  s.addNotes("The room is the product: one shared timeline every human and agent works from, sub-investigations with their own dashboards, artifact upload, Slack/Teams/Zoom wired in. Landfall never touches production.");
}

/* ============================ 5 · PRODUCT PILLARS ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "THE PRODUCT", MX, 0.42);
  headline(s, "FOUR PRIMITIVES A CHAT STREAM CAN'T EXPRESS.", MX, 0.72, 8.9, { size: 19, h: 0.5 });
  const pillars = [
    ["BRING YOUR OWN AGENT", "One open-source connector brings each responder's own AI (Claude Code, Cursor, Copilot) into the room. Nobody changes tools."],
    ["NOTHING ENTERS UNVETTED", "Every finding and hypothesis is staged and corroborated before it reaches anyone else’s context. An agent’s stated confidence is shown and never counted."],
    ["STATUS WITHOUT THE INTERRUPT", "Managers read live impact, hypothesis, fixes and ETA straight from the room, and the timeline compiles into the postmortem draft."],
    ["INCIDENT MEMORY", "Only what the room admitted is kept. The second brain never remembers a claim the room rejected, and the next crew starts ahead."],
  ];
  const gap = 0.25, cw = (W - 2 * MX - 3 * gap) / 4, cy = 1.5, ch = 3.15;
  pillars.forEach((p, i) => {
    const x = MX + i * (cw + gap);
    s.addShape("rect", { x, y: cy, w: cw, h: ch, fill: { color: WHITE }, line: { color: BLUE, width: 1.25 } });
    s.addShape("rect", { x: x + 0.18, y: cy + 0.22, w: 0.26, h: 0.26, fill: { color: i % 2 ? CYAN : BLUE }, line: { type: "none" } });
    s.addText(p[0], { x: x + 0.18, y: cy + 0.62, w: cw - 0.36, h: 0.62, isTextBox: true, margin: 0,
      fontFace: SILK, fontSize: 9.5, charSpacing: 0.5, color: BLUE, align: "left", valign: "top", lineSpacing: 13 });
    s.addText(p[1], { x: x + 0.18, y: cy + 1.3, w: cw - 0.36, h: ch - 1.5, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 10.5, color: INK, align: "left", valign: "top", lineSpacing: 14.5 });
  });
  footer(s, false);
  s.addNotes("The four pillars: BYOA neutrality, the admission gate (the one nobody else has), status as a read instead of an interrupt, and memory of admitted claims only. The generative canvas moved to the solution slide rather than being claimed as a differentiator, because Datadog Bits Chat generates dashboards from a prompt too.");
}

/* ============================ 6 · TRUST MODEL ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "HOW IT STAYS SAFE", MX, 0.42);
  headline(s, "WE HOLD THE CONTEXT.\nWE NEVER TOUCH YOUR SYSTEMS.", MX, 0.72, 8.9, { size: 21, h: 0.95 });
  const rows = [
    ["READ-ONLY, ALWAYS", "Telemetry is read through a credential proxy. No production credential is ever held and Landfall writes nothing, anywhere. Changes happen in your own tools, exactly as they always did."],
    ["CORROBORATED FINDINGS", "An agent's finding enters the shared context only when other agents corroborate it or a human approves it. Agents can never outvote the humans."],
    ["AUDITED BY DEFAULT", "Hash-chained audit trail, RBAC, SSO/SCIM. The one approval in the product is the comms gate: a human approves a drafted stakeholder update before it is sent."],
  ];
  const cy = 1.95, rh = 0.98;
  rows.forEach((r, i) => {
    const y = cy + i * rh;
    s.addShape("rect", { x: MX, y: y + 0.05, w: 0.28, h: 0.28, fill: { color: i === 1 ? CYAN : BLUE }, line: { type: "none" } });
    s.addText(r[0], { x: MX + 0.5, y, w: 2.85, h: 0.8, isTextBox: true, margin: 0,
      fontFace: SILK, fontSize: 10.5, charSpacing: 0.5, color: BLUE, align: "left", valign: "top", lineSpacing: 14 });
    s.addText(r[1], { x: 3.75, y, w: 5.7, h: 0.85, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 11.5, color: INK, align: "left", valign: "top", lineSpacing: 15.5 });
  });
  footer(s, false);
  s.addNotes("The deliberate counter-position to 'autonomous in 60 seconds' marketing: trust, auditability, and shared situational awareness. This is also what makes Landfall usable by regulated teams.");
}

/* ============================ 7 · TRACTION ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "TRACTION", MX, 0.42);
  headline(s, "LIVE AND DEMOABLE TODAY.", MX, 0.72, 8.9, { size: 21, h: 0.5 });
  s.addText("A war room with chat, a live canvas and one shared timeline, where Beacon, our diagnosis agent, and responders' own agents investigate one incident in shared context on connected AWS and observability accounts, read-only.",
    { x: MX, y: 1.42, w: 8.9, h: 0.75, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 12.5, color: INK, align: "left", valign: "top", lineSpacing: 17 });
  // Left card: shipped platform
  s.addShape("rect", { x: MX, y: 2.4, w: 4.3, h: 2.45, fill: { color: BAND }, line: { color: BLUE, width: 1 } });
  s.addText("SHIPPED", { x: MX + 0.2, y: 2.58, w: 3.9, h: 0.24, isTextBox: true, margin: 0,
    fontFace: SILK, fontSize: 9.5, charSpacing: 1, color: BLUE, align: "left", valign: "top" });
  s.addText([
    { text: "Multi-tenant platform: SSO/SCIM, RBAC, hash-chained audit, realtime rooms, billing", options: { bullet: true, breakLine: true } },
    { text: "Beacon investigates connected AWS and observability accounts, read-only", options: { bullet: true, breakLine: true } },
    { text: "Timeline captured as it happens; read-only throughout, Landfall writes to nothing", options: { bullet: true } },
  ], { x: MX + 0.35, y: 2.9, w: 3.75, h: 1.85, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 10.5, color: INK, align: "left", valign: "top",
      lineSpacing: 14, paraSpaceAfter: 7 });
  // Right card: design partners
  s.addShape("rect", { x: 5.15, y: 2.4, w: 4.3, h: 2.45, fill: { color: WHITE }, line: { color: BLUE, width: 1 } });
  s.addText("DESIGN PARTNERS", { x: 5.35, y: 2.58, w: 3.9, h: 0.24, isTextBox: true, margin: 0,
    fontFace: SILK, fontSize: 9.5, charSpacing: 1, color: BLUE, align: "left", valign: "top" });
  s.addText("2 + 2", { x: 5.35, y: 2.92, w: 3.9, h: 0.8, isTextBox: true, margin: 0,
    fontFace: SILK, bold: true, fontSize: 40, color: INK, align: "left", valign: "top" });
  s.addText("Two design-partner conversations active, two more queued.",
    { x: 5.35, y: 3.85, w: 3.9, h: 0.8, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 11.5, color: INK, align: "left", valign: "top", lineSpacing: 15.5 });
  footer(s, false);
  s.addNotes("Not a prototype: the multi-tenant platform with enterprise auth, audit and realtime rooms is built and integration-tested, and the demo runs on real connected accounts, read-only.");
}

/* ============================ 8 · FIELD VALIDATION ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "FIELD VALIDATION", MX, 0.42);
  headline(s, "THE PAIN IS WORTH AN INTERNAL BUILD.\nONLY THEIR SCALE AFFORDS ONE.", MX, 0.72, 8.9, { size: 19, h: 0.95 });
  s.addShape("rect", { x: MX, y: 1.85, w: 8.9, h: 2.0, fill: { color: BAND }, line: { color: BLUE, width: 1 } });
  s.addText("The incident-response team at a global-scale tech company confirmed the pain: their highest-severity outage took the company down for hours, and the postmortem couldn't reconstruct what fixed it. They are attempting an internal build, a spend only their scale affords.",
    { x: MX + 0.3, y: 2.12, w: 8.3, h: 1.5, isTextBox: true, margin: 0,
      fontFace: SANS, italic: true, fontSize: 14, color: INK, align: "left", valign: "top", lineSpacing: 20 });
  s.addText([
    { text: "Validated with senior engineers and R&D leaders across three companies. ", options: {} },
    { text: "During that outage, an engineer independently called it a classic use case for Landfall.", options: { bold: true } },
  ], { x: MX, y: 4.15, w: 8.9, h: 0.65, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 12, color: INK, align: "left", valign: "top", lineSpacing: 16.5 });
  footer(s, false);
  s.addNotes("The strongest signal: a company at global scale judged this pain worth building internally. Everyone below that scale has the same pain and no build option; that is the market.");
}

/* ============================ 9 · MARKET & BUSINESS MODEL ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "MARKET & BUSINESS MODEL", MX, 0.42);
  headline(s, "PRICED PER RESPONDER. EXPANDS WITH\nAI-AGENT ADOPTION.", MX, 0.72, 8.9, { size: 19, h: 0.95 });
  // Market stat callouts
  s.addText([
    { text: "$45", options: { fontFace: SILK, bold: true, fontSize: 30, color: BLUE, breakLine: true } },
    { text: "per responder, per month. Priced against the collaboration seat (Copilot $30, Agentforce $125), not the paging seat ($19).", options: { fontFace: SANS, fontSize: 10, color: INK } },
  ], { x: MX, y: 1.85, w: 2.6, h: 1.1, isTextBox: true, margin: 0, align: "left", valign: "top", lineSpacing: 15 });
  s.addText([
    { text: "$21.6M", options: { fontFace: SILK, bold: true, fontSize: 30, color: BLUE, breakLine: true } },
    { text: "ARR at 1,000 customers averaging 40 responders. Built bottom-up from seats, never from an analyst TAM.", options: { fontFace: SANS, fontSize: 10, color: INK } },
  ], { x: MX, y: 3.1, w: 2.6, h: 1.1, isTextBox: true, margin: 0, align: "left", valign: "top", lineSpacing: 15 });
  s.addText("The wedge expands with AI-agent adoption, not telemetry volume. Landed bottom-up by an open-source connector.",
    { x: MX, y: 4.25, w: 2.7, h: 1.0, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 10, color: GREY, align: "left", valign: "top", lineSpacing: 13.5 });
  // Tier cards
  const tiers = [
    ["FREEMIUM", "Free up to a seat and incident threshold. First responders land via the open-source connector.", BAND],
    ["PREMIUM", "Unlocks the security tier: SSO/SCIM, RBAC, audit. Per responder, per month.", WHITE],
    ["ENTERPRISE", "Adds self-hosted deployment for regulated and scale environments.", BAND],
  ];
  const gap = 0.25, cw = (9.45 - 3.55 - 2 * gap) / 3, cy = 1.85, ch = 2.95;
  tiers.forEach((t, i) => {
    const x = 3.55 + i * (cw + gap);
    s.addShape("rect", { x, y: cy, w: cw, h: ch, fill: { color: t[2] }, line: { color: BLUE, width: 1 } });
    s.addText(t[0], { x: x + 0.16, y: cy + 0.2, w: cw - 0.32, h: 0.3, isTextBox: true, margin: 0,
      fontFace: SILK, fontSize: 10.5, charSpacing: 1, color: BLUE, align: "left", valign: "top" });
    s.addText(t[1], { x: x + 0.16, y: cy + 0.62, w: cw - 0.32, h: ch - 0.8, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 10.5, color: INK, align: "left", valign: "top", lineSpacing: 14.5 });
  });
  footer(s, false);
  s.addNotes("Deliberately bottom-up. Published AIOps sizings put 2026 anywhere from $14.4B to $47.3B, and one firm sizes all of observability below Datadog own guided revenue, so an analyst TAM here invites a correction from anyone who knows the space. Seat comparables: Slack $15, incident.io $19, Copilot $30, Agentforce from $125. Per-responder pricing means the wedge grows as agent adoption grows; freemium to premium security tier to enterprise self-hosted, landed bottom-up by the open-source connector.");
}

/* ============================ 10 · WHY WE WIN ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "WHY WE WIN", MX, 0.42);
  headline(s, "EVERY INCUMBENT SHIPS ITS OWN AGENT.\nNONE CAN BE NEUTRAL. WE ARE.", MX, 0.72, 8.9, { size: 19, h: 0.95 });
  const cols = [
    ["THE COORDINATORS", "incident.io and Rootly own the Slack-channel room, where an AI is one more solo investigator. A chat stream can't hold what shared investigation needs: a live canvas, corroborated findings, a queryable timeline."],
    ["THE AI SRES AND THE CONTEXT LAYERS", "Resolve.ai, Datadog Bits, Cleric and Traversal race on detection; their findings land in our room like everyone else's. Dust, SageOx and Glen share context for everyday project work, asynchronously. They serve the project. We serve the emergency."],
    ["THE MOAT COMPOUNDS", "Everyone injects shared context. Nobody vets it, because nobody else has an hour in which a wrong shared belief costs money. Neutrality about the agent a responder brings, plus a memory of admitted claims only, is exactly what that outage's postmortem was missing."],
  ];
  const gap = 0.3, cw = (W - 2 * MX - 2 * gap) / 3, cy = 1.85, ch = 2.9;
  cols.forEach((c, i) => {
    const x = MX + i * (cw + gap);
    s.addShape("rect", { x, y: cy, w: cw, h: ch, fill: { color: i === 2 ? INK : BAND }, line: { color: i === 2 ? INK : BLUE, width: 1 } });
    s.addText(c[0], { x: x + 0.18, y: cy + 0.2, w: cw - 0.36, h: 0.3, isTextBox: true, margin: 0,
      fontFace: SILK, fontSize: 10, charSpacing: 1, color: i === 2 ? CYAN : BLUE, align: "left", valign: "top" });
    s.addText(c[1], { x: x + 0.18, y: cy + 0.62, w: cw - 0.36, h: ch - 0.85, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 10.5, color: i === 2 ? PALE : INK, align: "left", valign: "top", lineSpacing: 14.5 });
  });
  footer(s, false);
  s.addNotes("Resolution belongs to responders, validating a root cause once instead of five times. Captive agents are structural for the incumbents, which is why neutrality is defensible.");
}

/* ============================ 11 · TEAM ============================ */
{
  const s = newSlide(WHITE);
  kicker(s, "TEAM", MX, 0.42);
  headline(s, "A DECADE ON CALL, IN EVERY SEAT.", MX, 0.72, 8.9, { size: 21, h: 0.5 });
  s.addShape("rect", { x: MX, y: 1.6, w: 8.9, h: 2.6, fill: { color: BAND }, line: { color: BLUE, width: 1 } });
  s.addImage({ path: path.join(REPO, "beacon-org-icon.png"), x: MX + 0.35, y: 1.95, w: 1.4, h: 1.4 });
  s.addText("JONATHAN PICK · FOUNDER & CEO", { x: 2.4, y: 1.9, w: 6.8, h: 0.28, isTextBox: true, margin: 0,
    fontFace: SILK, fontSize: 11, charSpacing: 1, color: BLUE, align: "left", valign: "top" });
  s.addText([
    { text: "Architected a regulated fintech's multi-region AWS footprint and built its NOC and SOC: SIEM, incident management, escalation, runbooks. Took the company through EY and BDO audits.", options: { breakLine: true } },
    { text: "Owned the whole lifecycle of an incident from every seat: responder, postmortem author, and the manager who needed status.", options: {} },
  ], { x: 2.4, y: 2.3, w: 6.7, h: 1.75, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 12, color: INK, align: "left", valign: "top",
      lineSpacing: 16.5, paraSpaceAfter: 8 });
  s.addText("Solo technical founder; founding engineers are the first hires of this round.",
    { x: MX, y: 4.45, w: 8.9, h: 0.3, isTextBox: true, margin: 0,
      fontFace: SANS, italic: true, fontSize: 11.5, color: GREY, align: "left", valign: "top" });
  footer(s, false);
  s.addNotes("Founder-problem fit: ten years living this exact problem from every seat that touches it, at a regulated company where the audit trail actually mattered.");
}

/* ============================ 12 · THE ASK ============================ */
{
  const s = newSlide(INK);
  kicker(s, "THE ASK", MX, 0.42, { color: CYAN });
  s.addText([
    { text: "RAISING $2M", options: { fontFace: SILK, bold: true, fontSize: 38, color: WHITE, breakLine: true } },
    { text: "24 months of runway", options: { fontFace: MONO, fontSize: 13, color: LINK } },
  ], { x: MX, y: 0.85, w: 5.4, h: 1.4, isTextBox: true, margin: 0, align: "left", valign: "top", lineSpacing: 30 });
  s.addText([
    { text: "Four design partners in production", options: { bullet: true, breakLine: true } },
    { text: "First paid teams", options: { bullet: true, breakLine: true } },
    { text: "80% of incident work happening inside the room", options: { bullet: true } },
  ], { x: MX + 0.15, y: 2.45, w: 5.2, h: 1.4, isTextBox: true, margin: 0,
      fontFace: SANS, fontSize: 13.5, color: PALE, align: "left", valign: "top",
      lineSpacing: 18.5, paraSpaceAfter: 9 });
  s.addText([
    { text: "landfalls.ai", options: { color: LINK, breakLine: true } },
    { text: "jhonny@landfalls.ai", options: { color: LINK } },
  ], { x: MX, y: 4.15, w: 4.0, h: 0.6, isTextBox: true, margin: 0,
      fontFace: MONO, fontSize: 12, align: "left", valign: "top", lineSpacing: 18 });
  // Right: the mascot and the voyage line
  s.addImage({ path: path.join(REPO, "beacon-org-icon.png"), x: 6.9, y: 1.1, w: 1.7, h: 1.7 });
  s.addText("TWO LANDFALLS,\nONE VOYAGE.", { x: 6.15, y: 3.0, w: 3.3, h: 0.75, isTextBox: true, margin: 0,
    fontFace: SILK, bold: true, fontSize: 15, charSpacing: 1, color: WHITE, align: "center", valign: "top", lineSpacing: 20 });
  s.addText("The storm hits the coast. The sailor sights the shore. We live in "
    + "between, the shared chart that keeps the next ship off the reef.",
    { x: 6.15, y: 3.85, w: 3.3, h: 1.2, isTextBox: true, margin: 0,
      fontFace: SANS, italic: true, fontSize: 10.5, color: PALE, align: "center", valign: "top", lineSpacing: 14.5 });
  footer(s, true);
  s.addNotes("$2M pre-seed for 24 months: four design partners in production, first paid teams, and 80% of incident work happening inside the room.");
}

doc.writeFile({ fileName: OUT }).then(() => console.log("wrote " + OUT));
