import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './kit/tokens.css';
import './legacy.css';
import './components/base.css';
import type { AppStatus } from './api.ts';
import { Fondo } from './components/Fondo.tsx';
import { Login } from './Login.tsx';

declare global {
  interface Window {
    /** Lo primero que se le pregunta al servidor. `index.html` lo pide mientras baja el código. */
    asked: Promise<Response>;
  }
}

/** La app baja aparte: la entrada se ve sin esperarla. */
const App = lazy(() =>
  import('./App.tsx').then(
    ({ App }) => ({ default: App }),
    // Se instaló otra versión entre la página y su código, o se cortó la red.
    () => ({ default: () => <p className="error-text">No se pudo cargar la app. Recarga la página.</p> }),
  ),
);

type Answer = { locked: boolean; status: AppStatus | null };

function Entrada() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  useEffect(() => {
    window.asked.then(
      async (response) => setAnswer({ locked: response.status === 401, status: response.ok ? ((await response.clone().json()) as AppStatus) : null }),
      // Sin respuesta, la app dice por qué y deja reintentar.
      () => setAnswer({ locked: false, status: null }),
    );
  }, []);
  if (answer?.locked) return <Login onDone={() => setAnswer({ locked: false, status: null })} />;
  return <Suspense fallback={<Fondo />}>{answer ? <App first={answer.status} /> : <Fondo />}</Suspense>;
}

// Empieza a bajar ya: con la sesión abierta, hace falta enseguida.
void import('./App.tsx').catch(() => {});

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Entrada />
  </StrictMode>,
);
