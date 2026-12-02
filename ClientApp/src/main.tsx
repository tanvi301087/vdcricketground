import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.min.css';
import './styles/site.css';
import { router } from './routes/router';
import { PwaStatus } from './components/common/PwaStatus';
// Imported early so the browser's install offer is caught even before the layout renders.
import './hooks/useInstallPrompt';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
    <PwaStatus />
  </StrictMode>,
);
