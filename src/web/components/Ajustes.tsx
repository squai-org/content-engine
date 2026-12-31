import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { api, type AppStatus, type ChannelInfo, type Profile } from '../api.ts';
import { useCarga } from '../carga.ts';
import type { Tamano } from '../disposicion.ts';
import { type Place, SETTINGS, type SettingsSection } from '../place.ts';
import { savedTheme, saveTheme, type Theme } from '../preferences.ts';
import { Ajuste, Guardado, Hallado } from './Ajuste.tsx';
import './Ajustes.css';
import { AjustesAutomatizacion } from './AjustesAutomatizacion.tsx';
import { AjustesCredenciales, PERMISOS } from './AjustesCredenciales.tsx';
import { type Cuentas, ListaDePerfiles, NuevoPerfil, Perfil, porReconectar } from './AjustesPerfiles.tsx';
import { AVANZADOS } from './AjustesPlanificacion.tsx';
import { AjustesServidor } from './AjustesServidor.tsx';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import { Busqueda } from './Busqueda.tsx';
import { Carga } from './Carga.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import { Mensaje } from './Mensaje.tsx';
import { Numero } from './Numero.tsx';
import { Segmentado } from './Segmentado.tsx';
import { plain } from './Selector.tsx';

const SECCIONES: Record<SettingsSection, { label: string; icon: IconoName }> = {
  general: { label: 'General', icon: 'ajustes' },
  perfiles: { label: 'Perfiles', icon: 'grupo' },
  automatizacion: { label: 'Automatización', icon: 'rayo' },
  credenciales: { label: 'Credenciales', icon: 'llave' },
  servidor: { label: 'Servidor', icon: 'servidor' },
};

const NUEVO = 'Nuevo perfil';
/** Lo que se encuentra al buscar: el nombre de una fila o, con `row`, lo que lleva a ella. Lo de un perfil (`own`) abre el activo. */
const BUSCABLES: { name: string; section: SettingsSection; own?: boolean; row?: string }[] = [
  ...['Tema', 'Zona horaria'].map((name) => ({ name, section: 'general' as const })),
  { name: NUEVO, section: 'perfiles' },
  ...['Instagram', 'LinkedIn', 'Planear cada semana', 'Piezas por semana', 'Horarios de publicación', ...AVANZADOS.map(({ label }) => label)].map((name) => ({ name, section: 'perfiles' as const, own: true })),
  { name: 'Parrilla semanal', section: 'automatizacion', row: 'Planear la semana' },
  { name: 'Informe semanal', section: 'automatizacion', row: 'Escribir el informe' },
  ...['Planear la semana', 'Escribir el informe', 'Día y hora', 'Agente', 'Ejecutar ahora', 'Producir propuesta', 'Aprobar preproducción', 'Aplicar ajustes'].map((name) => ({ name, section: 'automatizacion' as const })),
  ...['App de Meta', 'URL de redirección', 'Client ID', 'Client Secret', PERMISOS].map((name) => ({ name, section: 'credenciales' as const })),
  ...['Procesador, últimas 24 horas', 'Memoria', 'Espacio en disco', 'Tráfico de salida del mes', 'Producción', 'Encendido', 'Copiar registros', 'Actualizaciones de los documentos'].map((name) => ({ name, section: 'servidor' as const })),
];

const THEMES: { value: Theme; label: string; icon: IconoName }[] = [
  { value: 'system', label: 'Sistema', icon: 'pantalla' },
  { value: 'light', label: 'Claro', icon: 'sol' },
  { value: 'dark', label: 'Oscuro', icon: 'luna' },
];

function General({ timezone }: { timezone: string }) {
  const [theme, setTheme] = useState(savedTheme);
  return (
    <div className="sq-ajustes-grupo">
      <Ajuste name="Tema" detail="Sistema sigue el modo claro u oscuro del dispositivo.">
        <Segmentado
          label="Tema"
          value={theme}
          options={THEMES}
          onChange={(value) => {
            saveTheme(value);
            setTheme(value);
          }}
        />
      </Ajuste>
      <Ajuste name="Zona horaria" detail="La de los horarios y las fechas de publicación.">
        <span className="cuerpo sq-ajustes-dato">{timezone}</span>
      </Ajuste>
    </div>
  );
}

type Props = {
  size: Tamano;
  status: AppStatus;
  /** El perfil activo: el que se abre al buscar un ajuste de un perfil. */
  profile: string;
  section: NonNullable<Place['settings']>;
  /** El perfil abierto en Perfiles. */
  open?: string;
  onPlace: (section: NonNullable<Place['settings']>, profile?: string) => void;
  /** De vuelta de conectar una cuenta: el perfil que la conectó y por qué no se pudo. */
  returned?: { profile: string; notice: string };
  /** Cambiaron los perfiles, sus cuentas o las automatizaciones. */
  onChanged: () => void;
  onClose: () => void;
};

/** Los ajustes de la app (`VentanaAjustes` del kit), en una sola ventana: las secciones a la izquierda y sus ajustes a la derecha, uno por fila. */
export function Ajustes({ size, status, profile, section: asked, open, onPlace, returned, onChanged, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const phone = size === 'telefono';
  /** En el teléfono se ven primero las secciones. */
  const section = asked === 'inicio' ? (phone ? null : 'general') : asked;
  const [query, setQuery] = useState('');
  const [found, setFound] = useState('');
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState(returned);
  const [saved, setSaved] = useState(false);
  const flash = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async (): Promise<Cuentas[]> => {
    const profiles = await api<Profile[]>('/profiles');
    return Promise.all(profiles.map(async (profile) => ({ profile, channels: await api<ChannelInfo[]>(`/profiles/${profile.id}/channels`) })));
  }, []);
  const { value: accounts, error, reload, retry } = useCarga(load);

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      clearTimeout(flash.current);
      node?.close();
    };
  }, []);
  const shown = `${section}/${open ?? ''}/${creating}`;
  useEffect(() => {
    // Si lo que se tocó ya no está, el foco sigue en lo que se abrió.
    if (document.activeElement === document.body || document.activeElement === dialog.current) title.current?.focus({ preventScroll: true });
  }, [shown, found, query]);

  const flashSaved = useCallback(() => {
    setSaved(true);
    clearTimeout(flash.current);
    flash.current = setTimeout(() => setSaved(false), 1600);
  }, []);
  const show = (next: NonNullable<Place['settings']>, owner?: string, row = '') => {
    setCreating(row === NUEVO);
    setFound(row);
    setNotice(undefined);
    onPlace(next, owner);
  };
  const changed = async () => {
    await reload();
    onChanged();
  };

  const current = section === 'perfiles' && open ? accounts?.find(({ profile }) => profile.id === open) : undefined;
  const returnedHere = notice && notice.profile === open ? notice.notice : '';
  const nested = section === 'perfiles' && (creating || open !== undefined);
  const name = section ? SECCIONES[section].label : 'Ajustes';
  const heading = nested ? (creating ? NUEVO : (current?.profile.name ?? name)) : name;
  const back = nested ? () => show('perfiles') : () => show('inicio');

  const words = plain(query.trim());
  const matches = words ? BUSCABLES.filter(({ name }) => plain(name).includes(words)) : null;
  const expired = accounts ? porReconectar(accounts) : 0;

  const nav = (
    <nav className="sq-ajustes-lado" aria-label="Secciones">
      <Busqueda aria-label="Buscar un ajuste" placeholder="Buscar" value={query} onChange={setQuery} />
      {matches
        ? matches.map(({ name, section, own, row = name }) => (
            <button
              key={`${section}/${name}`}
              type="button"
              className="sq-menu-item sq-ajustes-encontrado"
              onClick={() => {
                setQuery('');
                show(section, own ? profile : undefined, row);
              }}
            >
              <span>
                <span>{name}</span>
                <span className="nota">{SECCIONES[section].label}</span>
              </span>
            </button>
          ))
        : SETTINGS.map((id) => (
            <button key={id} type="button" className="sq-menu-item" aria-current={id === section ? 'page' : undefined} onClick={() => show(id)}>
              <Icono name={SECCIONES[id].icon} size={20} />
              <span className="sq-menu-texto">{SECCIONES[id].label}</span>
              {id === 'perfiles' && <Numero count={expired} />}
              {phone && <Icono name="derecha" />}
            </button>
          ))}
      {matches && !matches.length && (
        <p className="cuerpo sq-ajustes-dato" role="status">
          Ningún ajuste con ese nombre.
        </p>
      )}
    </nav>
  );

  const profiles = () => {
    if (!accounts) return <Carga label="Cargando los perfiles" error={error} onRetry={retry} shape="ajustes" />;
    if (creating) {
      return (
        <NuevoPerfil
          profiles={accounts.map(({ profile }) => profile)}
          onClose={() => show('perfiles')}
          onCreated={async ({ id }) => {
            await changed();
            show('perfiles', id);
          }}
        />
      );
    }
    if (open && !current) return <Mensaje tone="info">No existe ese perfil.</Mensaje>;
    if (current) {
      return <Perfil key={current.profile.id} {...current} timezone={status.timezone} notice={returnedHere} onChanged={changed} />;
    }
    return <ListaDePerfiles all={accounts} onOpen={(id) => show('perfiles', id)} />;
  };
  const bodies: Record<SettingsSection, () => ReactNode> = {
    general: () => <General timezone={status.timezone} />,
    perfiles: profiles,
    automatizacion: () => <AjustesAutomatizacion timezone={status.timezone} onChanged={onChanged} />,
    credenciales: () => <AjustesCredenciales onSaved={reload} />,
    servidor: () => <AjustesServidor timezone={status.timezone} />,
  };

  const note = (
    <span className="nota sq-ajustes-guardado" role="status">
      {saved && (
        <>
          <Icono name="check" />
          Guardado
        </>
      )}
    </span>
  );
  const create = section === 'perfiles' && !nested && (
    <Boton onClick={() => show('perfiles', undefined, NUEVO)}>
      <Icono name="mas" />
      {NUEVO}
    </Boton>
  );

  return (
    <dialog
      ref={dialog}
      className="sq-ajustes"
      aria-label="Ajustes"
      onCancel={(event) => {
        // Escape en un diálogo de adentro solo cierra ese: React también avisa aquí.
        if (event.target !== dialog.current) return;
        event.preventDefault();
        onClose();
      }}
      // Tocar fuera la cierra: el velo es parte del diálogo.
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <header className="sq-ajustes-barra">
        {phone && section ? (
          <>
            <BotonIcono icon="volver" label={nested ? 'Volver a Perfiles' : 'Volver a Ajustes'} onClick={back} />
            <h2 ref={title} tabIndex={-1} className="titulo-3">
              {heading}
            </h2>
            {note}
          </>
        ) : (
          <h2 className="titulo-3">Ajustes</h2>
        )}
        <BotonIcono icon="cerrar" label="Cerrar Ajustes" onClick={onClose} />
      </header>
      {!(phone && section) && nav}
      {section && (
        <Guardado value={flashSaved}>
          <Hallado value={found}>
            <section key={shown} className="sq-ajustes-detalle" aria-label={heading}>
              {!phone && (
                <div className="sq-ajustes-titulo">
                  {nested && <BotonIcono icon="volver" label="Volver a Perfiles" onClick={back} />}
                  <h3 ref={title} tabIndex={-1} className="titulo-3">
                    {heading}
                  </h3>
                  {note}
                  {create}
                </div>
              )}
              {phone && create}
              {bodies[section]()}
            </section>
          </Hallado>
        </Guardado>
      )}
    </dialog>
  );
}
