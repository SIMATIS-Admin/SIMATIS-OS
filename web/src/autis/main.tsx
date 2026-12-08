import { createRoot } from 'react-dom/client';
import { Autis } from './Autis.js';
const root = document.getElementById('root');
if (root) createRoot(root).render(<Autis />);
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/autis/sw.js', { scope: '/autis/' })
      .catch(() => undefined);
  });
}
