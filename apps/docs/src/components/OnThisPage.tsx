import React, { useEffect, useState } from 'react';

interface Heading {
  id: string;
  text: string;
}

/**
 * "On this page" right-rail TOC — the pattern every major docs site (Stripe,
 * Docker, Tailscale) uses for long pages. Headings are discovered from the
 * rendered article (`main h2[id]`) after mount rather than declared twice,
 * and the entry nearest the viewport top is highlighted via one
 * IntersectionObserver. Hidden by CSS below 1100px.
 */
export function OnThisPage(): React.ReactElement | null {
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [activeId, setActiveId] = useState<string>('');

  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLHeadingElement>('main.content h2[id]'));
    setHeadings(els.map((el) => ({ id: el.id, text: el.textContent ?? '' })));
    if (els.length === 0 || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveId(entry.target.id);
        }
      },
      // A band near the top of the viewport: a heading becomes "active" as it
      // scrolls into the upper quarter of the screen.
      { rootMargin: '0% 0% -75% 0%' },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  if (headings.length < 2) return null;
  return (
    <aside className="toc" aria-label="On this page">
      <h4>On this page</h4>
      <nav>
        {headings.map((h) => (
          <a key={h.id} href={`#${h.id}`} aria-current={h.id === activeId ? 'true' : undefined}>
            {h.text}
          </a>
        ))}
      </nav>
    </aside>
  );
}
