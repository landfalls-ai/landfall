import React from 'react';
import mark from './assets/sprites/mark-onlight.svg';

// The web app (app.landfalls.ai / dev.landfalls.ai) and marketing site
// (landfalls.ai) are separate subdomains from this docs site — every
// cross-app link here is deliberately an absolute URL, never a relative one.
const APP_URL = (import.meta.env.VITE_APP_URL as string | undefined) ?? 'https://dev.landfalls.ai';
const MARKETING_URL = (import.meta.env.VITE_MARKETING_URL as string | undefined) ?? 'https://landfalls.ai';

interface NavLink {
  href: string;
  label: string;
}

const NAV: { heading: string; links: NavLink[] }[] = [
  {
    heading: 'Integrations',
    links: [{ href: '/integrations/coralogix', label: 'Coralogix' }],
  },
];

interface LayoutProps {
  path: string;
  children: React.ReactNode;
}

export function Layout({ path, children }: LayoutProps): React.ReactElement {
  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="/">
          <img src={mark} alt="" />
          <span className="wordmark">Landfall</span>
          <span className="tag">Docs</span>
        </a>
        <nav className="topbar-links">
          <a href={MARKETING_URL}>landfalls.ai</a>
          <a href={APP_URL}>Open app ↗</a>
        </nav>
      </header>
      <div className="body-row">
        <aside className="sidebar">
          <h4>Guides</h4>
          <nav>
            <a href="/" aria-current={path === '/' ? 'page' : undefined}>
              Overview
            </a>
          </nav>
          {NAV.map((section) => (
            <React.Fragment key={section.heading}>
              <h4>{section.heading}</h4>
              <nav>
                {section.links.map((l) => (
                  <a key={l.href} href={l.href} aria-current={path === l.href ? 'page' : undefined}>
                    {l.label}
                  </a>
                ))}
              </nav>
            </React.Fragment>
          ))}
        </aside>
        <main className="content">{children}</main>
      </div>
      <footer className="docfoot">Landfall Docs · generated setup guides live alongside the connectors they document</footer>
    </div>
  );
}
