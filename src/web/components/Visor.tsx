import { useCallback, useEffect, useState } from 'react';
import { channelId, composesOnPhoto, type CopyRef, type CopyVersion, NETWORK_LABEL, type Publication, type Slide, slideLines } from '../../server/domain.ts';
import { api, type ItemView, spokenDate, STATUS_LABEL } from '../api.ts';
import { Boton } from './Boton.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Medios } from './Medios.tsx';
import { PanelLateral } from './PanelLateral.tsx';
import { Programar } from './Programar.tsx';
import { Selector } from './Selector.tsx';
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
  /** Cambia cuando algo del hilo avanza: el visor vuelve a leer la pieza. */
  pulse: string;
  onClose: () => void;
  /** Deja la pieza citada en el mensaje que se está escribiendo; con `copy`, en esa versión de su texto. */
  onAsk: (title: string, copy?: CopyRef) => void;
  /** Abre la pieza completa. */
  onOpen: () => void;
};

/** Cómo está el texto de un canal, que puede no ser como está la pieza. */
function stateOf(item: ItemView, publication: Publication): [string, Tono] {
  if (publication.status === 'publicada') return ['Publicada', 'exito'];
  if (publication.status === 'publicando') return ['Publicando', 'acento'];
  if (publication.withdrawn) return ['Por aprobar', 'advertencia'];
  if (item.status === 'revision') return ['En revisión', 'advertencia'];
  return [STATUS_LABEL[item.status], item.status === 'aprobada' ? 'exito' : item.status === 'error' ? 'error' : 'neutra'];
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

/** Una pieza junto al chat, para revisar el texto de cada canal: ver sus versiones, compararlas, volver a una, aprobar y programar. */
export function Visor({ item: id, profile, timezone, target, pulse, onClose, onAsk, onOpen }: Props) {
  const [item, setItem] = useState<ItemView | null>(null);
  const [failure, setFailure] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [channel, setChannel] = useState(target ? channelId(target) : '');
  /** La versión elegida para mirar; null sigue a la que está en uso. */
  const [picked, setPicked] = useState<number | null>(target?.number ?? null);
  const [against, setAgainst] = useState<number | null>(null);
  const [scheduling, setScheduling] = useState(false);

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

  if (!item) {
    return (
      <PanelLateral title="Pieza" onClose={onClose} actions={failure && <Boton onClick={() => load().catch((error: Error) => setFailure(error.message))}>Reintentar</Boton>}>
        <p className={failure ? 'sq-visor-error cuerpo' : 'sq-visor-detalle cuerpo'} role={failure ? 'alert' : 'status'}>
          {failure || 'Cargando la pieza…'}
        </p>
      </PanelLateral>
    );
  }

  const publications = item.publications ?? [];
  const publication = publications.find((entry) => channelId(entry) === channel) ?? publications[0];
  if (!publication) {
    return (
      <PanelLateral title={item.title} onClose={onClose} actions={<Boton onClick={onOpen}>Abrir pieza</Boton>}>
        <p className="cuerpo">Esta pieza no sale en ningún canal. Ábrela para elegir uno.</p>
      </PanelLateral>
    );
  }
  const here = channelId(publication);
  const channels = item.active_channels.map((entry) => ({ value: channelId(entry), label: `${entry.profile_name} en ${NETWORK_LABEL[entry.network]}` }));
  const path = `/items/${id}/publications/${here}`;
  const versions = (item.copy_versions ?? []).filter((entry) => channelId(entry) === here);
  const shown = versions.find(({ number }) => number === (picked ?? publication.copy_version)) ?? versions.find(({ number }) => number === publication.copy_version);
  const compared = versions.find(({ number }) => number === against && number !== shown?.number);
  /** Una story sale sin copy: lo que dice está en la imagen, y no hay versiones de un texto que mirar. */
  const story = item.format === 'story';
  const cited = !story && shown ? { profile_id: shown.profile_id, network: shown.network, number: shown.number } : undefined;
  const inUse = story || shown?.number === publication.copy_version;
  const sent = publication.status === 'publicada' || publication.status === 'publicando';
  const pending = publications.filter(({ status }) => status !== 'publicada' && status !== 'publicando');
  /** Todo lo que falta por salir ya se confirmó: solo se puede mover. */
  const confirmed = item.status === 'aprobada' && !pending.some(({ withdrawn }) => withdrawn);
  /** Mirando una versión que no está en uso no se programa: no es la que saldría. */
  const schedulable = (!shown || inUse) && pending.length > 0 && (item.status === 'aprobada' || item.allowed.moves.includes('aprobada'));
  const [state, tone] = stateOf(item, publication);

  async function act(run: () => Promise<unknown>) {
    // El botón se desactiva o desaparece: el foco se queda en el panel, para seguir con el teclado.
    document.activeElement?.closest('dialog')?.focus({ preventScroll: true });
    setBusy(true);
    setProblem('');
    try {
      await run();
      setPicked(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
    // También tras un fallo: pudo cambiar por otro lado.
    await load().catch(() => {});
    setBusy(false);
  }

  return (
    <>
    <PanelLateral
      title={item.title}
      badge={<Insignia tone={tone}>{state}</Insignia>}
      onClose={onClose}
      actions={
        <>
          {(cited || (story && item.assets.length > 0)) && !sent && (
            <Boton disabled={busy} onClick={() => onAsk(item.title, cited)}>
              Pedir un cambio
            </Boton>
          )}
          {shown && !inUse && !sent && (
            <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`${path}/versions/${shown.number}/restore`, 'POST', { expected: publication.copy_version }))}>
              Usar esta versión
            </Boton>
          )}
          {schedulable && (
            <Boton tone={confirmed ? 'neutro' : 'principal'} disabled={busy} onClick={() => setScheduling(true)}>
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
      {publication.withdrawn && !sent && (
        <p className="sq-visor-detalle cuerpo">Falta aprobar lo que sale en este canal. No sale hasta que lo apruebes.</p>
      )}
      {channels.length === 1 && <p className="sq-visor-detalle cuerpo">{channels[0].label}</p>}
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
      {shown && !story && (
        <Versiones
          versions={versions.map(({ number }) => ({ number, label: `Versión ${number}${number === publication.copy_version ? ' · en uso' : ''}` }))}
          shown={shown.number}
          onShow={(number) => setPicked(number === publication.copy_version ? null : number)}
          against={compared?.number ?? null}
          onAgainst={setAgainst}
        />
      )}
      <Medios assets={item.assets} />
      {story ? (
        composesOnPhoto(item) && item.assets.length > 0 && <TextoDeStory slides={item.spec?.slides ?? []} />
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
      {item.status === 'aprobada' && item.scheduled_at && !sent && !publication.withdrawn && <p className="sq-visor-detalle nota">Sale el {spokenDate(item.scheduled_at, timezone)}.</p>}
      <div>
        <Boton tone="texto" onClick={onOpen}>
          Abrir pieza
        </Boton>
      </div>
    </PanelLateral>
    {scheduling && (
      <Programar
        item={id}
        scheduled={confirmed}
        onClose={() => setScheduling(false)}
        onScheduled={() => load().catch(() => {})}
      />
    )}
    </>
  );
}
