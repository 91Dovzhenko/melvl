import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles.css';
import './lib/motion/motion.css';
import { installInputTracker } from './lib/motion/input';
import { installFlip } from './lib/motion/flip';
import { installExits } from './lib/motion/exits';

installInputTracker();
installFlip();
installExits();

registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
