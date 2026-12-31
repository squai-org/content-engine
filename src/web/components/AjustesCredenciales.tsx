import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type AppView, type ChannelInfo, SQUAI } from '../api.ts';
import { useCarga } from '../carga.ts';
import { Acordeon } from './Acordeon.tsx';
import { Ajuste, Grupo, useGuardar } from './Ajuste.tsx';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import './Campo.css';
import { Carga } from './Carga.tsx';
import { Confirmar } from './Confirmar.tsx';
import { Copiar } from './Copiar.tsx';
import { Insignia } from './Insignia.tsx';

export const PERMISOS = 'Permisos que necesita la app';

/** Los permisos de la app de Meta que usa cada función. */
const INSTAGRAM = [
  ['Publicar piezas', 'instagram_basic, instagram_content_publish'],
  ['Analítica', 'instagram_manage_insights'],
  ['Primer comentario', 'instagram_manage_comments'],
];
const LINKEDIN = [
  ['Perfiles personales', 'Community Management API, Sign In with LinkedIn using OpenID Connect y Share on LinkedIn.'],
  ['Páginas de empresa', 'Community Management API con r_basicprofile, rw_organization_admin, w_organization_social y r_organization_social. Autoriza un superadministrador de la página.'],
];

type Field = AppView['fields'][number];
type FieldProps = { field: Field; onSave: (value: string | null) => Promise<unknown> };

/** Un dato que se ve: se guarda al salir del campo. */
function Dato({ field, onSave }: FieldProps) {
  const { save, failed } = useGuardar();
  /** Lo que se escribe; null mientras el campo muestra lo guardado. */
  const [text, setText] = useState<string | null>(null);
  const settle = () => {
    if (text === null) return;
    if (text.trim() === field.value) return setText(null);
    void save(field.key, async () => {
      await onSave(text.trim());
      setText(null);
    });
  };
  // Si se cierra la ventana mientras se escribe, lo escrito se guarda igual.
  const now = useRef(settle);
  now.current = settle;
  useEffect(() => () => now.current(), []);
  return (
    <Ajuste wide name={field.label} error={failed(field.key)}>
      <input
        className="sq-campo-caja"
        type="text"
        autoComplete="off"
        spellCheck={false}
        aria-label={field.label}
        value={text ?? field.value ?? ''}
        onChange={(event) => setText(event.target.value)}
        onBlur={settle}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
      />
    </Ajuste>
  );
}

/** Un secreto: no vuelve del servidor, así que solo se dice si está, y se reemplaza o se borra. */
function Secreto({ field: { key, label, configured }, onSave }: FieldProps) {
  const { save, failed } = useGuardar();
  const [text, setText] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const settle = () => {
    if (!text?.trim()) return setText(null);
    void save(key, async () => {
      await onSave(text.trim());
      setText(null);
    });
  };
  return (
    <>
      <Ajuste wide name={label} detail={configured ? 'Guardado' : 'Sin configurar'} error={failed(key)}>
        {text === null ? (
          <>
            <Boton aria-label={`${configured ? 'Reemplazar' : 'Agregar'} ${label}`} onClick={() => setText('')}>
              {configured ? 'Reemplazar' : 'Agregar'}
            </Boton>
            {configured && <BotonIcono icon="borrar" label={`Borrar ${label}`} onClick={() => setRemoving(true)} />}
          </>
        ) : (
          <input
            className="sq-campo-caja"
            type="password"
            autoComplete="new-password"
            autoFocus
            aria-label={label}
            placeholder={configured ? 'Escribe uno nuevo' : undefined}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onBlur={settle}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          />
        )}
      </Ajuste>
      {removing && (
        <Confirmar title={`¿Borrar ${label}?`} detail="Sin él no se puede conectar ni reconectar LinkedIn." confirm="Borrar" onConfirm={() => onSave(null)} onClose={() => setRemoving(false)} />
      )}
    </>
  );
}

const Permisos = ({ list, found }: { list: string[][]; found: string }) => (
  <Acordeon key={found} title={PERMISOS} opened={found === PERMISOS}>
    {list.map(([name, permissions]) => (
      <Ajuste key={name} name={name} detail={permissions} />
    ))}
  </Acordeon>
);

const Redireccion = ({ channel, network }: { channel?: ChannelInfo; network: string }) =>
  channel && (
    <Ajuste name="URL de redirección" detail={channel.redirectUri}>
      <Copiar text={channel.redirectUri} label={`la URL de redirección de ${network}`} />
    </Ajuste>
  );

/** Las aplicaciones de Meta y de LinkedIn con las que se conectan las cuentas. */
export function AjustesCredenciales({ found }: { found: string }) {
  const load = useCallback(async () => {
    // La URL de redirección es la misma para todos los perfiles.
    const [apps, channels] = await Promise.all([api<AppView[]>('/setup/apps'), api<ChannelInfo[]>(`/profiles/${SQUAI.id}/channels`)]);
    return { apps, channels };
  }, []);
  const { value, error, retry, set } = useCarga(load);
  if (!value) return <Carga label="Cargando las credenciales" error={error} onRetry={retry} shape="ajustes" rows={6} />;

  const [instagram, linkedin] = (['instagram', 'linkedin'] as const).map((network) => value.channels.find((channel) => channel.network === network));
  const saveField = (app: AppView, key: string) => async (text: string | null) => {
    const updated = await api<AppView>(`/setup/apps/${app.id}`, 'PUT', { [key]: text });
    set((now) => ({ ...now, apps: now.apps.map((entry) => (entry.id === updated.id ? updated : entry)) }));
  };

  return (
    <>
      <Grupo title="Instagram">
        <Ajuste name="App de Meta" detail={instagram?.configured ? 'Se configura en el servidor.' : instagram?.setup}>
          <Insignia tone={instagram?.configured ? 'exito' : 'advertencia'}>{instagram?.configured ? 'Configurada' : 'Sin configurar'}</Insignia>
        </Ajuste>
        <Redireccion channel={instagram} network="Instagram" />
        <Permisos list={INSTAGRAM} found={found} />
      </Grupo>
      {value.apps.map((app) => (
        <Grupo key={app.id} title={app.label}>
          {app.fields.map((field) => {
            const Control = field.secret ? Secreto : Dato;
            return <Control key={field.key} field={field} onSave={saveField(app, field.key)} />;
          })}
        </Grupo>
      ))}
      <Grupo title="Conexión con LinkedIn">
        <Redireccion channel={linkedin} network="LinkedIn" />
        <Permisos list={LINKEDIN} found={found} />
      </Grupo>
    </>
  );
}
