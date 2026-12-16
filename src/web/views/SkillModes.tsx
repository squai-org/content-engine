import { useEffect, useState } from 'react';
import {
  api,
  type ProfileSkillPreferences,
  type SkillCatalogView,
  type SkillCategory,
  type SkillChoice,
  type SkillFormat,
  type SkillMode,
  type SkillPreferences,
} from '../api.ts';
import { Segmented } from '../ui.tsx';

const FORMAT_LABEL: Record<SkillFormat, string> = { reel: 'Reel', motion: 'Motion', story: 'Story de video' };
const SOURCE_LABEL: Record<SkillChoice['source'], string> = { pieza: 'Pieza', red: 'Red', perfil: 'Perfil', productor: 'Claude' };

/**
 * Las funciones de video de un formato con su modo: heredar, automático (Claude elige entre las que el motor
 * ejecuta), desactivado o una opción fija del catálogo. Con `choices`, cada función muestra además lo que queda en la
 * pieza, quién lo decidió, el motivo y por qué no se puede aprobar.
 */
export function SkillModes({ format, values, inherit, choices, customAnimation, disabled, onChange }: {
  format: SkillFormat;
  values: SkillPreferences;
  inherit: string;
  choices?: SkillChoice[] | null;
  customAnimation?: boolean;
  disabled?: boolean;
  onChange: (category: SkillCategory, mode: SkillMode | null) => void;
}) {
  const [catalog, setCatalog] = useState<SkillCatalogView | null>(null);
  useEffect(() => {
    api<SkillCatalogView>('/catalogo').then(setCatalog).catch(() => {});
  }, []);
  if (!catalog) return null;
  return (
    <div className="skill-modes">
      {catalog.categories.map(({ id, label }) => {
        const category = id as SkillCategory;
        const choice = choices?.find((candidate) => candidate.category === category);
        const options = catalog.options.filter((option) => option.category === category);
        return (
          <div className="skill-mode" key={category}>
            <label className="field">
              <span>{label}</span>
              <select
                aria-label={label}
                value={values[category] ?? ''}
                disabled={disabled}
                onChange={(event) => onChange(category, (event.target.value || null) as SkillMode | null)}
              >
                <option value="">{inherit}</option>
                <option value="automatico">Automático (Claude elige)</option>
                <option value="desactivado">Desactivado</option>
                {options.map((option) => (
                  <option key={option.id} value={`fijo:${option.id}`}>
                    {option.id}{option.executable.includes(format) ? '' : ` (no se ejecuta en ${format})`}
                  </option>
                ))}
              </select>
            </label>
            {customAnimation && (category === 'animaciones' || category === 'composicion') &&
              choice?.mode === 'automatico' && !choice.option && !choice.problem ? (
              <p className="muted">
                <strong>Sin opción del catálogo</strong> · {category === 'composicion'
                  ? 'GSAP está disponible para la animación personalizada.'
                  : 'La animación personalizada se decide por separado.'}
              </p>
            ) : choice && (
              <p className={choice.problem ? 'error-text' : 'muted'}>
                <strong>{choice.option ?? 'Sin esta función'}</strong> · {SOURCE_LABEL[choice.source]} · {choice.problem ?? choice.reason}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

type Scope = 'perfil' | 'instagram' | 'linkedin';

/** Las preferencias de skills de video del perfil: por formato y, si se elige una red, para ese formato en esa red. */
export function ProfileSkills({ profile }: { profile: string }) {
  const [preferences, setPreferences] = useState<ProfileSkillPreferences | null>(null);
  const [format, setFormat] = useState<SkillFormat>('reel');
  const [scope, setScope] = useState<Scope>('perfil');
  const [error, setError] = useState('');

  useEffect(() => {
    api<ProfileSkillPreferences>(`/profiles/${profile}/skills`).then(setPreferences).catch((failure) => setError((failure as Error).message));
  }, [profile]);

  if (!preferences) return error ? <p className="error-text">{error}</p> : null;
  const values = (scope === 'perfil' ? preferences.formats[format] : preferences.networks[scope]?.[format]) ?? {};

  async function change(category: SkillCategory, mode: SkillMode | null) {
    if (!preferences) return;
    const { [category]: _previous, ...rest } = values;
    const next = mode ? { ...rest, [category]: mode } : rest;
    const body: ProfileSkillPreferences = scope === 'perfil'
      ? { ...preferences, formats: { ...preferences.formats, [format]: next } }
      : { ...preferences, networks: { ...preferences.networks, [scope]: { ...preferences.networks[scope], [format]: next } } };
    setError('');
    try {
      setPreferences(await api<ProfileSkillPreferences>(`/profiles/${profile}/skills`, 'PUT', body));
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return (
    <div className="scroll">
      <section className="glass skill-preferences" aria-label="Skills de video del perfil">
        <p className="muted">
          Cómo se decide cada función en las piezas futuras. Manda la excepción de la pieza, después la red y el formato, después el perfil; si nadie decide, Claude elige según la idea.
        </p>
        <div className="toolbar">
          <Segmented value={format} options={(Object.keys(FORMAT_LABEL) as SkillFormat[]).map((value) => ({ value, label: FORMAT_LABEL[value] }))} onChange={setFormat} />
          <Segmented
            value={scope}
            options={[{ value: 'perfil', label: 'Todo el perfil' }, { value: 'instagram', label: 'Instagram' }, { value: 'linkedin', label: 'LinkedIn' }]}
            onChange={setScope}
          />
        </div>
        {error && <p className="error-text">{error}</p>}
        <SkillModes
          key={`${format}-${scope}`}
          format={format}
          values={values}
          inherit={scope === 'perfil' ? 'Automático (sin preferencia)' : 'Hereda del perfil'}
          onChange={change}
        />
      </section>
    </div>
  );
}
