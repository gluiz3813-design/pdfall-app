/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { StrictMode, Suspense, lazy } from 'react';
// Fontes da identidade Dayall (as mesmas do site dayall.com.br), hospedadas no app.
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/dm-sans';
import '@fontsource/instrument-serif/400-italic.css';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { AuthProvider } from './lib/AuthContext.jsx';
import { installGlobalErrorLogging } from './lib/errorLog.js';
import { sharedIdFromPath } from './lib/flipLink.js';
import { installSeamFix } from './lib/pdfSeams.js';

installGlobalErrorLogging();
installSeamFix();   // tira as linhas finas entre faixas de imagem nos previews

// Bibliotecas de PDF: carregadas sob demanda (intenção de abrir arquivo ou
// processamento) — ver src/lib/pdfLibs.js e DropZone.

// Link público do Folhear (/f/<id>): abre só o visualizador, sem o app.
const sharedId = sharedIdFromPath();
const SharedFlipbook = sharedId ? lazy(() => import('./components/SharedFlipbook.jsx')) : null;

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      {SharedFlipbook ? (
        <Suspense fallback={null}><SharedFlipbook id={sharedId} /></Suspense>
      ) : (
        <AuthProvider>
          <App />
        </AuthProvider>
      )}
    </ErrorBoundary>
  </StrictMode>,
);
