import React, { useEffect, useState } from 'react';
import mark from './assets/sprites/mark-onlight.svg';
import { PAGES, SECTIONS, CLI_REPO_URL } from './nav';
import { PrevNext } from './components/PrevNext';

// The web app (app.landfalls.ai) and marketing site (landfalls.ai) are
// separate subdomains from this docs site — every cross-app link here is
// deliberately an absolute URL, never a relative one.
const APP_URL = (import.meta.env.VITE_APP_URL as string | undefined) ?? 'https://app.landfalls.ai';
const MARKETING_URL = (import.meta.env.VITE_MARKETING_URL as string | undefined) ?? 'https://landfalls.ai';

interface LayoutProps {
  path: string;
  children: React.ReactNode;
}

/** Sidebar link groups — shared between the desktop sidebar and the mobile menu.
 * Inside a section, pages that carry a `group` (the Integrations catalog) get a
 * small label whenever the group changes, so a 28-page list reads by purpose
 * (cloud and telemetry, paging, chat) rather than as one alphabet. */
function NavSections({ path }: { path: string }): React.ReactElement {
  return (
    <>
      {SECTIONS.map((section) => {
        let lastGroup: string | undefined;
        return (
          <React.Fragment key={section}>
            <h4>{section}</h4>
            <nav>
              {PAGES.filter((p) => p.section === section).map((p) => {
                const label = p.group && p.group !== lastGroup ? p.group : null;
                lastGroup = p.group ?? lastGroup;
                return (
                  <React.Fragment key={p.path}>
                    {label && <h5>{label}</h5>}
                    <a href={p.path} aria-current={path === p.path ? 'page' : undefined}>
                      {p.label}
                    </a>
                  </React.Fragment>
                );
              })}
            </nav>
          </React.Fragment>
        );
      })}
    </>
  );
}

export function Layout({ path, children }: LayoutProps): React.ReactElement {
  // Mobile-only slide-down menu. No close-on-navigate handling needed: every
  // link is a full page load (no router), so the menu resets closed by itself.
  const [menuOpen, setMenuOpen] = useState(false);
  // A screenshot is drawn small enough to fit its box; clicking it shows it full size.
  const [zoomed, setZoomed] = useState<{ src: string; alt: string; tall: boolean } | null>(null);
  useEffect(() => {
    // Mark pictures taller than they are wide (see .tall in base.css).
    const mark = (img: HTMLImageElement): void => {
      if (img.naturalWidth && img.naturalHeight > img.naturalWidth) {
        img.classList.add('tall');
        img.title = 'Click to see the whole picture';
      }
    };
    for (const img of Array.from(document.querySelectorAll<HTMLImageElement>('figure img'))) {
      if (img.complete) mark(img);
      else img.addEventListener('load', () => mark(img), { once: true });
    }
  }, [path]);
  useEffect(() => {
    const onClick = (e: MouseEvent): void => {
      const t = e.target;
      if (t instanceof HTMLImageElement && t.closest('figure')) {
        setZoomed({ src: t.currentSrc || t.src, alt: t.alt, tall: t.classList.contains('tall') });
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setZoomed(null);
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className="shell">
      {zoomed && (
        <div className="lightbox" role="dialog" aria-label="Picture, full size" onClick={() => setZoomed(null)}>
          <img src={zoomed.src} alt={zoomed.alt} className={zoomed.tall ? 'tall' : undefined} />
        </div>
      )}
      <header className="topbar">
        <a className="brand" href="/">
          <img src={mark} alt="" />
          <span className="wordmark">Landfall</span>
          <span className="tag">Docs</span>
        </a>
        <nav className="topbar-links">
          <a href={CLI_REPO_URL} rel="noreferrer">
            GitHub ↗
          </a>
          <a href={MARKETING_URL}>landfalls.ai</a>
          <a href={APP_URL}>Open app ↗</a>
        </nav>
        <button
          type="button"
          className="nav-toggle"
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
          onClick={() => setMenuOpen((o) => !o)}
        >
          {menuOpen ? '✕' : '☰'}
        </button>
        {menuOpen && (
          <div className="mobile-nav">
            <NavSections path={path} />
            <h4>Elsewhere</h4>
            <nav>
              <a href={CLI_REPO_URL} rel="noreferrer">
                GitHub ↗
              </a>
              <a href={MARKETING_URL}>landfalls.ai</a>
              <a href={APP_URL}>Open app ↗</a>
            </nav>
          </div>
        )}
      </header>
      <div className="body-row">
        <aside className="sidebar">
          <NavSections path={path} />
        </aside>
        <main className="content">
          {children}
          <PrevNext path={path} />
        </main>
      </div>
      <footer className="docfoot">
        Landfall Docs · open source CLI at{' '}
        <a href={CLI_REPO_URL} rel="noreferrer">
          landfalls-ai/landfall-cli
        </a>{' '}
        · for AI assistants: <a href="/llms.txt">llms.txt</a>
      </footer>
    </div>
  );
}
