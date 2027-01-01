import { type ReactNode, useState } from 'react';
import { Markdown } from '../ui.tsx';
import { glance, paragraphs, plain } from '../writing.ts';
import { Boton } from './Boton.tsx';
import { Dialogo } from './Dialogo.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import './Tarjeta.css';
import { VerMas } from './VerMas.tsx';

/** Lo que se abre aparte, después del texto entero. */
type Aparte = { /** Qué dice el enlace. */ label?: string; content: ReactNode | ((close: () => void) => ReactNode) };

type Lectura = {
  /** En una frase, en qué quedó o qué es. */
  lead?: ReactNode;
  /** De cualquier largo: se ve lo que cabe de un vistazo y lo demás se abre aparte. */
  text?: string | null;
  /** El texto completo, si `text` ya es su resumen. */
  full?: string;
  more?: Aparte | null;
};

type Renglon = Lectura & {
  title: string;
  thumb?: ReactNode;
  children?: ReactNode;
};

type Props = Lectura & {
  title: string;
  badge?: [string, Tono];
  /** La imagen de lo que trata o su icono. */
  thumb?: ReactNode;
  /** Lo que no se puede perder de vista: se lee siempre entero. */
  notes?: string[];
  /** Cuando trata de varias cosas, una por renglón. */
  items?: Renglon[];
  error?: string | null;
  /** Lo que hace falta para decidir: un selector, una vista previa, un avance. */
  children?: ReactNode;
  actions?: ReactNode;
  /** Enlaces a algo relacionado, después de las acciones. */
  links?: ReactNode;
  /** Si toda la tarjeta es un botón. No lleva otros adentro. */
  onPress?: () => void;
  /** Con `onPress`: si lo que abre está abierto. */
  open?: boolean;
  /** Con `onPress`: lo que va a la derecha, antes de la flecha. */
  aside?: ReactNode;
};

/** Una miniatura con un icono, para lo que no tiene imagen. */
export const Mosaico = ({ icon }: { icon: IconoName }) => (
  <span className="sq-tarjeta-mosaico" aria-hidden="true">
    <Icono name={icon} size={24} />
  </span>
);

/** Un texto recortado a un vistazo, con el enlace que lo abre entero en un diálogo. */
function useVistazo({ title, item, text, full, seen, more }: Pick<Lectura, 'text' | 'full' | 'more'> & { title: string; /** Si es de un renglón, y no de la tarjeta. */ item?: boolean; /** Lo que de `full` ya se lee al lado. */ seen?: string[] }) {
  const [open, setOpen] = useState(false);
  const shown = text ? glance(text) : '';
  const whole = full ?? text ?? '';
  const cut = plain(whole) !== plain([shown, ...(full && seen ? seen : [])].join('\n'));
  const word = more?.label ?? 'Ver más';
  const close = () => setOpen(false);
  return {
    shown,
    link: (cut || more) && (
      <VerMas label={item ? `${word}: ${title}` : undefined} onClick={() => setOpen(true)}>
        {word}
      </VerMas>
    ),
    dialog: open && (
      <Dialogo title={title} wide onClose={close}>
        <div className="sq-tarjeta-aparte cuerpo">
          {cut && <Markdown source={paragraphs(whole)} />}
          {typeof more?.content === 'function' ? more.content(close) : more?.content}
        </div>
        <div className="sq-dialogo-acciones">
          <Boton onClick={close}>Cerrar</Boton>
        </div>
      </Dialogo>
    ),
  };
}

/** Lo que se lee de un vistazo y, si cabe a su lado, cómo ver lo demás. */
const Linea = ({ shown, link }: { shown: string; link: ReactNode }) =>
  shown || link ? (
    <p className="cuerpo">
      {shown && <span>{shown}</span>}
      {shown && link && ' '}
      {link}
    </p>
  ) : null;

/** Una de las cosas de las que trata una tarjeta. */
function UnRenglon({ title, thumb, lead, text, full, more, children }: Renglon) {
  const { dialog, ...line } = useVistazo({ title, item: true, text, full, more });
  return (
    <li>
      {thumb && <span className="sq-tarjeta-miniatura">{thumb}</span>}
      <div className="sq-tarjeta-lectura">
        <h4 className="etiqueta">{title}</h4>
        {lead && <p className="cuerpo">{lead}</p>}
        <Linea {...line} />
        {children}
      </div>
      {dialog}
    </li>
  );
}

/**
 * La tarjeta del chat. Recibe qué mostrar y no sabe quién la llama ni de qué trata: una miniatura, el título, en qué va, una
 * frase y lo que se puede hacer. Ningún texto la alarga, porque lo que no cabe de un vistazo se abre aparte.
 * La caja, que no cambia mientras cambia lo de adentro, es `Marco`.
 */
export function Tarjeta({ title, badge, thumb, lead, text, full, more, notes = [], items = [], error, children, actions, links, onPress, open, aside }: Props) {
  const { shown, link, dialog } = useVistazo({ title, text, full, seen: notes, more });
  const mark = badge && <Insignia tone={badge[1]}>{badge[0]}</Insignia>;
  if (onPress) {
    // Dentro de un botón no hay bloques ni otro botón: lo que se recorta se lee al abrirla.
    return (
      <button type="button" className={`sq-tarjeta-boton${open ? ' sq-tarjeta-abierta' : ''}`} aria-expanded={open} onClick={onPress}>
        <span className="sq-tarjeta-titulo">
          <span className="titulo-3">{title}</span>
          {mark}
        </span>
        <span className="sq-tarjeta-vista">
          {thumb && <span className="sq-tarjeta-miniatura">{thumb}</span>}
          <span className="sq-tarjeta-lectura">
            {lead && <span className="sq-tarjeta-frase etiqueta">{lead}</span>}
            {[shown, ...notes].filter(Boolean).map((line) => (
              <span key={line} className="cuerpo">{line}</span>
            ))}
          </span>
          {aside}
          <Icono name="derecha" />
        </span>
      </button>
    );
  }
  return (
    <div className="sq-tarjeta-interior">
      <div className="sq-tarjeta-titulo">
        <h3 className="titulo-3">{title}</h3>
        {mark}
      </div>
      {/* Una miniatura sin nada que leer al lado solo ocuparía espacio. */}
      {(lead || shown || notes.length > 0) && (
        <div className="sq-tarjeta-vista">
          {thumb && <span className="sq-tarjeta-miniatura">{thumb}</span>}
          <div className="sq-tarjeta-lectura">
            {lead && <p className="sq-tarjeta-frase etiqueta">{lead}</p>}
            {/* Con botones, el enlace va en su fila. */}
            <Linea shown={shown} link={!actions && shown && link} />
            {notes.map((note) => (
              <p key={note} className="cuerpo">{note}</p>
            ))}
          </div>
        </div>
      )}
      {items.length > 0 && (
        <ul className="sq-tarjeta-renglones">
          {items.map((item) => <UnRenglon key={item.title} {...item} />)}
        </ul>
      )}
      {children}
      {error && (
        <p className="sq-tarjeta-error cuerpo" role="alert">
          {error}
        </p>
      )}
      {(actions || links || (!shown && link)) && (
        <div className="sq-tarjeta-acciones">
          {actions}
          {links}
          {(actions || !shown) && link}
        </div>
      )}
      {dialog}
    </div>
  );
}
