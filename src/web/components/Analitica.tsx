import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { type AccountPost, type AccountResults, ANALYTICS_DAYS, api, ApiError, appBase, type ChannelKey, isVideo, type Metric, type Network, NETWORK_LABEL, type Profile } from '../api.ts';
import { useCarga } from '../carga.ts';
import './Analitica.css';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import { Carga } from './Carga.tsx';
import './Esqueleto.css';
import { dayAndTime, FORMAT_ICON, NETWORK_ICON } from './Ficha.tsx';
import { Icono } from './Icono.tsx';
import { Mensaje } from './Mensaje.tsx';
import { Selector } from './Selector.tsx';
import { Vacio } from './Vacio.tsx';

/**
 * Lo que da cada red y se puede sumar, con el nombre que ella usa. Las redes no cuentan igual: nunca se suman entre sí. El
 * alcance tampoco se suma, porque una persona cuenta en cada publicación que vio: va en su portada.
 */
const CIFRAS: Record<Network, [Metric, string][]> = {
  instagram: [['views', 'Visualizaciones'], ['likes', 'Me gusta'], ['comments', 'Comentarios'], ['saved', 'Guardados'], ['shares', 'Compartidos']],
  linkedin: [['views', 'Impresiones'], ['likes', 'Reacciones'], ['comments', 'Comentarios'], ['shares', 'Compartidos']],
};
const REDES = Object.keys(CIFRAS) as Network[];
/** Las portadas que dibuja el esqueleto: las que caben en la fila más ancha. */
const FITS = 6;

/** Lo que respondió el servidor de una cuenta; sin `data`, por qué no hay nada que mostrar. */
type Lectura = { data?: AccountResults; failure?: 'red' | 'cuenta' };

const keyOf = ({ profile_id, network }: ChannelKey) => `${profile_id}/${network}`;
const plain = new Intl.NumberFormat('es-CO', { useGrouping: 'always' } as Intl.NumberFormatOptions);
const count = (total: number) => `${plain.format(total)} ${total === 1 ? 'publicación' : 'publicaciones'}`;
const NOTHING = 'Nada publicado';
const UNMEASURED = 'Aún sin cifras';

/** La suma de una cifra y de cuántas publicaciones se supo. Sin ninguna, no es cero: no hay dato. */
function add(posts: AccountPost[], metric: Metric) {
  const known = posts.flatMap(({ metrics }) => metrics[metric] ?? []);
  return { total: known.length ? known.reduce((sum, value) => sum + value, 0) : null, from: known.length };
}
/** Si la red dio alguna cifra. Una publicación recién salida todavía no las tiene. */
const measured = (posts: AccountPost[]) => posts.some(({ metrics }) => Object.values(metrics).some((value) => value !== null));
const byReach = (a: AccountPost, b: AccountPost) => (b.metrics.reach ?? -1) - (a.metrics.reach ?? -1);

/** La portada de una publicación: la de su pieza o la que entrega la red, y si no hay, el ícono de lo que es. */
function Portada({ post }: { post: AccountPost }) {
  const [failed, setFailed] = useState(false);
  const source = post.cover ? `${appBase}media/${post.cover}` : post.thumbnail;
  return (
    <span className="sq-analitica-portada">
      {!source || failed ? (
        <Icono name={post.format ? FORMAT_ICON[post.format] : 'imagen'} size={24} />
      ) : post.cover && isVideo(post.cover) ? (
        <video src={`${source}#t=2.5`} muted playsInline preload="metadata" onError={() => setFailed(true)} />
      ) : (
        <img src={source} alt="" loading="lazy" onError={() => setFailed(true)} />
      )}
    </span>
  );
}

function Publicacion({ post, network, onOpen }: { post: AccountPost; network: Network; onOpen: (item: string) => void }) {
  const { reach } = post.metrics;
  const body = (
    <>
      <Portada post={post} />
      <span className="etiqueta">{reach === null ? <i>Sin dato de alcance</i> : <>{plain.format(reach)} <i>de alcance</i></>}</span>
      <span className="sq-analitica-titulo nota">{post.title || 'Sin texto'}</span>
    </>
  );
  if (post.item) {
    const { item } = post;
    return <button type="button" className="sq-analitica-publicacion" onClick={() => onOpen(item)}>{body}</button>;
  }
  // No salió de la app: solo se puede ver en su red.
  return (
    <a className="sq-analitica-publicacion" href={post.permalink} target="_blank" rel="noreferrer">
      {body}
      <span className="sq-chat-oculto">Se abre en {NETWORK_LABEL[network]}</span>
    </a>
  );
}

/** La forma de una red mientras responden sus cuentas: la tabla de todos los perfiles, o las cifras y las portadas de uno. */
function Esperando({ network, accounts, all }: { network: Network; accounts: number; all: boolean }) {
  const figures = CIFRAS[network];
  return (
    <div className="sq-esqueleto sq-analitica-esqueleto" role="status" aria-busy="true" aria-label={`Cargando ${NETWORK_LABEL[network]}`}>
      <div className={all ? 'sq-analitica-tabla' : 'sq-analitica-tabla sq-analitica-sola'}>
        <div className="sq-analitica-cifras">
          {all && <div className="sq-analitica-quien"><i /></div>}
          {figures.map(([metric]) => <div key={metric}><i /><i /></div>)}
        </div>
        {accounts > 1 && (
          <div className="sq-analitica-cuentas">
            {Array.from({ length: accounts }, (_, row) => <div key={row} className="sq-analitica-cuenta"><i />{figures.map(([metric]) => <i key={metric} />)}</div>)}
          </div>
        )}
      </div>
      {!all && (
        <div className="sq-analitica-publicaciones">
          {Array.from({ length: FITS }, (_, each) => <div key={each}><i /><i /><i /></div>)}
        </div>
      )}
    </div>
  );
}

type RedProps = {
  network: Network;
  /** Con todos los perfiles van solo los totales, en tabla; las publicaciones son de cada uno. */
  all: boolean;
  accounts: ChannelKey[];
  readings: Record<string, Lectura>;
  nameOf: (profile: string) => string;
  timezone: string;
  busy: boolean;
  onProfile: (profile: string) => void;
  onPiece: (item: string, profile: string) => void;
  onAccounts: (profile: string) => void;
  onRetry: (accounts: ChannelKey[]) => void;
};

/** Una red: de todos los perfiles, lo que suma cada cuenta; de uno, sus cifras y lo que publicó, de mayor a menor alcance. */
function Red({ network, all, accounts, readings, nameOf, timezone, busy, onProfile, onPiece, onAccounts, onRetry }: RedProps) {
  const label = NETWORK_LABEL[network];
  const rows = accounts.map((account) => ({ account, id: account.profile_id, name: nameOf(account.profile_id), reading: readings[keyOf(account)] as Lectura | undefined }));
  const alone = rows.length === 1;
  const known = rows.flatMap((row) => (row.reading?.data ? [{ ...row, data: row.reading.data }] : []));
  const posts = known.flatMap(({ id, data }) => data.posts.map((post) => ({ post, owner: id }))).sort((a, b) => byReach(a.post, b.post));
  const waiting = rows.some(({ reading }) => !reading);
  const followers = (data?: AccountResults) => (data && data.followers !== null ? `${plain.format(data.followers)} seguidores` : '');
  const when = (data: AccountResults) => dayAndTime(new Date(data.readAt).toISOString(), timezone);

  const silent = rows.filter(({ reading }) => reading?.failure === 'red' || reading?.data?.stale === 'red');
  const cut = rows.filter(({ reading }) => reading?.failure === 'cuenta' || reading?.data?.stale === 'cuenta');
  const partial = known.filter(({ data }) => data.warning && !data.stale);
  const every = posts.map(({ post }) => post);

  return (
    <section className="sq-analitica-red" aria-label={label} style={{ '--sq-cifras': CIFRAS[network].length } as CSSProperties}>
      <div className="sq-analitica-nombre">
        <Icono name={NETWORK_ICON[network]} size={20} />
        <h3 className="subtitulo">{label}</h3>
        {!waiting && <span className="nota">{[alone && followers(known[0]?.data), every.length > 0 && count(every.length)].filter(Boolean).join(' · ')}</span>}
      </div>
      {waiting ? (
        <Esperando network={network} accounts={rows.length} all={all} />
      ) : (
        <>
          {silent.length > 0 && (
            <Mensaje tone="advertencia" action={{ label: 'Reintentar', onAct: () => onRetry(silent.map(({ account }) => account)), disabled: busy }}>
              {label} no entregó las cifras.{' '}
              {silent.map(({ name, reading }) => {
                const text = reading?.data ? `cifras del ${when(reading.data)}.` : 'sin una lectura anterior.';
                return alone ? text.replace(/^./, (first) => first.toUpperCase()) : `${name}: ${text}`;
              }).join(' ')}
            </Mensaje>
          )}
          {cut.map(({ id, name, reading }) => (
            <Mensaje key={id} tone="advertencia" action={{ label: 'Reconectar', onAct: () => onAccounts(id) }}>
              La cuenta de {name} está desconectada.{reading?.data && ` Sus cifras son del ${when(reading.data)}.`}
            </Mensaje>
          ))}
          {partial.map(({ account, id, name, data }) => (
            <Mensaje key={id} tone="advertencia" action={data.unanswered ? { label: 'Reintentar', onAct: () => onRetry([account]), disabled: busy } : network === 'instagram' ? { label: 'Reconectar', onAct: () => onAccounts(id) } : undefined}>
              {name}: {data.warning}
            </Mensaje>
          ))}
          {known.length > 0 && every.length === 0 && <p className="sq-analitica-nada cuerpo">{NOTHING}</p>}
          {every.length > 0 && !measured(every) && <p className="sq-analitica-nada cuerpo">{UNMEASURED}</p>}
          {measured(every) && (
            <>
              <div className={all ? 'sq-analitica-tabla' : 'sq-analitica-tabla sq-analitica-sola'}>
                <div className="sq-analitica-cifras">
                  {all && (
                    <div className="sq-analitica-quien">
                      <span className="etiqueta">{alone ? rows[0].name : 'Total'}</span>
                      {known.length < rows.length && <span className="nota">Solo {known.map(({ name }) => name).join(', ')}</span>}
                    </div>
                  )}
                  {CIFRAS[network].map(([metric, name]) => {
                    const { total, from } = add(every, metric);
                    return (
                      <div key={metric}>
                        {total === null ? <span className="sq-analitica-sin cuerpo">Sin dato</span> : <span className="titulo-2">{plain.format(total)}</span>}
                        <span className="cuerpo">{name}</span>
                        {total !== null && from < every.length && <span className="nota">En {from} de {every.length}</span>}
                      </div>
                    );
                  })}
                </div>
                {!alone && (
                  <div className="sq-analitica-cuentas">
                    {rows.map(({ id, name, reading }) => {
                      const own = reading?.data?.posts ?? [];
                      return (
                        <button key={id} type="button" className="sq-analitica-cuenta cuerpo" onClick={() => onProfile(id)}>
                          <span className="sq-analitica-quien">
                            <b className="etiqueta">{name}</b> <span className="nota">{followers(reading?.data)}</span>
                          </span>
                          {!measured(own) ? (
                            <span className="sq-analitica-ancha">{!reading?.data ? 'Sin lectura' : own.length ? UNMEASURED : NOTHING}</span>
                          ) : (
                            CIFRAS[network].map(([metric, figure]) => {
                              const { total } = add(own, metric);
                              return <span key={metric}>{total === null ? 'Sin dato' : plain.format(total)} <span className="sq-analitica-cifra nota">{figure.toLowerCase()}</span></span>;
                            })
                          )}
                          <Icono name="derecha" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {/* Una sola fila que se desplaza de lado: no hay nada que desplegar. */}
              {!all && (
                <div className="sq-analitica-publicaciones" role="group" aria-label="Publicaciones, de mayor a menor alcance">
                  {posts.map(({ post, owner }) => <Publicacion key={`${owner}/${post.id}`} post={post} network={network} onOpen={(item) => onPiece(item, owner)} />)}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

type Props = {
  profiles: Profile[] | null;
  /** El perfil que se mira; null para verlos todos. */
  profile: string | null;
  timezone: string;
  onProfile: (profile: string | null) => void;
  onPiece: (item: string, profile: string) => void;
  /** Lleva a las cuentas de un perfil, para conectarlas. */
  onAccounts: (profile?: string) => void;
  onClose: () => void;
};

/** Las cifras que dan las redes de lo publicado, de todos los perfiles o de uno, en una ventana sobre la app. */
export function Analitica({ profiles, profile, timezone, onProfile, onPiece, onAccounts, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const { value: accounts, error, retry } = useCarga(useCallback(() => api<ChannelKey[]>('/insights/channels'), []));
  const [readings, setReadings] = useState<Record<string, Lectura>>({});
  const [busy, setBusy] = useState(false);
  /** Cada cuenta se muestra apenas responde: una red lenta o caída no detiene a la otra. */
  const read = useCallback(async (which: ChannelKey[], refresh: boolean) => {
    setBusy(true);
    await Promise.all(which.map(async (account) => {
      const query = new URLSearchParams({ profile: account.profile_id, network: account.network, ...(refresh && { refresh: '1' }) });
      const reading: Lectura = await api<AccountResults>(`/insights?${query}`).then(
        (data) => ({ data }),
        (failure) => ({ failure: failure instanceof ApiError && failure.status === 409 ? 'cuenta' : 'red' }),
      );
      setReadings((now) => {
        const before = now[keyOf(account)]?.data;
        return { ...now, [keyOf(account)]: reading.failure && before ? { data: { ...before, stale: reading.failure } } : reading };
      });
    }));
    setBusy(false);
  }, []);
  useEffect(() => {
    if (accounts) void read(accounts, false);
  }, [accounts, read]);

  const nameOf = (id: string) => profiles?.find((each) => each.id === id)?.name ?? id;
  const shown = (accounts ?? []).filter(({ profile_id }) => profile === null || profile_id === profile);
  const options = [{ value: '', label: 'Todos los perfiles' }, ...(profiles ?? []).map(({ id, name }) => ({ value: id, label: name }))];
  const choose = (value: string) => onProfile(value || null);
  const connect = <Boton tone="principal" onClick={() => onAccounts(profile ?? undefined)}>Conectar una cuenta</Boton>;

  return (
    <dialog
      ref={dialog}
      className="sq-analitica"
      aria-label="Analítica"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // Tocar fuera la cierra: el velo es parte del diálogo.
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className="sq-analitica-marco">
        <header className="sq-analitica-cabecera">
          <h2 className="titulo-3">Analítica</h2>
          <span className="nota">Últimos {ANALYTICS_DAYS} días</span>
          <span className={busy ? 'sq-analitica-gira' : undefined}>
            <BotonIcono icon="rehacer" label="Actualizar" disabled={busy || !shown.length} onClick={() => read(shown, true)} />
          </span>
          <BotonIcono icon="cerrar" label="Cerrar Analítica" onClick={onClose} />
        </header>
        <div className="sq-analitica-cuerpo">
          <nav className="sq-analitica-perfiles" aria-label="Perfiles">
            {options.map(({ value, label }) => (
              <button key={value} type="button" className="sq-analitica-perfil" aria-current={value === (profile ?? '') || undefined} onClick={() => choose(value)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="sq-analitica-selector">
            <Selector label="Perfil" value={profile ?? ''} options={options} onChange={choose} />
          </div>
          <div className="sq-analitica-detalle" key={profile ?? ''}>
            {!accounts ? (
              <Carga label="Cargando las cuentas" error={error} onRetry={retry} rows={6} />
            ) : !shown.length ? (
              <Vacio icon="enlace" title={profile === null ? 'No hay cuentas conectadas' : `${nameOf(profile)} no tiene cuentas conectadas`} action={connect}>
                Conecta Instagram o LinkedIn para ver sus cifras.
              </Vacio>
            ) : (
              REDES.filter((network) => shown.some((account) => account.network === network)).map((network) => (
                <Red
                  key={network}
                  network={network}
                  all={profile === null}
                  accounts={shown.filter((account) => account.network === network)}
                  readings={readings}
                  nameOf={nameOf}
                  timezone={timezone}
                  busy={busy}
                  onProfile={onProfile}
                  onPiece={onPiece}
                  onAccounts={onAccounts}
                  onRetry={(which) => read(which, true)}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
