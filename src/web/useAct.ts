import { useState } from 'react';
import { api } from './api.ts';

/** Lo que se decide desde una tarjeta: mientras se guarda, sus botones esperan; si falla, dice por qué. */
export function useAct(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  async function act(what: string[] | (() => Promise<unknown>), body?: object) {
    setBusy(true);
    setFailure('');
    try {
      if (typeof what === 'function') await what();
      else for (const path of what) await api(path, 'POST', body);
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy(false);
    // También tras un fallo: el servidor pudo cambiar el estado, como en una propuesta que ya no está al día.
    onDone();
  }
  return { act, busy, failure };
}
