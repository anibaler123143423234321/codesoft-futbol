import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import AuthGate from './components/AuthGate';
import './index.css';
import './theme-pro.css';
import { installChunkReloadHandler } from './utils/chunkReload';

// Tras publicar una versión nueva, recarga una vez si falla la carga de una vista
installChunkReloadHandler();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* Solo se entra con sesión iniciada */}
    <AuthGate>
      <App />
    </AuthGate>
  </React.StrictMode>,
);
