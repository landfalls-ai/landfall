// terminal/focus.ts - which element of a mod pane holds the keyboard's focus ring.
//
// The Claude Code mod's pane draws the focused element in reverse video, and Tab / Shift+Tab walk the ring (the
// switcher's tabs, the body's buttons, the keys row, the close mark). A person who wants "Enter on bob" presses
// Tab until bob's name is the inverted one. This reads a `tmux capture-pane -e` screen and says which text is
// inverted, so the harness can do the same. Pure, so a test can read it without a terminal.

const SGR = /\x1b\[([0-9;]*)m/g;

/** The text of every reverse-video run on the screen, one string per run, in reading order (colors dropped). */
export function invertedRuns(ansi: string): string[] {
  const runs: string[] = [];
  for (const line of ansi.split('\n')) {
    let inverted = false;
    let current = '';
    let last = 0;
    SGR.lastIndex = 0;
    let m: RegExpExecArray | null;
    const flush = (): void => {
      if (current.trim()) runs.push(current.trim());
      current = '';
    };
    while ((m = SGR.exec(line)) !== null) {
      if (inverted) current += line.slice(last, m.index);
      last = m.index + m[0].length;
      const codes = m[1] === '' ? ['0'] : m[1].split(';');
      for (let i = 0; i < codes.length; i += 1) {
        const c = codes[i];
        if (c === '7') inverted = true;
        else if (c === '27' || c === '0') {
          if (inverted) flush();
          inverted = false;
        } else if (c === '38' || c === '48') {
          // 38;5;n or 38;2;r;g;b: skip the colour's own numbers, they are not attributes.
          i += codes[i + 1] === '5' ? 2 : codes[i + 1] === '2' ? 4 : 0;
        }
      }
    }
    if (inverted) current += line.slice(last);
    flush();
  }
  return runs;
}

const norm = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Does an inverted run on the screen hold `text` (compared without case or punctuation)? */
export function focusIsOn(ansi: string, text: string): boolean {
  const want = norm(text);
  return want !== '' && invertedRuns(ansi).some((r) => norm(r).includes(want));
}
