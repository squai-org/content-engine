import { type ComponentType, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './kit/tokens.css';
import './legacy.css';
import './components/base.css';
import { Fondo } from './components/Fondo.tsx';
import { Login } from './Login.tsx';

declare global {
  interface Window {
    /** Lo primero que se le pregunta al servidor: lo pide `index.html`, mientras baja el código. */
    asked?: Promise<Response>;
  }
}

// La app baja aparte y a la vez: la contraseña se puede escribir sin esperarla.
const app = import('./App.tsx').then(({ App }) => App);
const closed = window.asked?.then(({ status }) => status === 401) ?? Promise.resolve(false);

function Entrada() {
  const [locked, setLocked] = useState(false);
  const [App, setApp] = useState<ComponentType | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // Si no hubo respuesta, la app dice por qué y deja reintentar.
    closed.then(setLocked, () => {});
    // Se instaló otra versión entre la página y su código, o se cortó la red.
    app.then((loaded) => setApp(() => loaded), () => setFailed(true));
  }, []);
  const enter = () => {
    window.asked = undefined;
    setLocked(false);
  };
  if (locked) return <Login onDone={enter} />;
  if (App) return <App />;
  return (
    <>
      <Fondo />
      {failed && <p className="error-text">No se pudo cargar la app. Recarga la página.</p>}
    </>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Entrada />
  </StrictMode>,
);
