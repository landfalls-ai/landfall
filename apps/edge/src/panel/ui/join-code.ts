// join-code.ts — parsing a pasted `/j/<code>` link (Landfall Edge T054).
//
// A PLAIN MODULE, NOT PART OF `JoinFlow.tsx`, and the split is for testing: the
// panel's jest program compiles `.ts`, and the parsing here is the half with
// real edge cases (a link inside angle brackets, a link at the end of a
// sentence, a proxied deployment that mounts the API under a prefix). Keeping it
// renderable-independent means those cases are asserted directly instead of
// through a rendered component.
//
// FORGIVING ABOUT SHAPE, STRICT ABOUT CONTENT. An investigator pastes whatever
// their teammate sent them, mid-incident, one-handed. A bare code, a full URL, a
// URL with a trailing period from the end of a sentence, a URL wrapped in `<>`
// by a mail client — all the same join. What is NOT accepted is anything outside
// the code's own character set, because the value goes straight into a URL path.

/** The opaque short code. Bounded and bare: it becomes a URL path segment, so it
 * must be able to carry an identifier and nothing else. */
export const JOIN_CODE_PATTERN = /^[A-Za-z0-9_-]{6,128}$/;

/**
 * Pull the join code out of whatever was pasted.
 *
 * Returns `undefined` rather than throwing: an unparseable paste is the ordinary
 * case of copying one character too few, and it deserves a message rather than
 * an exception.
 */
export function parseJoinCode(input: string): string | undefined {
  // Strip the wrappers mail and chat clients add, and trailing sentence
  // punctuation. Done BEFORE the URL parse, because `<https://…/j/abc>` is not a
  // URL at all and `https://…/j/abc.` has a code that is not `abc`.
  const cleaned = input.trim().replace(/^[<("']+/, '').replace(/[>)"'.,;]+$/, '');
  if (!cleaned) return undefined;

  if (JOIN_CODE_PATTERN.test(cleaned)) return cleaned;

  try {
    const url = new URL(cleaned);
    // `/j/<code>` anywhere in the path, so a deployment that mounts the API
    // under a prefix still works. The LAST `/j/` wins — a code cannot contain a
    // slash, so whatever follows the final one is the code.
    const match = /\/j\/([^/?#]+)/.exec(url.pathname);
    const code = match?.[1];
    if (code && JOIN_CODE_PATTERN.test(code)) return code;
    return undefined;
  } catch {
    return undefined;
  }
}
