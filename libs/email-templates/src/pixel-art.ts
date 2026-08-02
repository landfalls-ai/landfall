/**
 * Renders the brand's pixel sprites as email-safe HTML tables.
 *
 * The marketing site draws them as inline SVG. Email cannot: Gmail and Outlook
 * strip SVG outright, and every major client blocks remote images until the
 * reader opts in — so an `<img>`-based mark is absent at exactly the moment
 * the message has to look like it came from us. A grid of background-coloured
 * table cells is neither an image nor a stylesheet, so nothing blocks it, it
 * survives Outlook's Word renderer, and a sprite is literally a grid of
 * coloured squares to begin with.
 */

/** One row is a list of `[colour, runLength]` pairs; `null` is transparent. */
export type SpriteRun = [string | null, number];

export interface Sprite {
  /** Width in sprite pixels (not CSS pixels). */
  width: number;
  /** Height in sprite pixels. */
  height: number;
  /** Accessible label — screen readers announce this in place of the grid. */
  alt: string;
  rows: SpriteRun[][];
}

export interface SpriteOptions {
  /** CSS pixels per sprite pixel. */
  scale: number;
  /**
   * Colour painted behind transparent runs. Transparent cells inherit the
   * surrounding background in every client that honours it, but Outlook's
   * renderer sometimes paints table cells white — passing the surface colour
   * here removes the guesswork.
   */
  background?: string;
}

/**
 * A sprite as a `<table>`: one `<tr>` per sprite row, one `<td colspan>` per
 * run of same-coloured pixels. Run-length encoding is what keeps the mascot at
 * a few KB rather than one cell per pixel — Gmail clips a message body at
 * ~102KB and these sprites ride along with every send.
 *
 * Two details are load-bearing and easy to lose:
 *
 * - The **ruler row**. A run-length table has a different number of cells in
 *   every row, and HTML's column model then has nothing to align them to — the
 *   browser reflows each row independently and the sprite shears. A leading
 *   zero-height row of `width` single-pixel cells pins the column grid, and
 *   every pixel run spans it with `colspan`.
 * - **`font-size:0;line-height:0`** on the cells. A table cell with no text
 *   still reserves a text line in most clients, which would stretch each row
 *   past `scale` and stretch the sprite vertically.
 */
export function renderSprite(sprite: Sprite, { scale, background }: SpriteOptions): string {
  const totalWidth = sprite.width * scale;
  const empty = 'padding:0;margin:0;font-size:0;line-height:0';

  const ruler =
    `<tr style="height:0;${empty}">` +
    Array.from(
      { length: sprite.width },
      () => `<td width="${scale}" height="0" style="width:${scale}px;height:0;${empty}"></td>`,
    ).join('') +
    `</tr>`;

  const rows = sprite.rows
    .map((runs) => {
      const cells = runs
        .map(([colour, length]) => {
          const width = length * scale;
          const fill = colour ?? background;
          const style = `width:${width}px;height:${scale}px;${empty}${fill ? `;background-color:${fill}` : ''}`;
          const bgcolor = fill ? ` bgcolor="${fill}"` : '';
          return `<td colspan="${length}" width="${width}" height="${scale}"${bgcolor} style="${style}"></td>`;
        })
        .join('');
      return `<tr style="height:${scale}px;${empty}">${cells}</tr>`;
    })
    .join('');

  return (
    `<table role="img" aria-label="${escapeAttribute(sprite.alt)}" border="0" cellpadding="0"` +
    ` cellspacing="0" width="${totalWidth}"` +
    ` style="border-collapse:collapse;table-layout:fixed;mso-table-lspace:0;mso-table-rspace:0;` +
    `width:${totalWidth}px;height:${sprite.height * scale}px;font-size:0;line-height:0">` +
    `<tbody>${ruler}${rows}</tbody></table>`
  );
}

/** Escapes a string for use inside a double-quoted HTML attribute. */
export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
