import { type FormEvent, useState } from 'react';
import { Fondo } from './components/Fondo.tsx';
import { Icon } from './ui.tsx';

/** La entrada. Se carga sola, antes que la app: no usa `api.ts`, que trae todo lo demás. */
export function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      if (response.ok) return onDone();
      setError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? `Error ${response.status}`);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  return (
    <>
      <Fondo />
      <form className="login glass" onSubmit={submit}>
        <span className="app-mark">
          <Icon name="sparkle" size={26} />
        </span>
        <h1>Contenido</h1>
        <input
          type="password"
          placeholder="Contraseña"
          value={password}
          autoFocus
          onChange={(event) => setPassword(event.target.value)}
        />
        <button className="primary" type="submit">
          Entrar
        </button>
        {error && <p className="error-text">{error}</p>}
      </form>
    </>
  );
}
