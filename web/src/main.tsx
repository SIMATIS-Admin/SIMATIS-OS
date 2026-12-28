import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';
import './cockpit.css';
import './diagnostics.css';
import './interface.css';
import './aujourdhui.css';
import './commercial.css';
import './pages/endurance.css';
import './organigramme.css';
import './pages/marketing/marketing.css';
import './pages/plan-action/plan-action.css';
import './pages/parametres/routines.css';
import './ambiances.css';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
