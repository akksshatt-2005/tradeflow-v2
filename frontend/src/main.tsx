// build-sync: 2026-12-04
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { installKeyboardNavigation } from './utils/keyboardNavigation';

const removeKeyboardNavigation = installKeyboardNavigation();
if (import.meta.hot) import.meta.hot.dispose(removeKeyboardNavigation);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
