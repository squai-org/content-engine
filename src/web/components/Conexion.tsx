import { useEffect, useState } from 'react';
import { api, type Card, NETWORK_LABEL } from '../api.ts';
import { Boton } from './Boton.tsx';
import { NETWORK_ICON } from './Ficha.tsx';
import type { Tono } from './Insignia.tsx';
import { Eleccion, Selector } from './Selector.tsx';
import { Mosaico, Tarjeta } from './Tarjeta.tsx';

type Connection = Extract<Card, { type: 'conexion' }>;

const STATUS: Record<Connection['status'], [string, Tono]> = {
  'sin-conectar': ['Sin conectar', 'neutra'],
  conectada: ['Conectada', 'exito'],
  'por-reconectar': ['Por reconectar', 'advertencia'],
  'por-confirmar': ['Por confirmar', 'advertencia'],
};

const list = (names: string[]) => new Intl.ListFormat('es').format(names);
const day = (time: number) => new Date(time).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
const pieces = (count: number, one: string, many: string) => (count === 1 ? `1 publicación pendiente ${one}` : `${count} publicaciones pendientes ${many}`);

/** Qué clase de cuenta es y qué permite. Sin acceso, qué se va a pedir. */
function permissions({ grants, status, holder }: Connection): string[] {
  const names = (value: boolean | null) => grants.filter(({ granted }) => granted === value).map(({ name }) => name);
  const [allowed, denied, unknown] = [names(true), names(false), names(null)];
  return [
    ...(holder ? [`${holder}.`] : []),
    ...(allowed.length ? [`Permite ${list(allowed)}.`] : []),
    ...(denied.length ? [`Sin permiso para ${list(denied)}.`] : []),
    ...(unknown.length ? [status === 'conectada' || status === 'por-confirmar' ? 'No se conocen los permisos de esta cuenta.' : `Se piden permisos para ${list(unknown)}.`] : []),
  ];
}

function access({ status, account, outgoing, network }: Connection): string[] {
  if (!account) return [`La cuenta se autoriza en ${NETWORK_LABEL[network]} y se confirma aquí.`];
  const { expiresAt } = account;
  if (status === 'conectada') return [expiresAt ? `Vence el ${day(expiresAt)}.` : 'Sin vencimiento.'];
  return [
    expiresAt && expiresAt <= Date.now() ? `El acceso venció el ${day(expiresAt)}.` : 'La cuenta no tiene acceso.',
    ...(outgoing ? [`${pieces(outgoing, 'espera', 'esperan')} la reconexión.`] : []),
  ];
}

/** La conexión del perfil con una red. Se autoriza en la red, que devuelve a este mensaje, y aquí se confirma la cuenta. */
export function Conexion({ card, profile, onDone }: { card: Connection; profile: string; onDone: () => void }) {
  const { id, title, status, account, choices, setup, error, network } = card;
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const path = `/profiles/${profile}/connections/${id}`;
  const option = (value?: string) => choices.find((choice) => choice.id === value);
  // Entre varias, primero la que ya tiene el perfil: reconectar casi siempre la renueva.
  const choice = option(chosen) ?? option(account?.id) ?? choices[0];

  // Con «atrás» desde la red el navegador puede devolver esta página como quedó, con el botón ocupado.
  useEffect(() => {
    const shown = () => setBusy(false);
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  /** `leaving`: la página se va a la red, así que el botón sigue ocupado hasta entonces. */
  async function act(run: () => Promise<unknown>, leaving = false) {
    setBusy(true);
    setFailure('');
    try {
      await run();
      if (leaving) return;
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy(false);
    onDone();
  }
  const leave = async () => window.location.assign((await api<{ url: string }>(`${path}/start`, 'POST')).url);

  /** Qué pasa con la cuenta que ya estaba al usar la que se autorizó. */
  function replacing() {
    if (!choice || !account) return '';
    if (choice.id === account.id) return 'Renueva el acceso de la cuenta actual.';
    return [
      `Reemplaza a ${account.name}, que conserva su historial.`,
      choice.outgoing > 0 && `${pieces(choice.outgoing, 'saldrá', 'saldrán')} en ${choice.name}.`,
      choice.held > 0 && `${pieces(choice.held, 'no saldrá hasta que confirmes su pieza', 'no saldrán hasta que confirmes sus piezas')} otra vez.`,
    ].filter(Boolean).join(' ');
  }
  return (
    <Tarjeta
      title={title}
      badge={STATUS[status]}
      thumb={<Mosaico icon={NETWORK_ICON[network]} />}
      lead={choice ? choices.length === 1 && choice.name : account?.name}
      notes={[choice ? replacing() : access(card).join(' '), permissions(card).join(' '), setup].filter(Boolean)}
      error={failure || error}
      actions={choice ? (
        <>
          <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`${path}/confirm`, 'POST', { account: choice.id, replaces: account?.id ?? null }))}>
            Usar esta cuenta
          </Boton>
          <Boton disabled={busy} onClick={() => act(() => api(`${path}/discard`, 'POST'))}>
            Descartar
          </Boton>
        </>
      ) : (
        <Boton tone={status === 'conectada' ? 'neutro' : 'principal'} disabled={busy || setup !== ''} onClick={() => act(leave, true)}>
          {account ? 'Reconectar' : 'Conectar'} {NETWORK_LABEL[network]}
        </Boton>
      )}
    >
      {choice && choices.length > 1 && (
        <Eleccion label="Cuenta">
          <Selector label="Cuenta" value={choice.id} options={choices.map(({ id: value, name: label }) => ({ value, label }))} disabled={busy} onChange={setChosen} />
        </Eleccion>
      )}
    </Tarjeta>
  );
}
