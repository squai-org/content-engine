import type { RefObject } from 'react';
import { type Annotation, type AnnotationTarget, instant } from '../api.ts';
import { Icon } from '../ui.tsx';

/**
 * El texto de cada anotación por destino: 'general', 'copy', 'guion', `perfil/red`, el número de lámina (o de beat,
 * en un reel animado) o `@segundos` para un instante del video.
 */
export type Notes = Record<string, string>;

const AT = /^@(\d+(?:\.\d+)?)$/;

export function notesOf(annotations: Annotation[]): Notes {
  const notes: Notes = {};
  for (const { target, text, at } of annotations) {
    const key = at === undefined ? String(target) : `@${at}`;
    notes[key] = notes[key] ? `${notes[key]}
${text}` : text;
  }
  return notes;
}

/** `saved`: las que ya tenía la pieza, que conservan la versión del video en que se vieron. Las nuevas son de `version`. */
export function annotationsOf(notes: Notes, saved: Annotation[] = [], version = 0): Annotation[] {
  return Object.entries(notes)
    .filter(([, text]) => text.trim())
    .map(([key, text]): Annotation => {
      const at = AT.exec(key);
      if (at) {
        const seconds = Number(at[1]);
        const seen = saved.find((each) => each.at === seconds && each.text === text)?.version ?? version;
        return { target: 'general', at: seconds, text, ...(seen && { version: seen }) };
      }
      return { target: /^\d+$/.test(key) ? Number(key) : (key as AnnotationTarget), text };
    });
}

type Props = {
  notes: Notes;
  /** Lo que se puede anotar: el destino, su nombre y qué escribir ahí. */
  targets: [AnnotationTarget, string, string][];
  onChange: (notes: Notes) => void;
  /** El reproductor, si la pieza tiene video: permite anotar el instante en que está. */
  video?: RefObject<HTMLVideoElement | null>;
  /** Escribe de nuevo solo esa parte. */
  onRegenerate?: (target: AnnotationTarget) => void;
};

/** Qué cambiar en cada parte de una pieza, y en cada instante de su video. */
export function Anotaciones({ notes, targets, onChange, video, onRegenerate }: Props) {
  const moments = Object.keys(notes).filter((key) => AT.test(key)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  return (
    <div className="group annotations">
      {video && (
        <button
          type="button"
          title="Anotar el instante en que está detenido el video"
          onClick={() => {
            const at = Math.round((video.current?.currentTime ?? 0) * 10) / 10;
            if (!(`@${at}` in notes)) onChange({ ...notes, [`@${at}`]: '' });
          }}
        >
          Anotar este instante del video
        </button>
      )}
      {moments.map((key) => (
        <label key={key} className="row">
          <span>En {instant(Number(key.slice(1)))}</span>
          <textarea
            rows={1}
            placeholder="Qué cambiar en este momento del video"
            value={notes[key]}
            onChange={(event) => onChange({ ...notes, [key]: event.target.value })}
          />
        </label>
      ))}
      {targets.map(([target, label, placeholder]) => (
        <label key={target} className="row">
          <span>{label}</span>
          <textarea
            rows={target === 'general' ? 2 : 1}
            placeholder={placeholder}
            value={notes[String(target)] ?? ''}
            onChange={(event) => onChange({ ...notes, [String(target)]: event.target.value })}
          />
          {onRegenerate && (target === 'copy' || typeof target === 'number') && (
            <button
              type="button"
              title={`Regenerar solo ${typeof target === 'number' ? `la lámina ${target}` : 'el copy'}`}
              onClick={() => onRegenerate(target)}
            >
              <Icon name="refresh" size={12} />
              Regenerar
            </button>
          )}
        </label>
      ))}
    </div>
  );
}
