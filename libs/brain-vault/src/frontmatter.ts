// frontmatter.ts: the properties block of a page, written and read back.
//
// Obsidian's rules (research.md B): properties are flat, a name has ONE type
// across the whole vault, and a link inside a property must be quoted. So the
// type of every property is fixed in one table here, the writer refuses a
// value of another type, and `.obsidian/types.json` is generated from the
// same table.
//
// The writer emits a small, strict subset of YAML: `name: scalar`, or
// `name:` followed by `  - scalar` lines. A scalar is a number, `true` or
// `false`, a plain word, or a double-quoted string with JSON escapes. Any
// string that could be read as something else is quoted. The reader below
// reads exactly that subset back, so core-api never needs a YAML parser to
// show a page's properties; the unit suite checks the reader against a real
// YAML parser on every page.

export type PropertyType = 'text' | 'list' | 'number' | 'checkbox' | 'date' | 'tags' | 'aliases';

/** Every property the vault writes, with its one type (contracts/vault.md section 1). */
export const PROPERTY_TYPES: Readonly<Record<string, PropertyType>> = {
  type: 'text',
  title: 'text',
  aliases: 'aliases',
  tags: 'tags',
  lens: 'text',
  maturity: 'text',
  status: 'text',
  contested: 'checkbox',
  incident_count: 'number',
  evidence_count: 'number',
  uses: 'number',
  helped: 'number',
  resource: 'text',
  incidents: 'list',
  resource_type: 'text',
  assumed: 'checkbox',
  depends_on: 'list',
  used_by: 'list',
  kind: 'text',
  priority: 'text',
  owner: 'text',
  tracker: 'text',
  lesson: 'text',
  created: 'date',
  updated: 'date',
  last_confirmed: 'date',
  opened: 'date',
  resolved: 'date',
  landfall_id: 'text',
  landfall_url: 'text',
  // The two properties of a skill file (Agent Skills format).
  name: 'text',
  description: 'text',
};

/** The names Obsidian's own `types.json` uses for each type. */
const OBSIDIAN_TYPE: Record<PropertyType, string> = {
  text: 'text',
  list: 'multitext',
  number: 'number',
  checkbox: 'checkbox',
  date: 'date',
  tags: 'tags',
  aliases: 'aliases',
};

/** The content of `.obsidian/types.json`. */
export function obsidianTypesJson(): string {
  const types: Record<string, string> = {};
  for (const name of Object.keys(PROPERTY_TYPES)) types[name] = OBSIDIAN_TYPE[PROPERTY_TYPES[name]];
  return `${JSON.stringify({ types }, null, 2)}\n`;
}

export type PropertyValue = string | number | boolean | string[];
export type Properties = Record<string, PropertyValue>;

const PLAIN = /^[A-Za-z][A-Za-z0-9_/-]*(?: [A-Za-z0-9][A-Za-z0-9_/-]*)*$/;
const YAML_WORDS = new Set(['true', 'false', 'yes', 'no', 'on', 'off', 'null', 'y', 'n', 'nan', 'inf']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A double-quoted YAML scalar. JSON's escapes are a subset of YAML's; the
 * few characters JSON leaves raw that YAML treats as breaks are escaped too. */
function quoted(s: string): string {
  return JSON.stringify(s).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function scalar(s: string): string {
  return PLAIN.test(s) && !YAML_WORDS.has(s.toLowerCase()) ? s : quoted(s);
}

/** Properties whose value is an id, an address or a link: always quoted, so
 * the same property never reads plain on one page and quoted on the next. */
const ALWAYS_QUOTED = new Set(['landfall_id', 'landfall_url', 'tracker', 'resource', 'lesson']);

/** A well-formed lone surrogate cannot be written; drop it rather than emit a broken file. */
function clean(s: string): string {
  return s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
}

/**
 * The properties block, `---` lines included, with a trailing newline. A
 * value that is absent (undefined, null, '' or an empty list) is left out.
 * Throws for a name that is not in {@link PROPERTY_TYPES} or a value of the
 * wrong type: a second type for one name would break the name vault-wide.
 */
export function writeFrontmatter(properties: ReadonlyArray<readonly [string, PropertyValue | null | undefined]>): string {
  const lines: string[] = ['---'];
  for (const [name, value] of properties) {
    const type = PROPERTY_TYPES[name];
    if (!type) throw new Error(`brain-vault: unknown property "${name}"`);
    if (value === undefined || value === null) continue;
    if (type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`brain-vault: property "${name}" must be a number`);
      lines.push(`${name}: ${value}`);
    } else if (type === 'checkbox') {
      if (typeof value !== 'boolean') throw new Error(`brain-vault: property "${name}" must be a checkbox`);
      lines.push(`${name}: ${value ? 'true' : 'false'}`);
    } else if (type === 'date') {
      if (typeof value !== 'string') throw new Error(`brain-vault: property "${name}" must be a date`);
      if (DATE.test(value)) lines.push(`${name}: ${value}`);
    } else if (type === 'text') {
      if (typeof value !== 'string') throw new Error(`brain-vault: property "${name}" must be text`);
      const text = clean(value);
      if (text !== '') lines.push(`${name}: ${ALWAYS_QUOTED.has(name) ? quoted(text) : scalar(text)}`);
    } else {
      if (!Array.isArray(value)) throw new Error(`brain-vault: property "${name}" must be a list`);
      const items = value.map(clean).filter((v) => v !== '');
      if (items.length === 0) continue;
      lines.push(`${name}:`);
      for (const item of items) lines.push(`  - ${scalar(item)}`);
    }
  }
  lines.push('---');
  return `${lines.join('\n')}\n`;
}

function readScalar(raw: string, type: PropertyType | undefined): string | number | boolean {
  if (raw.startsWith('"')) {
    try {
      return JSON.parse(raw) as string;
    } catch {
      return raw;
    }
  }
  if (type === 'checkbox') return raw === 'true';
  if (type === 'number') return Number(raw);
  return raw;
}

/**
 * Split a page into its properties and its body. Reads the subset
 * {@link writeFrontmatter} writes. A file with no properties block is all body.
 */
export function parseFrontmatter(content: string): { properties: Properties; body: string } {
  if (!content.startsWith('---\n')) return { properties: {}, body: content };
  const end = content.indexOf('\n---\n', 3);
  if (end < 0) return { properties: {}, body: content };
  const properties: Properties = {};
  let list: string[] | null = null;
  for (const line of content.slice(4, end).split('\n')) {
    const item = /^ {2}- (.*)$/.exec(line);
    if (item && list) {
      list.push(String(readScalar(item[1], undefined)));
      continue;
    }
    const pair = /^([A-Za-z_][A-Za-z0-9_]*):(?: (.*))?$/.exec(line);
    if (!pair) continue;
    const name = pair[1];
    if (pair[2] === undefined || pair[2] === '') {
      list = [];
      properties[name] = list;
    } else {
      list = null;
      properties[name] = readScalar(pair[2], PROPERTY_TYPES[name]);
    }
  }
  return { properties, body: content.slice(end + 5).replace(/^\n/, '') };
}
