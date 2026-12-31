import { useCallback, useEffect, useState } from 'react';
import type { SkillContents } from '../../server/domain.ts';
import { api } from '../api.ts';
import { Acordeon } from './Acordeon.tsx';
import { Boton } from './Boton.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { PanelCentral } from './PanelCentral.tsx';
import { Comparacion } from './Versiones.tsx';
import './ContenidoDeSkill.css';

type Props = { profile: string; proposal: string; name: string; onClose: () => void };

type File = SkillContents['files'][number];

/** Qué le pasa a un archivo si se confirma; nada si queda igual o si no hay con qué comparar. */
function fate({ text, before }: File): string | undefined {
  if (text === null) return 'Se quita';
  if (before === null) return 'Nuevo';
  return before === undefined || before === text ? undefined : 'Cambia';
}

/** Lo que trae la skill que propone instalar o cambiar una tarjeta, archivo por archivo, en el centro (ADR-0031). */
export function ContenidoDeSkill({ profile, proposal, name, onClose }: Props) {
  const [skill, setSkill] = useState<SkillContents | null>(null);
  const [failure, setFailure] = useState('');
  const load = useCallback(() => {
    setFailure('');
    api<SkillContents>(`/profiles/${profile}/proposals/${proposal}/skill`).then(setSkill, (error: Error) => setFailure(error.message));
  }, [profile, proposal]);
  useEffect(load, [load]);
  return (
    <PanelCentral title={`Skill «${name}»`} what="el contenido" onClose={onClose} actions={failure && <Boton onClick={load}>Reintentar</Boton>}>
      {skill ? (
        // Es texto ajeno: se muestra tal cual, sin interpretarlo.
        <div>
          {skill.files.map((file) => (
            <Acordeon key={file.path} title={file.path} fact={fate(file)}>
              {fate(file) === 'Cambia' ? (
                <Comparacion before={file.before ?? ''} after={file.text ?? ''} />
              ) : (
                <p className="sq-contenido-texto cuerpo-grande">{file.text ?? file.before}</p>
              )}
            </Acordeon>
          ))}
        </div>
      ) : failure ? (
        <p className="cuerpo sq-contenido-error" role="alert">
          {failure}
        </p>
      ) : (
        <Esqueleto label="Abriendo los archivos de la skill" shape="lista" />
      )}
    </PanelCentral>
  );
}
