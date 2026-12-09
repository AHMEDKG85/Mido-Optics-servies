import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './standalone.css';
import { TrackingApp } from './TrackingApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TrackingApp />
  </StrictMode>
);
