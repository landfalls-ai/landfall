import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './ds/tokens.css';
import './ds/base.css';
import './ds/ds.css';
import './landing.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
