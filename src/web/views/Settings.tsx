import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api, type AppView } from '../api.ts';
import { Icon } from '../ui.tsx';

/**
 * Ajustes: las credenciales de las apps de las redes. Solo el admin las carga y se guardan en el servidor;
 * un secret nunca vuelve: la pantalla solo dice si está configurado y deja reemplazarlo o borrarlo.
 */
export function Settings() {
  const [apps, setApps] = useState<AppView[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setApps(await api<AppView[]>('/setup/apps'));
  }, []);

  useEffect(() => {
    load().catch((failure) => setError((failure as Error).message));
  }, [load]);

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Ajustes</h1>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
      </header>
      <div className="scroll">
        {apps?.map((app) => (
          <AppCredentials key={app.id} app={app} onSaved={setApps} onError={setError} />
        ))}
      </div>
    </section>
  );
}

type Props = { app: AppView; onSaved: (update: (apps: AppView[] | null) => AppView[] | null) => void; onError: (text: string) => void };

function AppCredentials({ app, onSaved, onError }: Props) {
  const initial = () => Object.fromEntries(app.fields.map((field) => [field.key, field.value ?? '']));
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [saved, setSaved] = useState(false);

  async function save(body: Record<string, string | null>) {
    onError('');
    try {
      const updated = await api<AppView>(`/setup/apps/${app.id}`, 'PUT', body);
      onSaved((apps) => apps?.map((entry) => (entry.id === updated.id ? updated : entry)) ?? null);
      setValues(Object.fromEntries(updated.fields.map((field) => [field.key, field.value ?? ''])));
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (failure) {
      onError((failure as Error).message);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    save(values);
  }

  return (
    <form className="list-section" onSubmit={submit}>
      <h2>{app.label}</h2>
      <div className="sheet-form">
        {app.fields.map((field) => (
          <label key={field.key} className="field">
            <span>
              {field.label}
              {field.secret && (field.configured ? ' · configurado' : ' · sin configurar')}
            </span>
            <input
              type={field.secret ? 'password' : 'text'}
              autoComplete="off"
              placeholder={field.secret && field.configured ? 'Escribe uno nuevo para reemplazarlo' : ''}
              value={values[field.key] ?? ''}
              onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
            />
            {field.secret && field.configured && (
              <button type="button" className="destructive" onClick={() => save({ [field.key]: null })}>
                Borrar {field.label}
              </button>
            )}
          </label>
        ))}
        <div className="toolbar">
          <button type="submit" className="primary">
            Guardar
          </button>
          {saved && (
            <span className="saved">
              <Icon name="check" size={14} />
              Guardado
            </span>
          )}
        </div>
      </div>
    </form>
  );
}
