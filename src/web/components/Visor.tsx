import { useCallback, useEffect, useState } from 'react';
import { channelId, composesOnPhoto, type CopyRef, type CopyVersion, formatIn, guionText, type Look, NETWORK_LABEL, type Publication, type Slide, slideLines } from '../../server/domain.ts';
import { api, appBase, type Card, FORMAT_LABEL, isVideo, type ItemView, spokenDate, STATUS_LABEL } from '../api.ts';
import type { Proposal } from '../publicaciones.ts';
import { Boton } from './Boton.tsx';
import { Enlace } from './Enlace.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Laminas } from './Laminas.tsx';
import { Medios } from './Medios.tsx';
import { PanelCentral } from './PanelCentral.tsx';
import { Programar } from './Programar.tsx';
import { Informe } from './Informe.tsx';
import { Salida } from './Salida.tsx';
import { Selector } from './Selector.tsx';
import type { Momento } from './Tarjetas.tsx';
import { type Toma, Tomas } from './Tomas.tsx';
import { Comparacion, Versiones } from './Versiones.tsx';
import './Visor.css';

const POLL_MS = 4000;

type Props = {
  item: string;
  /** El perfil del chat: la pieza de otro no se muestra. */
  profile: string;
  timezone: string;
  /** La versión que se vino a ver; sin ella, la que está en uso. */
  target?: CopyRef | null;
  /** La lámina que se vino a ver, desde 1. */
  slide?: number;
  /** El instante del video que se vino a ver, en la versión en que se señaló. */
  moment?: Momento;
  /** Lo que el hilo propone publicar de esta pieza y espera a la persona: se ve completo y se confirma aquí. */
  proposal?: Proposal | null;
  /** Se confirmó, o no se pudo: el hilo se vuelve a leer. */
  onConfirmed: () => void;
  /** Cambia cuando algo del hilo avanza: el visor vuelve a leer la pieza. */
  pulse: string;
  onClose: () => void;
  /** Deja citado en el mensaje que se está escribiendo lo que se mira: la versión del texto y, si hay varias, la lámina, o un instante del video. */
  onAsk: (title: string, copy?: CopyRef, slide?: number, moment?: Momento) => void;
  /** Abre la pieza completa. */
  onOpen: () => void;
};

/** Cómo está el texto de un canal, que puede no ser como está la pieza. */
function stateOf(item: ItemView, publication: Publication): [string, Tono] {
  if (publication.status === 'publicada') return ['Publicada', 'exito'];
  if (publication.status === 'publicando') return ['Publicando', 'acento'];
  if (publication.withdrawn) return ['Por aprobar', 'advertencia'];
  if (item.status === 'revision') return ['En revisión', 'advertencia'];
  return [STATUS_LABEL[item.status], item.status === 'aprobada' ? 'programada' : item.status === 'error' ? 'error' : 'neutra'];
}

const origin = ({ author, base }: CopyVersion) =>
  `${author === 'persona' ? 'La escribiste tú' : 'La escribió el agente'}${base ? ` a partir de la versión ${base}` : ''}.`;

/** Lo que dice la imagen de una story, para leerlo sin mirarla. */
function TextoDeStory({ slides }: { slides: Slide[] }) {
  const lines = slides.flatMap(slideLines);
  return (
    <section className="sq-visor-texto cuerpo" aria-label="Texto de la story">
      <p>{lines.join('\n') || 'La foto va sola, sin texto.'}</p>
    </section>
  );
}

/** Una pieza en el centro, en el lugar del chat, para revisar sus láminas y el texto de cada canal: ver sus versiones, compararlas, volver a una, aprobar y programar. */
export function Visor({ item: id, profile, timezone, target, slide, moment, proposal, onConfirmed, pulse, onClose, onAsk, onOpen }: Props) {
  const [item, setItem] = useState<ItemView | null>(null);
  const [failure, setFailure] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [channel, setChannel] = useState(target ? channelId(target) : '');
  /** La versión elegida para mirar; null sigue a la que está en uso. */
  const [picked, setPicked] = useState<number | null>(target?.number ?? null);
  const [against, setAgainst] = useState<number | null>(null);
  /** Lo mismo con las láminas o el video, que tienen sus propias versiones. */
  const [pickedLook, setPickedLook] = useState<number | null>(moment?.version ?? null);
  const [againstLook, setAgainstLook] = useState<number | null>(null);
  /** La lámina que se mira, desde 0. */
  const [current, setCurrent] = useState((slide ?? 1) - 1);
  const [scheduling, setScheduling] = useState(false);
  /** Con una propuesta se ve primero lo que va a salir; desde ahí se pueden mirar las otras versiones. */
  const [comparing, setComparing] = useState(false);

  const load = useCallback(async () => {
    const loaded = await api<ItemView>(`/items/${id}`);
    if (loaded.profile_id !== profile) throw new Error('Esa pieza no está en este perfil.');
    // Si se vino a ver la que está en uso, se sigue en ella cuando llegue otra.
    setPicked((current) => {
      const inUse = target && loaded.publications?.find((entry) => channelId(entry) === channelId(target))?.copy_version;
      return target && current === target.number && inUse === current ? null : current;
    });
    setItem(loaded);
    setFailure('');
  }, [id, profile, target]);

  useEffect(() => {
    let live = true;
    const read = () => load().catch((error: Error) => live && setFailure(error.message));
    read();
    const timer = setInterval(read, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load, pulse]);

  // Al confirmar o al cambiar de vista desaparece el botón que tenía el foco: sigue en el panel, para el teclado.
  useEffect(() => {
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('dialog.sq-central')?.focus({ preventScroll: true });
  }, [proposal?.id, comparing]);

  if (!item) {
    return (
      <PanelCentral title="Pieza" what="la pieza" onClose={onClose} actions={failure && <Boton onClick={() => load().catch((error: Error) => setFailure(error.message))}>Reintentar</Boton>}>
        <p className={failure ? 'sq-visor-error cuerpo' : 'sq-visor-detalle cuerpo'} role={failure ? 'alert' : 'status'}>
          {failure || 'Cargando la pieza…'}
        </p>
      </PanelCentral>
    );
  }

  const publications = item.publications ?? [];
  const publication = publications.find((entry) => channelId(entry) === channel) ?? publications[0];
  if (!publication) {
    return (
      <PanelCentral title={item.title} what="la pieza" onClose={onClose} actions={<Boton onClick={onOpen}>Abrir pieza</Boton>}>
        <p className="cuerpo">Esta pieza no sale en ningún canal. Ábrela para elegir uno.</p>
      </PanelCentral>
    );
  }
  const here = channelId(publication);
  const channels = item.active_channels.map((entry) => ({ value: channelId(entry), label: `${entry.profile_name} en ${NETWORK_LABEL[entry.network]}` }));
  const path = `/items/${id}/publications/${here}`;
  const versions = (item.copy_versions ?? []).filter((entry) => channelId(entry) === here);
  const shown = versions.find(({ number }) => number === (picked ?? publication.copy_version)) ?? versions.find(({ number }) => number === publication.copy_version);
  const compared = versions.find(({ number }) => number === against && number !== shown?.number);
  /** Una story sale sin copy: lo que dice está en la imagen, y no hay versiones de un texto que mirar. */
  const story = formatIn(item, publication) === 'story';
  const cited = !story && shown ? { profile_id: shown.profile_id, network: shown.network, number: shown.number } : undefined;
  const inUse = story || shown?.number === publication.copy_version;
  const looks = item.looks ?? [];
  const lookInUse = looks.find(({ assets }) => assets.join() === item.assets.join()) ?? looks.at(-1);
  /** Lo que se veía en una versión: entre `from` e `iteration` solo cambió el copy. */
  const lookOf = (version: number | null | undefined) => looks.find(({ from, iteration }) => version != null && from <= version && version <= iteration);
  const look = lookOf(pickedLook) ?? lookInUse;
  const comparedLook = looks.find(({ iteration }) => iteration === againstLook && iteration !== look?.iteration);
  const film = item.assets.some(isVideo);
  const filmOf = (entry: Look): Toma => ({ label: nameOfLook(entry.iteration), src: entry === lookInUse ? `${appBase}media/${item.assets.find(isVideo)}` : `${appBase}api/items/${id}/composicion/video?version=${entry.iteration}` });
  /** Se miran láminas o un video que no son las que saldrían: no se pide un cambio ni se programa sobre ellas. */
  const oldLook = look !== lookInUse;
  const nameOfLook = (iteration: number) => `Versión ${iteration}${iteration === lookInUse?.iteration ? ' · en uso' : ''}`;
  const slides = oldLook && look ? look.assets : item.assets;
  const at = Math.min(current, slides.length - 1);
  const several = item.assets.length > 1;
  const redrawable = item.status === 'revision' || item.status === 'error';
  const sent = publication.status === 'publicada' || publication.status === 'publicando';
  const pending = publications.filter(({ status }) => status !== 'publicada' && status !== 'publicando');
  /** Todo lo que falta por salir ya se confirmó: solo se puede mover. */
  const confirmed = item.status === 'aprobada' && !pending.some(({ withdrawn }) => withdrawn);
  /** Mirando una versión que no está en uso no se programa: no es la que saldría. */
  const schedulable = !oldLook && (!shown || inUse) && pending.length > 0 && (item.status === 'aprobada' || item.allowed.moves.includes('aprobada'));
  const [state, tone] = stateOf(item, publication);
  /** Solo del texto en uso: una versión anterior no es la que se revisó. */
  const report = inUse && !oldLook ? item.copy_reports?.[here] : undefined;
  const output = proposal?.summary.output;
  const offered = proposal && output && !comparing ? { ...proposal, output } : null;
  const hasVersions = versions.length > 1 || looks.length > 1;
  /** La última corrección del video no se pudo hacer: se repite con lo que se pidió, o se vuelve a otra versión. */
  const lastJob = item.jobs?.at(-1);
  const failed = film && item.status === 'error' && lastJob?.action === 'revise' && lastJob.status === 'failed';
  /** El video de ahora se corrige por instantes; el que hizo la persona sale como está. */
  const annotatable = film && !oldLook && !sent && item.allowed.moves.includes('ajustes');

  async function act(run: () => Promise<unknown>) {
    // El botón se desactiva o desaparece: el foco se queda en el panel, para seguir con el teclado.
    document.activeElement?.closest('dialog')?.focus({ preventScroll: true });
    setBusy(true);
    setProblem('');
    try {
      await run();
      setPicked(null);
      setPickedLook(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
    // También tras un fallo: pudo cambiar por otro lado.
    await load().catch(() => {});
    setBusy(false);
  }

  /** Confirma exactamente lo que se está viendo: si algo cambió, el servidor no la ejecuta y lo dice. */
  const confirmOffer = (id: string) =>
    act(async () => {
      try {
        const { error } = (await api(`/profiles/${profile}/proposals/${id}/confirm`, 'POST')) as Extract<Card, { type: 'propuesta' }>;
        if (error) throw new Error(error);
      } finally {
        onConfirmed();
      }
    });
  const dialog = scheduling && (
    <Programar
      item={id}
      scheduled={confirmed}
      onClose={() => setScheduling(false)}
      onScheduled={() => {
        onConfirmed();
        load().catch(() => {});
      }}
    />
  );

  if (offered) {
    const { at, timezone: zone } = offered.publication ?? { at: null, timezone };
    const [only, ...rest] = offered.output.destinations;
    const asked = !rest.length && only?.copy_version ? { profile_id: only.profile_id, network: only.network, number: only.copy_version } : undefined;
    return (
      <>
        <PanelCentral
          title={item.title}
          what="la pieza"
          onClose={onClose}
          actions={
            <>
              <Boton disabled={busy} onClick={() => onAsk(item.title, asked)}>
                Pedir un cambio
              </Boton>
              <Boton tone="principal" disabled={busy} onClick={() => confirmOffer(offered.id)}>
                {offered.summary.confirm}
              </Boton>
            </>
          }
        >
          {(problem || failure) && (
            <p className="sq-visor-error cuerpo" role="alert">
              {problem || failure}
            </p>
          )}
          <div className="sq-visor-ficha">
            <Insignia tone="advertencia">Por confirmar</Insignia>
            <dl className="sq-visor-datos cuerpo">
              <dt>Sale</dt>
              <dd>{at === 'ahora' || !at ? 'Al confirmar' : spokenDate(at, zone)}</dd>
            </dl>
            <p className="sq-visor-detalle nota">{offered.summary.detail}</p>
          </div>
          <Salida output={offered.output} />
          <div className="sq-visor-mas">
            {schedulable && (
              <Boton tone="texto" onClick={() => setScheduling(true)}>
                Elegir otra fecha
              </Boton>
            )}
            {(hasVersions || annotatable) && (
              <Boton tone="texto" onClick={() => setComparing(true)}>
                {hasVersions ? 'Ver versiones' : 'Señalar un instante'}
              </Boton>
            )}
            <Boton tone="texto" onClick={onOpen}>
              Abrir pieza
            </Boton>
          </div>
        </PanelCentral>
        {dialog}
      </>
    );
  }

  return (
    <>
    <PanelCentral
      title={item.title}
      what="la pieza"
      onClose={onClose}
      actions={
        <>
          {(cited || several || (story && item.assets.length > 0)) && !oldLook && !sent && (
            <Boton disabled={busy} onClick={() => onAsk(item.title, cited, several ? at + 1 : undefined)}>
              Pedir un cambio
            </Boton>
          )}
          {shown && !inUse && !sent && (
            <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`${path}/versions/${shown.number}/restore`, 'POST', { expected: publication.copy_version }))}>
              Usar esta versión
            </Boton>
          )}
          {oldLook && look?.usable && redrawable && (
            <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`/items/${id}/versions/${look.iteration}/reproduce`, 'POST'))}>
              Usar esta versión
            </Boton>
          )}
          {failed && !oldLook && (
            <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`/items/${id}/run`, 'POST', { action: 'produce' }))}>
              Reintentar
            </Boton>
          )}
          {item.allowed.approve && (
            <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`/items/${id}/approve`, 'POST'))}>
              {item.allowed.as_is ? 'Producir la imagen' : 'Aprobar preproducción'}
            </Boton>
          )}
          {schedulable && (
            <Boton tone={confirmed || failed ? 'neutro' : 'principal'} disabled={busy} onClick={() => setScheduling(true)}>
              {confirmed ? 'Cambiar horario' : 'Programar…'}
            </Boton>
          )}
        </>
      }
    >
      {(problem || failure) && (
        <p className="sq-visor-error cuerpo" role="alert">
          {problem || failure}
        </p>
      )}
      {failed && !oldLook && (
        <p className="sq-visor-error cuerpo" role="alert">
          No se pudo corregir el video: {item.error} Lo que ves es la versión anterior.
        </p>
      )}
      {(slides.length > 0 || looks.length > 1) && (
        <div className="sq-visor-imagen">
          {looks.length > 1 && look && (
            <Versiones
              label={film ? 'Versión del video' : looks.some(({ assets }) => assets.length > 1) ? 'Versión de las láminas' : 'Versión de la imagen'}
              againstLabel={film ? 'Comparar video con' : looks.some(({ assets }) => assets.length > 1) ? 'Comparar láminas con' : 'Comparar imagen con'}
              versions={looks.map(({ iteration }) => ({ number: iteration, label: nameOfLook(iteration) }))}
              shown={look.iteration}
              onShow={(number) => {
                setPickedLook(number === lookInUse?.iteration ? null : number);
                setPicked(null);
              }}
              against={comparedLook?.iteration ?? null}
              onAgainst={setAgainstLook}
            />
          )}
          {film && look ? (
            <Tomas
              key={look.iteration}
              shown={filmOf(look)}
              against={comparedLook && filmOf(comparedLook)}
              start={look === lookOf(moment?.version) ? moment?.at : undefined}
              onMark={annotatable ? (at) => onAsk(item.title, undefined, undefined, { version: item.iteration, at }) : undefined}
            />
          ) : slides.some(isVideo) ? (
            <Medios assets={slides} />
          ) : (
            slides.length > 0 && (
              <Laminas
                label={look ? nameOfLook(look.iteration) : ''}
                assets={slides}
                current={at}
                onCurrent={setCurrent}
                against={comparedLook && { label: nameOfLook(comparedLook.iteration), assets: comparedLook.assets }}
              />
            )
          )}
          {!film && comparedLook && comparedLook.assets.length !== slides.length && (
            <p className="sq-visor-detalle nota">
              La versión {comparedLook.iteration} tiene {comparedLook.assets.length} láminas y la {look?.iteration}, {slides.length}.
            </p>
          )}
          {oldLook && !sent && (
            <p className="sq-visor-detalle nota">
              {!look?.usable
                ? 'Esta versión se puede ver, pero ya no se puede volver a ella.'
                : redrawable
                  ? `Si la usas, vuelven también sus textos${story ? '' : ' y su copy'}.`
                  : 'Se puede volver a ella cuando la pieza esté en revisión.'}
            </p>
          )}
          {!oldLook && item.format === 'carrusel' && publication.network === 'linkedin' && item.assets.length > 0 && (
            <p className="nota">
              <Enlace href={`${appBase}api/items/${id}/documento.pdf`}>Documento PDF de {item.assets.length} páginas</Enlace>
            </p>
          )}
        </div>
      )}
      <div className="sq-visor-ficha">
        <Insignia tone={tone}>{state}</Insignia>
        {publication.withdrawn && !sent && (
          <p className="sq-visor-detalle cuerpo">Falta aprobar lo que sale en este canal. No sale hasta que lo apruebes.</p>
        )}
        {channels.length > 1 && (
          <Selector
            label="Canal"
            value={here}
            options={channels}
            onChange={(value) => {
              setChannel(value);
              setPicked(null);
              setAgainst(null);
            }}
          />
        )}
        <dl className="sq-visor-datos cuerpo">
          {item.scheduled_at && !sent && (
            <>
              <dt>Sale</dt>
              <dd>{spokenDate(item.scheduled_at, timezone)}</dd>
            </>
          )}
          {channels.length === 1 && (
            <>
              <dt>Canal</dt>
              <dd>{channels[0].label}</dd>
            </>
          )}
          <dt>Formato</dt>
          <dd>{FORMAT_LABEL[formatIn(item, publication)]}</dd>
        </dl>
        {!item.assets.length && item.spec && guionText(item.spec) && (
          <section className="sq-visor-texto cuerpo" aria-label="Guion">
            <h3 className="etiqueta">Guion</h3>
            <p>{guionText(item.spec)}</p>
          </section>
        )}
        {shown && !story && (
          <Versiones
            versions={versions.map(({ number }) => ({ number, label: `Versión ${number}${number === publication.copy_version ? ' · en uso' : ''}` }))}
            shown={shown.number}
            onShow={(number) => {
              setPicked(number === publication.copy_version ? null : number);
              setPickedLook(null);
            }}
            against={compared?.number ?? null}
            onAgainst={setAgainst}
          />
        )}
        {story ? (
          !oldLook && !item.final_file && composesOnPhoto(item) && item.assets.length > 0 && <TextoDeStory slides={item.spec?.slides ?? []} />
        ) : shown ? (
          <>
            <section className="sq-visor-texto cuerpo" aria-label="Texto">
              {compared ? <Comparacion before={compared.copy} after={shown.copy} /> : <p>{shown.copy}</p>}
            </section>
            {(shown.first_comment || compared?.first_comment) && (
              <section className="sq-visor-texto cuerpo" aria-label="Primer comentario">
                <h3 className="nota">Primer comentario</h3>
                {compared ? <Comparacion before={compared.first_comment} after={shown.first_comment} /> : <p>{shown.first_comment}</p>}
              </section>
            )}
            <p className="sq-visor-detalle nota">
              {origin(shown)}
              {shown.request && ` Pediste: «${shown.request}»`}
            </p>
          </>
        ) : (
          <p className="cuerpo">Este canal todavía no tiene texto.</p>
        )}
        {report && (story || shown) && <Informe report={report} />}
        <div className="sq-visor-mas">
          {proposal && comparing && (
            <Boton tone="texto" onClick={() => setComparing(false)}>
              Ver lo que sale
            </Boton>
          )}
          <Boton tone="texto" onClick={onOpen}>
            Abrir pieza
          </Boton>
        </div>
      </div>
    </PanelCentral>
    {dialog}
    </>
  );
}
