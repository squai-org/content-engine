import type { ReactNode } from 'react';
import { type AppStatus, type ConversationSummary, type ItemView, principalOf } from './api.ts';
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
import { Queue } from './views/Queue.tsx';
import { Review } from './views/Review.tsx';
import { Server } from './views/Server.tsx';
import { Settings } from './views/Settings.tsx';

/** Lo que la app le da a cada vista. */
export type Shell = {
  status: AppStatus;
  /** El perfil activo: el elegido en la cabecera, para todo lo que no indique otro. */
  profile: string;
  items: ItemView[];
  /** Las conversaciones del perfil activo, sin la de Principal. */
  threads: ConversationSummary[];
  place: Place;
  /** Va a otro lugar y lo deja en la URL. Lo que no se indica (perfil, hilo) queda sin elegir. */
  go: (place: Place) => void;
  /** Cambia el día, el modo o el filtro de la vista abierta. */
  adjust: (change: Partial<Place>) => void;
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
  icon: string;
  tone: string;
  /** El número junto a la entrada del menú; con 0 no se muestra. */
  badge?: (items: ItemView[]) => number;
  render: (shell: Shell) => ReactNode;
};

/** Un hilo del perfil. En Principal es siempre el mismo: la conversación fija con el coordinador. */
function chat({ profile: active, status, threads, place: { profile = active, thread, message, piece, work }, go, adjust, openItem }: Shell, main: boolean) {
  const here: Place = main ? { view: 'principal', profile, message } : { view: 'chat', profile, thread, message };
  // Desde el Calendario se llega a un mensaje: la flecha devuelve allí.
  const fromCalendar = window.history.state?.from === 'calendario' && (!main || message !== undefined);
  const beside = () => window.history.state?.beside;
  return (
    <Chat
      key={`${profile}/${main ? 'principal' : (thread ?? '')}`}
      profile={profile}
      timezone={status.timezone}
      thread={main ? principalOf(profile) : thread}
      main={main}
      threads={threads}
      message={message}
      piece={piece}
      // Abrir el visor suma un paso al historial: el botón de volver del teléfono lo cierra.
      onPiece={(id) => (piece ? adjust({ piece: id }) : go({ ...here, piece: id }))}
      onClosePiece={() => (beside() ? window.history.back() : adjust({ piece: undefined }))}
      work={work}
      onWork={(id) => (work && !piece ? adjust({ work: id }) : go({ ...here, work: id }))}
      onCloseWork={() => (beside() ? window.history.back() : adjust({ work: undefined }))}
      onThread={(id) => go({ view: 'chat', profile, thread: id })}
      onNew={() => go({ view: 'chat', profile })}
      back={fromCalendar ? 'Calendario' : main ? undefined : 'Principal'}
      onBack={() => (fromCalendar ? window.history.go(beside() ? -2 : -1) : go({ view: 'principal', profile }))}
      onOpen={openItem}
    />
  );
}

/** El registro de vistas: agregar una es agregar su id en `place.ts`, su entrada aquí y su sitio en `NAV`. */
export const VIEWS: Record<View, ViewSpec> = {
  principal: {
    label: 'Principal',
    icon: 'home',
    tone: 'indigo',
    render: (shell) => chat(shell, true),
  },
  // Se llega desde la lista de conversaciones: no tiene entrada en el menú.
  chat: {
    label: 'Chat',
    icon: 'home',
    tone: 'indigo',
    render: (shell) => chat(shell, false),
  },
  calendario: {
    label: 'Calendario',
    icon: 'calendar',
    tone: 'red',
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
    icon: 'check',
    tone: 'blue',
    badge: (items) => items.filter((item) => item.status === 'revision').length,
    render: ({ items, status, openItem }) => <Review items={items} timezone={status.timezone} onOpen={openItem} />,
  },
  aprendizajes: {
    label: 'Aprendizajes',
    icon: 'sparkle',
    tone: 'yellow',
    render: ({ profile, openItem }) => <Learnings key={profile} profile={profile} onOpen={openItem} />,
  },
  analitica: { label: 'Analítica', icon: 'chart', tone: 'pink', render: ({ profile }) => <Analytics key={profile} profile={profile} /> },
  perfiles: {
    label: 'Perfiles',
    icon: 'users',
    tone: 'teal',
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
    icon: 'layout',
    tone: 'purple',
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
  cola: {
    label: 'Cola',
    icon: 'activity',
    tone: 'green',
    render: ({ openRun, refresh, showLogs }) => <Queue onOpenRun={openRun} onChanged={refresh} onShowLogs={showLogs} />,
  },
  automatizacion: {
    label: 'Automatización',
    icon: 'bolt',
    tone: 'indigo',
    render: ({ status, boot }) => <Automation status={status} onSaved={boot} />,
  },
  ajustes: { label: 'Ajustes', icon: 'link', tone: 'blue', render: () => <Settings /> },
  servidor: { label: 'Servidor', icon: 'server', tone: 'gray', render: ({ logs }) => <Server logs={logs} /> },
};

/** El menú lateral. */
export const NAV: { group: string; views: View[] }[] = [
  { group: 'Contenido', views: ['principal', 'calendario', 'revision', 'aprendizajes', 'analitica'] },
  { group: 'Biblioteca', views: ['perfiles', 'biblioteca'] },
  { group: 'Sistema', views: ['cola', 'automatizacion', 'ajustes', 'servidor'] },
];
