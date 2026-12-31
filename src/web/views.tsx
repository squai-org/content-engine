import type { ReactNode } from 'react';
import { type AppStatus, type CopyRef, type FileLink, type ItemView, principalOf, type Profile } from './api.ts';
import type { CabeceraProps } from './components/Cabecera.tsx';
import { NuevaIdea } from './components/NuevaIdea.tsx';
import type { Cita } from './components/Tareas.tsx';
import type { Momento } from './components/Tarjetas.tsx';
import { Visor } from './components/Visor.tsx';
import { proposeDraft } from './drafts.ts';
import { openProposal } from './publicaciones.ts';
import { NEW_PIECE, type Place, type View } from './place.ts';
import { Analytics } from './views/Analytics.tsx';
import { Automation } from './views/Automation.tsx';
import { Calendar } from './views/Calendar.tsx';
import { Chat, type Hilo } from './views/Chat.tsx';
import { Learnings } from './views/Learnings.tsx';
import { GENERAL, Library } from './views/Library.tsx';
import type { LogsScope } from './views/Logs.tsx';
import { Profiles } from './views/Profiles.tsx';
import { Server } from './views/Server.tsx';
import { Settings } from './views/Settings.tsx';

/** Una pieza que se abre en el centro y qué se viene a ver de ella: la versión del texto de un canal, una lámina, un instante del video o una ejecución. */
export type Aim = {
  item: string;
  /** Su perfil dueño, si no es el activo ni está entre las piezas que ya se leyeron. */
  profile?: string;
  copy?: CopyRef | null;
  slide?: number;
  moment?: Momento;
  run?: string;
  /** La fecha con que empieza una idea nueva. */
  at?: string | null;
};

/** Lo que la app le da a cada vista. */
export type Shell = {
  status: AppStatus;
  /** El perfil activo: el elegido arriba del centro, para todo lo que no indique otro. */
  profile: string;
  items: ItemView[];
  /** Las piezas ya llegaron; si no, por qué. */
  itemsLoaded: boolean;
  itemsError: string;
  place: Place;
  /** Va a otro lugar y lo deja en la URL. Lo que no se indica (perfil, hilo) queda sin elegir. */
  go: (place: Place) => void;
  /** Cambia el día, el modo o el filtro de la vista abierta. */
  adjust: (change: Partial<Place>) => void;
  /** `null` mientras cargan; si no se pudo, por qué. */
  profiles: Profile[] | null;
  profilesError: string;
  loadProfiles: () => Promise<void>;
  /** Abre el menú, y Producción, donde no están a la vista. */
  onMenu: CabeceraProps['onMenu'];
  tasks: CabeceraProps['tasks'];
  /** La cabecera de una vista que lleva la suya. */
  header: (own: Pick<CabeceraProps, 'title' | 'before'>) => ReactNode;
  /** A dónde devuelve la flecha, si se vino del Calendario a buscar un mensaje. */
  back?: () => void;
  /** Cambia cuando se hizo algo desde Producción o desde una pieza. */
  changes: number;
  /** Algo del hilo avanzó. */
  onPulse: (pulse: string) => void;
  /** Qué se vino a ver de la pieza abierta en el centro. */
  aim: Aim | null;
  openPiece: (aim: Aim) => void;
  closePiece: () => void;
  /** Se creó la pieza que se estaba escribiendo: queda abierta en su lugar. */
  pieceCreated: (item: ItemView) => void;
  /** Algo de la pieza abierta cambió. */
  pieceChanged: () => void;
  /** Abre el chat de una pieza al lado; con `about`, con lo señalado ya citado. */
  askChange: (item: string, about?: Cita) => void;
  /** Abre en la Biblioteca el archivo de una regla. */
  showFile: (file: FileLink) => void;
  /** Vuelve a pedir las piezas. */
  refresh: () => Promise<void>;
  /** Vuelve a pedir el estado de la app y las piezas. */
  boot: () => Promise<void>;
  showLogs: (scope: LogsScope) => void;
  /** De vuelta de conectar una cuenta: el perfil que la conectó y el error, si lo hubo. */
  connection?: { profile: string; notice: string };
  logs?: LogsScope;
  library: {
    scope: string;
    file?: FileLink;
  };
};

type ViewSpec = {
  label: string;
  /** Dibuja su cabecera ella misma. */
  ownHeader?: boolean;
  render: (shell: Shell) => ReactNode;
};

/** Qué se vino a ver de una pieza. Si cambia, el detalle empieza de nuevo por ahí. */
const aimed = ({ item, copy, slide, moment, run }: Aim) => [item, copy && `${copy.profile_id}/${copy.network}/${copy.number}`, slide, moment && `${moment.version}@${moment.at}`, run].join();

/** Lo que se abre en el lugar del hilo: una pieza, o una idea nueva. */
function center({ status, go, aim, changes, closePiece, pieceCreated, pieceChanged, askChange, showFile }: Shell, profile: string, piece: string, { thread, pulse, reload }: Hilo) {
  const seen = aim?.item === piece ? aim : { item: piece };
  if (piece === NEW_PIECE) return <NuevaIdea profile={profile} timezone={status.timezone} at={seen.at ?? null} onCreated={pieceCreated} onClose={closePiece} />;
  return (
    <Visor
      key={aimed(seen)}
      item={piece}
      profile={profile}
      timezone={status.timezone}
      target={seen.copy}
      slide={seen.slide}
      moment={seen.moment}
      run={seen.run}
      proposal={thread && openProposal(thread.messages, piece)}
      onConfirmed={reload}
      pulse={`${pulse}/${changes}`}
      onChanged={pieceChanged}
      onClose={closePiece}
      onAsk={(about) => askChange(piece, about)}
      onWork={() => askChange(piece)}
      onThread={(id, message) => go({ view: 'chat', profile, thread: id, message })}
      onFile={showFile}
    />
  );
}

/** Un hilo del perfil. En Estudio es siempre el mismo: la conversación fija con el coordinador. */
function chat(shell: Shell, main: boolean) {
  const { profile: active, place, go, back, header, changes, onPulse, openPiece } = shell;
  const { profile = active, thread, message, piece, work } = place;
  return (
    <Chat
      key={`${profile}/${main ? 'principal' : (thread ?? '')}`}
      profile={profile}
      thread={main ? principalOf(profile) : thread}
      main={main}
      message={message}
      header={(title, before) => header({ title, before })}
      changes={changes}
      onPulse={onPulse}
      center={(hilo) => piece && center(shell, profile, piece, hilo)}
      onOpen={(item, copy, slide, moment) => openPiece({ item, copy, slide, moment })}
      work={work}
      onWork={(id) => go({ ...place, profile, work: id })}
      onThread={(id) => go({ view: 'chat', profile, thread: id })}
      onBack={back}
    />
  );
}

/** El registro de vistas: agregar una es agregar su id en `place.ts`, su entrada aquí y desde dónde se abre: el menú (`Menu.tsx`) o Ajustes (`Ajustes.tsx`). */
export const VIEWS: Record<View, ViewSpec> = {
  principal: {
    label: 'Estudio',
    ownHeader: true,
    render: (shell) => chat(shell, true),
  },
  chat: {
    label: 'Chat',
    ownHeader: true,
    render: (shell) => chat(shell, false),
  },
  calendario: {
    label: 'Calendario',
    ownHeader: true,
    render: ({ items, itemsLoaded, itemsError, status, profile, profiles, place, adjust, go, openPiece, refresh, profilesError, loadProfiles, onMenu, tasks }) => (
      <Calendar
        items={items}
        loaded={itemsLoaded}
        error={itemsError}
        owner={profile}
        timezone={status.timezone}
        onOpen={(item, owner) => openPiece({ item, profile: owner })}
        onCreate={(at, owner) => openPiece({ item: NEW_PIECE, profile: owner, at })}
        onChanged={refresh}
        profiles={profiles}
        profilesError={profilesError}
        onLoadProfiles={loadProfiles}
        onReconnect={(owner) => go({ view: 'perfiles', profile: owner })}
        onMenu={onMenu}
        tasks={tasks}
        place={place}
        onPlace={adjust}
      />
    ),
  },
  aprendizajes: {
    label: 'Aprendizajes',
    render: ({ profile, openPiece }) => <Learnings key={profile} profile={profile} onOpen={(item) => openPiece({ item })} />,
  },
  analitica: { label: 'Analítica', render: ({ profile }) => <Analytics key={profile} profile={profile} /> },
  perfiles: {
    label: 'Perfiles',
    render: ({ status, place, go, boot, connection }) => (
      <Profiles
        open={place.profile}
        onOpen={(profile) => go({ view: 'perfiles', profile })}
        timezone={status.timezone}
        onLibrary={(profile) => go({ view: 'biblioteca', profile })}
        onPlanningSaved={boot}
        onChannelsChanged={boot}
        returned={connection}
      />
    ),
  },
  biblioteca: {
    label: 'Biblioteca',
    render: ({ go, library, profile }) => (
      <Library
        scope={library.scope}
        onScope={(profile) => go({ view: 'biblioteca', profile })}
        onAsk={(text) => {
          // Lo general se pide en el chat del perfil activo.
          const asked = library.scope === GENERAL ? profile : library.scope;
          proposeDraft(asked, text);
          go({ view: 'chat', profile: asked });
        }}
        file={library.file}
      />
    ),
  },
  automatizacion: {
    label: 'Automatización',
    render: ({ status, boot }) => <Automation status={status} onSaved={boot} />,
  },
  ajustes: { label: 'Credenciales', render: () => <Settings /> },
  servidor: {
    label: 'Servidor',
    // Pedir los registros de una ejecución desde aquí abre su pestaña.
    render: ({ logs, openPiece, refresh, showLogs }) => <Server key={logs ? JSON.stringify(logs) : ''} logs={logs} onOpenRun={(item, run) => openPiece({ item, run })} onChanged={refresh} onShowLogs={showLogs} />,
  },
};
