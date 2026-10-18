// fieldHelp.ts: specs/20261018-ui-overhaul (T056, FR-004). Field help used to
// live only in `placeholder={f.help}`, where it vanished on the first keystroke
// and truncated in a narrow box. It now sits in an InfoTip beside the label, and
// the placeholder keeps at most an example value. A value with a REQUIRED format
// (an https URL, "no path", a comma-separated list) is the exception: its format
// stays visible under the field (`formatHintOf`), because a placeholder is gone
// once typing starts and a tooltip never opens on touch. Pure, so it is unit
// tested without a DOM.
import { INFOTIP_MAX_WORDS } from '@landfall/warroom-ui';
import type { ConfigField } from '../../api';

/** Strip the punctuation a sentence puts after a value ("acme-inc." -> "acme-inc"). */
function stripTrailing(token: string): string {
  return token.replace(/[.,;:)\]]+$/, '');
}

/** A bare token reads as a value, not an English word: it has a URL, key or id character, or is an acronym. */
function looksLikeValue(token: string): boolean {
  return /[#:/@=_\-.0-9<]/.test(token) || /^[A-Z]{2,}$/.test(token);
}

/**
 * The example value a help sentence names ("e.g. #incidents", "such as OPS",
 * 'e.g. "Grafana MCP"'), or undefined when it names none. The schema has no
 * `example` field, so the help text is the only place an example exists.
 */
export function exampleOf(help: string | undefined): string | undefined {
  if (!help) return undefined;
  const m = /(?:\be\.g\.|\bsuch as)\s+(?:"([^"]+)"|“([^”]+)”|(\S+))/i.exec(help);
  if (!m) return undefined;
  const quoted = m[1] ?? m[2];
  if (quoted) return quoted.trim();
  const token = stripTrailing(m[3] ?? '');
  return token && looksLikeValue(token) ? token : undefined;
}

/**
 * The help as an InfoTip body: whole when it fits, otherwise cut at the last
 * sentence end inside the limit (or at the limit with an ellipsis). `trimmed`
 * tells the caller to offer a "Learn more" link for the rest.
 */
export function tipText(
  help: string,
  maxWords: number = INFOTIP_MAX_WORDS,
): { text: string; trimmed: boolean } {
  const clean = help.trim().replace(/\s+/g, ' ');
  const words = clean.split(' ');
  if (words.length <= maxWords) return { text: clean, trimmed: false };
  const head = words.slice(0, maxWords).join(' ');
  let cut = -1;
  for (let i = 0; i < head.length; i += 1) {
    if (head[i] !== '.' || (i < head.length - 1 && head[i + 1] !== ' ')) continue;
    const tail = head.slice(Math.max(0, i - 3), i + 1).toLowerCase();
    if (tail === 'e.g.' || tail === 'i.e.') continue;
    cut = i;
  }
  if (cut > 0) return { text: head.slice(0, cut + 1), trimmed: true };
  return { text: `${head.replace(/[,;:]+$/, '')}…`, trimmed: true };
}

/** Shown under a URL field whose help names no format of its own. */
export const URL_FORMAT_HINT = 'A full URL, starting with https://';

/** Help wording that states what shape the value must have, not just what it is for. */
const FORMAT_WORDS = /\b(?:https?|grpcs?):\/\/|\bURL\b|\bscheme\b|\bno path\b|\bcomma-separated\b|\bnumeric\b|\bGUID\b/;

/** A help text as sentences, without cutting at "e.g." or "i.e.". */
function sentencesOf(help: string): string[] {
  const clean = help.trim().replace(/\s+/g, ' ');
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < clean.length; i += 1) {
    if (clean[i] !== '.' || (i < clean.length - 1 && clean[i + 1] !== ' ')) continue;
    const tail = clean.slice(Math.max(0, i - 3), i + 1).toLowerCase();
    if (tail === 'e.g.' || tail === 'i.e.') continue;
    out.push(clean.slice(start, i + 1));
    start = i + 2;
  }
  if (start < clean.length) out.push(clean.slice(start));
  return out;
}

/**
 * The short line to keep visible under a field whose value has a required
 * format, or undefined. It is the sentence of the help that states the format
 * (the first one naming a scheme, "no path", a numeric or comma-separated
 * value), and for a URL field whose help names none, a plain "full URL" line.
 * Secrets keep the vault line and selects list their options, so neither gets
 * one. The longer help stays in the InfoTip.
 */
export function formatHintOf(field: Pick<ConfigField, 'type' | 'help'>): string | undefined {
  if (field.type === 'secret' || field.type === 'select' || field.type === 'boolean') return undefined;
  const named = field.help ? sentencesOf(field.help).find((sentence) => FORMAT_WORDS.test(sentence)) : undefined;
  if (named) return named;
  return field.type === 'url' ? URL_FORMAT_HINT : undefined;
}
