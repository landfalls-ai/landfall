// web — Phase 1 scaffold. Implemented in Foundational tasks (see specs/001-base-infrastructure/tasks.md).
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { initTheme } from './theme/theme';

// Apply the stored/OS theme before first paint (feature 019a).
initTheme();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
