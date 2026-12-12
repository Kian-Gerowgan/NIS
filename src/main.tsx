import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { App } from './App';
import { StoreProvider } from './store';

// Remember whether the mouse or the keyboard was used last, so a clicked button or dropdown does not stay highlighted.
const root = document.documentElement;
window.addEventListener('pointerdown', () => { root.dataset.pointer = '1'; }, true);
window.addEventListener('keydown', e => { if (e.key === 'Tab') delete root.dataset.pointer; }, true);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StoreProvider><App /></StoreProvider>
  </React.StrictMode>,
);
