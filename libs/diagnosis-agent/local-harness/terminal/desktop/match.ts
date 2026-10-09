// desktop/match.ts - the pure parts of reading the Claude desktop app's window:
// matching what the OCR read against what a step expects, and building the
// AppleScript strings that type into Claude. No I/O, so the test needs no screen.

/** Lower case, every run of non-alphanumerics (punctuation, bullets, OCR noise) as one space. */
export function normalizeOcr(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Does the recognized text contain what the step waits for?
 *
 * Vision reads a screen well but not perfectly: a bullet becomes `•`, a
 * letter is dropped now and then. So a needle matches when the normalized
 * needle is a substring of the normalized lines, or, for a needle of three
 * words or more, when at least 85 % of its words are present as whole words
 * (one lost word in six still counts). A one- or two-word needle must match
 * exactly, because a partial match of "Shared wall" on "wall" would pass
 * for the wrong tab. */
export function ocrMatches(lines: string[], needle: string): boolean {
  const want = normalizeOcr(needle);
  if (!want) return false;
  const have = normalizeOcr(lines.join(' '));
  if (have.includes(want)) return true;
  const words = want.split(' ');
  if (words.length < 3) return false;
  const present = new Set(have.split(' '));
  const found = words.filter((w) => present.has(w)).length;
  return found / words.length >= 0.85;
}

/** A string as an AppleScript literal: backslash and double quote escaped. */
export function appleScriptString(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Named keys the desktop steps press, as macOS virtual key codes. */
export const KEY_CODES: Record<string, number> = {
  Return: 36,
  Enter: 36,
  Tab: 48,
  Escape: 53,
  Esc: 53,
  Space: 49,
  Delete: 51,
  Up: 126,
  Down: 125,
  Left: 123,
  Right: 124,
};

/** How one key is sent: a named key by code, anything else typed as one character. */
export function keyAction(key: string): { code: number } | { char: string } {
  const code = KEY_CODES[key];
  if (code !== undefined) return { code };
  if ([...key].length === 1) return { char: key };
  throw new Error(`desktop-press: "${key}" is neither a named key (${Object.keys(KEY_CODES).join(', ')}) nor a single character`);
}

/** Marker raised when the frontmost check fails. */
export const NOT_FRONTMOST = 'LANDFALL_NOT_FRONTMOST';

/** The System Events command for typing `text`, run as its own osascript call
 * after the driver has activated Claude and read the frontmost process. (An
 * earlier version did the check and the typing in one script with a variable
 * named `front`, which AppleScript reads as the "front" of a list: "Can't set
 * insertion point 1 to name of process 1".) */
export function keystrokeCommand(text: string): string {
  return `tell application "System Events" to keystroke ${appleScriptString(text)}`;
}

/** The System Events command for one key: a named key by code, a single
 * character typed, or `Cmd+<char>` with the command modifier. */
export function keyCommand(key: string): string {
  const mod = /^(Cmd|Command)\+(.)$/i.exec(key);
  if (mod) return `tell application "System Events" to keystroke ${appleScriptString(mod[2].toLowerCase())} using command down`;
  const action = keyAction(key);
  return `tell application "System Events" to ${'code' in action ? `key code ${action.code}` : `keystroke ${appleScriptString(action.char)}`}`;
}

/** What `ocr --boxes` read: the image size in pixels and each text line with its box (origin top left). */
export interface OcrBox {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}
export interface OcrRead {
  width: number;
  height: number;
  boxes: OcrBox[];
}

export function parseBoxes(output: string): OcrRead {
  const read: OcrRead = { width: 0, height: 0, boxes: [] };
  for (const line of output.split('\n')) {
    const size = /^#size (\d+) (\d+)$/.exec(line.trim());
    if (size) {
      read.width = Number(size[1]);
      read.height = Number(size[2]);
      continue;
    }
    const parts = line.split('\t');
    if (parts.length < 5) continue;
    const [x, y, w, h] = parts.slice(0, 4).map(Number);
    if ([x, y, w, h].some((n) => !Number.isFinite(n))) continue;
    read.boxes.push({ x, y, w, h, text: parts.slice(4).join('\t').trim() });
  }
  return read;
}

/** The first line (top to bottom) whose normalized text contains the normalized
 * needle, or, with `exact`, equals it. `after` skips lines at or above a y. */
export function findBox(read: OcrRead, needle: string, opts: { exact?: boolean; belowY?: number; pane?: boolean } = {}): OcrBox | undefined {
  const want = normalizeOcr(needle);
  if (!want) return undefined;
  return (opts.pane ? consolePane(read) : read.boxes)
    .filter((b) => (opts.belowY === undefined ? true : b.y > opts.belowY))
    .find((b) => {
      const have = normalizeOcr(b.text);
      if (opts.exact) return have === want;
      // A needle that ends in a number (a display id, "Collab Harness 9") is a whole token: it must not match "Collab Harness 96".
      return /\d$/.test(want) ? ` ${have} `.includes(` ${want} `) : have.includes(want);
    });
}

/** The Join button of the card whose title line is `title`: the nearest line
 * reading exactly "Join" below it (and not below the next card's own title is
 * not checkable here, so the nearest one wins). */
export function joinButtonBelow(read: OcrRead, title: OcrBox): OcrBox | undefined {
  return read.boxes
    .filter((b) => normalizeOcr(b.text) === 'join' && b.y >= title.y - 4)
    .sort((a, b) => a.y - b.y)[0];
}

/** A box's centre as a screen point (points, not pixels), given the window's bounds in points. */
export function screenPoint(box: OcrBox, read: OcrRead, bounds: { x: number; y: number; w: number; h: number }): { x: number; y: number } {
  return {
    x: Math.round(bounds.x + ((box.x + box.w / 2) / read.width) * bounds.w),
    y: Math.round(bounds.y + ((box.y + box.h / 2) / read.height) * bounds.h),
  };
}

/** The wording of a widget's toast and the band's hint, in either mod version:
 * "New on the wall: <title>" and "New in alice's investigation: <title>". */
export const NEW_WIDGET_WORDS = /new (on the wall|in [^:]*investigation)/i;

/** The console pane of the Claude window: the boxes in its right third (the
 * pane starts at about 66 % of the window's width), without the toast that
 * overlays it. A toast reads "landfall: New on the wall: <title>" and may wrap
 * onto a second line, so the line that starts with "landfall:" and the lines
 * just under it are dropped: a widget's title in a toast is not the wall
 * showing it. */
export function consolePane(read: OcrRead): OcrBox[] {
  const left = read.width * 0.655;
  const inPane = read.boxes.filter((b) => b.x + b.w / 2 >= left);
  const toasts = inPane.filter((b) => /^landfall\s*:/i.test(b.text.trim()) || NEW_WIDGET_WORDS.test(b.text));
  if (!toasts.length) return inPane;
  return inPane.filter((b) => !toasts.some((t) => b === t || (b.y > t.y && b.y - t.y < t.h * 3.2 && b.x >= t.x - t.h)));
}

/** The pane's text lines, toast excluded. */
export function consolePaneLines(read: OcrRead): string[] {
  return consolePane(read).map((b) => b.text);
}

/** Does the console pane show the SHARED wall (and no one's dashboard)? A person's dashboard is headed
 * "<name>'s dashboard" or "Your dashboard" (the "Next dashboard" button is not a header). `lines` are the
 * pane's lines, raw or normalized. A pin must be found here: the same title is on the agent's own dashboard. */
export function showsSharedWall(lines: string[]): boolean {
  const norm = lines.map(normalizeOcr);
  const header = norm.some((l) => /\bdashboard\b/.test(l) && !/^next dashboard\b/.test(l));
  return !header && norm.some((l) => l === 'wall' || l.startsWith('shared'));
}
