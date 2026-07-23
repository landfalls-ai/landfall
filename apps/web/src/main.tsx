import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { initTheme } from './theme/theme';
import { queryClient } from './app/queryClient';
import './ds/tokens.css';
import './ds/fonts.css';
import './ds/base.css';
import './ds/ds.css';

// Apply the stored/OS theme before first paint.
initTheme();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);
