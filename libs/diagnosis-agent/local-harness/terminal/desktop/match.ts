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

/** The AppleScript for typing into Claude: it checks, in the same script and
 * right before sending, that Claude is the frontmost process, and raises an
 * error with a fixed marker when it is not, so no key goes anywhere else.
 * `submit` presses Return after the text. */
export const NOT_FRONTMOST = 'LANDFALL_NOT_FRONTMOST';

export function typeScript(text: string, submit: boolean): string {
  return [
    'tell application "System Events"',
    '  set front to name of first process whose frontmost is true',
    `  if front is not "Claude" then error "${NOT_FRONTMOST}: " & front`,
    `  keystroke ${appleScriptString(text)}`,
    ...(submit ? ['  delay 0.2', '  key code 36'] : []),
    'end tell',
  ].join('\n');
}

export function pressScript(key: string): string {
  const action = keyAction(key);
  return [
    'tell application "System Events"',
    '  set front to name of first process whose frontmost is true',
    `  if front is not "Claude" then error "${NOT_FRONTMOST}: " & front`,
    `  ${'code' in action ? `key code ${action.code}` : `keystroke ${appleScriptString(action.char)}`}`,
    'end tell',
  ].join('\n');
}
