import type { ReactNode } from 'react';
import { type AppStatus, type CopyRef, type ItemView, principalOf } from './api.ts';
import type { CabeceraProps } from './components/Cabecera.tsx';
import type { Momento } from './components/Tarjetas.tsx';
import { proposeDraft } from './drafts.ts';
import type { Place, View } from './place.ts';
import { Analytics } from './views/Analytics.tsx';
import { Automation } from './views/Automation.tsx';
import { Calendar } from './views/Calendar.tsx';
import { Chat } from './views/Chat.tsx';
import { Learnings } from './views/Learnings.tsx';
import { Library, type LibraryTab } from './views/Library.tsx';
import type { LogsScope } from './views/Logs.tsx';
import { Profiles } from './views/Profiles.tsx';
import { Review } from './views/Review.tsx';
import { Server } from './views/Server.tsx';
import { Settings } from './views/Settings.tsx';

/** Una pieza que se abre en el centro: con qué versión del texto de un canal, en qué lámina o en qué instante del video. */
export type Aim = { item: string; copy?: CopyRef | null; slide?: number; moment?: Momento };

/** Lo que la app le da a cada vista. */
export type Shell = {
  status: AppStatus;
  /** El perfil activo: el elegido arriba del centro, para todo lo que no indique otro. */
  profile: string;
  items: ItemView[];
  place: Place;
  /** Va a otro lugar y lo deja en la URL. Lo que no se indica (perfil, hilo) queda sin elegir. */
  go: (place: Place) => void;
  /** Cambia el día, el modo o el filtro de la vista abierta. */
  adjust: (change: Partial<Place>) => void;
  /** La cabecera de una vista que lleva la suya. */
  header: (own: Pick<CabeceraProps, 'title' | 'before'>) => ReactNode;
  /** A dónde devuelve la flecha, si se vino del Calendario a buscar un mensaje. */
  back?: () => void;
  /** Cambia cuando se hizo algo desde Tareas. */
  changes: number;
  /** Algo del hilo avanzó. */
  onPulse: (pulse: string) => void;
  /** Qué se vino a ver de la pieza abierta en el centro. */
  aim: Aim | null;
  openPiece: (aim: Aim) => void;
  closePiece: () => void;
  /** Vuelve a pedir las piezas. */
  refresh: () => Promise<void>;
  /** Vuelve a pedir el estado de la app y las piezas. */
  boot: () => Promise<void>;
  openItem: (id: string) => void;
  openRun: (id: string, runId: string) => void;
  createItem: (scheduledAt: string | null, profile?: string) => void;
  showLogs: (scope: LogsScope) => void;
  /** De vuelta de conectar una cuenta: el perfil que la conectó y el error, si lo hubo. */
  connection?: { profile: string; notice: string };
  logs?: LogsScope;
  library: {
    scope: string;
    tab: LibraryTab;
    onTab: (tab: LibraryTab) => void;
    file?: string;
    services: string[];
  };
};

type ViewSpec = {
  label: string;
  render: (shell: Shell) => ReactNode;
};

/** Un hilo del perfil. En Estudio es siempre el mismo: la conversación fija con el coordinador. */
function chat({ profile: active, status, place: { profile = active, thread, message, piece, work }, go, back, header, changes, onPulse, aim, openPiece, closePiece, openItem }: Shell, main: boolean) {
  return (
    <Chat
      key={`${profile}/${main ? 'principal' : (thread ?? '')}`}
      profile={profile}
      timezone={status.timezone}
      thread={main ? principalOf(profile) : thread}
      main={main}
      message={message}
      header={(title, before) => header({ title, before })}
      changes={changes}
      onPulse={onPulse}
      piece={piece}
      aim={aim}
      onPiece={openPiece}
      onClosePiece={closePiece}
      work={work}
      onWork={(id) => go({ view: main ? 'principal' : 'chat', profile, thread, message, piece, work: id })}
      onThread={(id) => go({ view: 'chat', profile, thread: id })}
      onBack={back}
      onOpen={openItem}
    />
  );
}

/** El registro de vistas: agregar una es agregar su id en `place.ts`, su entrada aquí y desde dónde se abre: el menú (`Menu.tsx`) o Ajustes (`Ajustes.tsx`). */
export const VIEWS: Record<View, ViewSpec> = {
  principal: {
    label: 'Estudio',
    render: (shell) => chat(shell, true),
  },
  chat: {
    label: 'Chat',
    render: (shell) => chat(shell, false),
  },
  calendario: {
    label: 'Calendario',
    render: ({ items, status, profile, place, adjust, openItem, createItem, refresh }) => (
      <Calendar
        items={items}
        owner={profile}
        timezone={status.timezone}
        onOpen={openItem}
        onCreate={createItem}
        onChanged={refresh}
        place={place}
        onPlace={adjust}
      />
    ),
  },
  revision: {
    label: 'Revisión',
    render: ({ items, status, openItem }) => <Review items={items} timezone={status.timezone} onOpen={openItem} />,
  },
  aprendizajes: {
    label: 'Aprendizajes',
    render: ({ profile, openItem }) => <Learnings key={profile} profile={profile} onOpen={openItem} />,
  },
  analitica: { label: 'Analítica', render: ({ profile }) => <Analytics key={profile} profile={profile} /> },
  perfiles: {
    label: 'Perfiles',
    render: ({ status, place, go, openItem, boot, connection }) => (
      <Profiles
        open={place.profile}
        onOpen={(profile) => go({ view: 'perfiles', profile })}
        timezone={status.timezone}
        onOpenItem={openItem}
        onTaxonomySaved={boot}
        onChannelsChanged={boot}
        returned={connection}
      />
    ),
  },
  biblioteca: {
    label: 'Biblioteca',
    render: ({ go, library }) => (
      <Library
        scope={library.scope}
        onScope={(profile) => go({ view: 'biblioteca', profile })}
        onAsk={(text) => {
          proposeDraft(library.scope, text);
          go({ view: 'chat', profile: library.scope });
        }}
        tab={library.tab}
        onTab={library.onTab}
        initial={library.file}
        services={library.services}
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
    render: ({ logs, openRun, refresh, showLogs }) => <Server key={logs ? JSON.stringify(logs) : ''} logs={logs} onOpenRun={openRun} onChanged={refresh} onShowLogs={showLogs} />,
  },
};
