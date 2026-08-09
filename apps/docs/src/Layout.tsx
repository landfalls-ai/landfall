import React from 'react';
import mark from './assets/sprites/mark-onlight.svg';
import { PAGES, SECTIONS, CLI_REPO_URL } from './nav';
import { PrevNext } from './components/PrevNext';

// The web app (app.landfalls.ai / dev.landfalls.ai) and marketing site
// (landfalls.ai) are separate subdomains from this docs site — every
// cross-app link here is deliberately an absolute URL, never a relative one.
const APP_URL = (import.meta.env.VITE_APP_URL as string | undefined) ?? 'https://dev.landfalls.ai';
const MARKETING_URL = (import.meta.env.VITE_MARKETING_URL as string | undefined) ?? 'https://landfalls.ai';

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
          <a href={CLI_REPO_URL} rel="noreferrer">
            GitHub ↗
          </a>
          <a href={MARKETING_URL}>landfalls.ai</a>
          <a href={APP_URL}>Open app ↗</a>
        </nav>
      </header>
      <div className="body-row">
        <aside className="sidebar">
          {SECTIONS.map((section) => (
            <React.Fragment key={section}>
              <h4>{section}</h4>
              <nav>
                {PAGES.filter((p) => p.section === section).map((p) => (
                  <a key={p.path} href={p.path} aria-current={path === p.path ? 'page' : undefined}>
                    {p.label}
                  </a>
                ))}
              </nav>
            </React.Fragment>
          ))}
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
        </a>
      </footer>
    </div>
  );
}
