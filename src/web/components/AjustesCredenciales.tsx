import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, type AppView, type ChannelInfo, SQUAI } from '../api.ts';
import { useCarga } from '../carga.ts';
import { Acordeon } from './Acordeon.tsx';
import { Ajuste, Grupo, Hallado, useGuardar } from './Ajuste.tsx';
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

/** Lo que se escribe en un campo que se guarda al salir de él; null mientras muestra lo guardado. Si se cierra la ventana a medias, se guarda igual. */
function useEscrito(field: Field, onSave: FieldProps['onSave']) {
  const { save, failed } = useGuardar();
  const [text, setText] = useState<string | null>(null);
  const settle = () => {
    if (text === null) return;
    const written = text.trim();
    // Un secreto vacío no reemplaza al que está.
    if (field.secret ? !written : written === field.value) return setText(null);
    void save(field.key, async () => {
      await onSave(written);
      // Lo que se escribió mientras se guardaba se queda.
      setText((now) => (now === text ? null : now));
    });
  };
  const now = useRef(settle);
  now.current = settle;
  useEffect(() => () => now.current(), []);
  return { text, setText, settle, error: failed(field.key) };
}

/** Un dato que se ve. */
function Dato({ field, onSave }: FieldProps) {
  const { text, setText, settle, error } = useEscrito(field, onSave);
  return (
    <Ajuste wide name={field.label} error={error}>
      <div className="sq-campo">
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
      </div>
    </Ajuste>
  );
}

/** Un secreto: no vuelve del servidor, así que solo se dice si está, y se reemplaza o se borra. */
function Secreto({ field, onSave }: FieldProps) {
  const { label, configured } = field;
  const { text, setText, settle, error } = useEscrito(field, onSave);
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <Ajuste wide name={label} detail={configured ? 'Guardado' : 'Sin configurar'} error={error}>
        {text === null ? (
          <>
            <Boton aria-label={`${configured ? 'Reemplazar' : 'Agregar'} ${label}`} onClick={() => setText('')}>
              {configured ? 'Reemplazar' : 'Agregar'}
            </Boton>
            {configured && <BotonIcono icon="borrar" label={`Borrar ${label}`} onClick={() => setRemoving(true)} />}
          </>
        ) : (
          <div className="sq-campo">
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
          </div>
        )}
      </Ajuste>
      {removing && (
        <Confirmar title={`¿Borrar ${label}?`} detail="Sin él no se puede conectar ni reconectar LinkedIn." confirm="Borrar" onConfirm={() => onSave(null)} onClose={() => setRemoving(false)} />
      )}
    </>
  );
}

function Permisos({ list }: { list: string[][] }) {
  const found = useContext(Hallado);
  return (
    <Acordeon key={found} title={PERMISOS} opened={found === PERMISOS}>
      {list.map(([name, permissions]) => (
        <Ajuste key={name} name={name} detail={permissions} />
      ))}
      <p className="nota sq-ajustes-dato">Al cambiarlos hay que reconectar las cuentas.</p>
    </Acordeon>
  );
}

const Redireccion = ({ channel, network }: { channel?: ChannelInfo; network: string }) =>
  !channel ? null : (
    <Ajuste name="URL de redirección" detail={channel.redirectUri}>
      <Copiar text={channel.redirectUri} label={`la URL de redirección de ${network}`} />
    </Ajuste>
  );

/** Las aplicaciones de Meta y de LinkedIn con las que se conectan las cuentas. */
export function AjustesCredenciales({ onSaved }: { /** Con la app lista, sus cuentas ya se pueden conectar. */ onSaved: () => void }) {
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
    onSaved();
  };

  return (
    <>
      <Grupo title="Instagram">
        <Ajuste name="App de Meta" detail={instagram?.configured ? 'Se configura en el servidor.' : instagram?.setup}>
          <Insignia tone={instagram?.configured ? 'exito' : 'advertencia'}>{instagram?.configured ? 'Configurada' : 'Sin configurar'}</Insignia>
        </Ajuste>
        <Redireccion channel={instagram} network="Instagram" />
        <Permisos list={INSTAGRAM} />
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
        <Permisos list={LINKEDIN} />
      </Grupo>
    </>
  );
}
