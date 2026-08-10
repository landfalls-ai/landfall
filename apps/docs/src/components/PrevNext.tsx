import React from 'react';
import { PAGES } from '../nav';

/** Previous/next footer navigation, following the order of the page registry. */
export function PrevNext({ path }: { path: string }): React.ReactElement | null {
  const i = PAGES.findIndex((p) => p.path === path);
  if (i === -1) return null;
  const prev = i > 0 ? PAGES[i - 1] : null;
  const next = i < PAGES.length - 1 ? PAGES[i + 1] : null;
  if (!prev && !next) return null;
  return (
    <nav className="prevnext" aria-label="Docs pages">
      {prev ? (
        <a className="pn pn-prev" href={prev.path}>
          <span className="pn-cap">← Previous</span>
          <span className="pn-label">{prev.label}</span>
        </a>
      ) : (
        <span />
      )}
      {next ? (
        <a className="pn pn-next" href={next.path}>
          <span className="pn-cap">Next →</span>
          <span className="pn-label">{next.label}</span>
        </a>
      ) : (
        <span />
      )}
    </nav>
  );
}
