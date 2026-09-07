// github-permalink.mjs — feature 20260819 follow-up (closes research.md D4's
// documented gap: the live diagnosis-agent could read GitHub source via its
// query_metric tool but had no way to turn that into a codeFinding widget —
// only the edge-consolidation contribution path could).
//
// The permalink is ALWAYS computed here, server-side, from primitives the
// model supplies (owner/repo/ref/path/lineStart/lineEnd) — never accepted
// as a URL string from the model itself. Same trust posture the rest of
// this codebase applies to anything a model could otherwise fabricate (see
// tools.mjs's add_widget: the model proposes structure, never a rendered
// artifact). Mirrors GitHub's own blob-permalink URL scheme exactly:
//   https://github.com/{owner}/{repo}/blob/{ref}/{path}#L{start}-L{end}
// (a single line omits the range: #L{start}).
/** @param {{ owner: string; repo: string; ref: string; path?: string; lineStart?: number; lineEnd?: number }} codeRef */
export function buildGithubPermalink({ owner, repo, ref, path, lineStart, lineEnd }) {
  const base = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeURIComponent(ref)}`;
  const withPath = path
    ? `${base}/${path
        .split('/')
        .filter(Boolean)
        .map((seg) => encodeURIComponent(seg))
        .join('/')}`
    : base;
  if (!lineStart) return withPath;
  const frag = lineEnd && lineEnd !== lineStart ? `#L${lineStart}-L${lineEnd}` : `#L${lineStart}`;
  return withPath + frag;
}
