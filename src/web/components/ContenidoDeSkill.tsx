import { useCallback, useEffect, useState } from 'react';
import type { SkillPackage } from '../../server/domain.ts';
import { api } from '../api.ts';
import { Acordeon } from './Acordeon.tsx';
import { Boton } from './Boton.tsx';
import { PanelCentral } from './PanelCentral.tsx';
import './ContenidoDeSkill.css';

type Props = { profile: string; proposal: string; name: string; onClose: () => void };

/** Lo que trae la skill que propone instalar una tarjeta, archivo por archivo, en el centro (ADR-0031). */
export function ContenidoDeSkill({ profile, proposal, name, onClose }: Props) {
  const [skill, setSkill] = useState<SkillPackage | null>(null);
  const [failure, setFailure] = useState('');
  const load = useCallback(() => {
    setFailure('');
    api<SkillPackage>(`/profiles/${profile}/proposals/${proposal}/skill`).then(setSkill, (error: Error) => setFailure(error.message));
  }, [profile, proposal]);
  useEffect(load, [load]);
  return (
    <PanelCentral title={`Skill «${name}»`} what="el contenido" onClose={onClose} actions={failure && <Boton onClick={load}>Reintentar</Boton>}>
      {skill ? (
        // Es texto ajeno: se muestra tal cual, sin interpretarlo.
        <div>
          {skill.files.map(({ path, text }) => (
            <Acordeon key={path} title={path}>
              <p className="sq-contenido-texto cuerpo-grande">{text}</p>
            </Acordeon>
          ))}
        </div>
      ) : (
        <p className={`cuerpo ${failure ? 'sq-contenido-error' : 'sq-contenido-espera'}`} role={failure ? 'alert' : 'status'}>
          {failure || 'Abriendo los archivos de la skill…'}
        </p>
      )}
    </PanelCentral>
  );
}
