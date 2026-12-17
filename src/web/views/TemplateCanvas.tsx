import type Moveable from 'moveable';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Box, childrenOf, findLayer, type Geometry, type Layer, type Operation, type Page, type TemplateDocument } from '../api.ts';

/**
 * El lienzo de una plantilla visual: el adaptador entre los gestos y el puerto de edición (ADR 0003).
 *
 * Muestra la página que compila el documento (la misma que la producción) en un iframe sin scripts y, encima,
 * una caja transparente por capa en coordenadas del diseño. Moveable (MIT) arrastra, redimensiona, gira y
 * alinea con guías esas cajas; mientras dura el gesto solo cambian sus estilos y los del elemento de la
 * página, sin compilar ni pedir nada. Al soltar, el gesto sale como operaciones por `onGesture`, una vez.
 * Ningún objeto de Moveable sale de este archivo ni se guarda.
 */

type Props = {
  document: TemplateDocument;
  /** La lámina o el maestro que se edita: su tamaño y sus capas. */
  sheet: Page;
  /** El HTML de la página ya resuelto (tokens y contenido de muestra); null mientras llega. */
  page: string | null;
  /** Escala de la vista: no cambia las coordenadas del diseño. */
  zoom: number;
  selection: string[];
  /** La zona segura de cada destino de la plantilla, en coordenadas del diseño: guías que no se eligen ni se mueven. */
  guides?: { label: string; area: Box }[];
  onSelect: (selection: string[]) => void;
  onGesture: (operations: Operation[]) => void;
};

/** Lo que va cambiando una capa durante un gesto, sobre su geometría guardada. */
type Frame = { id: string; geometry: Geometry; translate: number[]; width: number; height: number; rotation: number };

/** Las cajas de las capas visibles, anidadas como en la página compilada. */
function Boxes({ layers }: { layers: Layer[] }) {
  return layers
    .filter((layer) => !layer.hidden)
    .map((layer) => (
      <div
        key={layer.id}
        data-proxy={layer.id}
        data-kind={layer.type}
        className={['proxy', layer.locked && 'locked', layer.type === 'image' && !layer.resource && !layer.field && 'placeholder'].filter(Boolean).join(' ')}
        title={layer.name}
      >
        <Boxes layers={childrenOf(layer)} />
      </div>
    ));
}

const rounded = (value: number) => Math.round(value * 100) / 100;
const angle = (degrees: number) => rounded(degrees - 360 * Math.ceil((degrees - 180) / 360));

function styleBox(element: HTMLElement | null | undefined, geometry: Geometry, translate = [0, 0]) {
  if (!element) return;
  element.style.left = `${geometry.x}px`;
  element.style.top = `${geometry.y}px`;
  element.style.width = `${geometry.width}px`;
  element.style.height = `${geometry.height}px`;
  element.style.transform = `translate(${translate[0]}px, ${translate[1]}px) rotate(${geometry.rotation}deg)`;
}

export function TemplateCanvas({ document, sheet, page, zoom, selection, guides = [], onSelect, onGesture }: Props) {
  const { width, height } = sheet;
  const overlay = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const moveable = useRef<Moveable | null>(null);
  const [ready, setReady] = useState(false);
  /** Lo último que se le pasó a Moveable: las cajas que mueve, un separador y las guías. */
  const aimed = useRef<(HTMLElement | null)[]>([]);
  /** Si el botón del ratón sigue apretado desde que se eligió una capa en el lienzo. */
  const held = useRef(false);
  const latest = useRef({ document, sheet, onGesture, onSelect, selection });
  latest.current = { document, sheet, onGesture, onSelect, selection };

  const proxy = (id: string) => overlay.current?.querySelector<HTMLElement>(`[data-proxy="${id}"]`) ?? null;
  const element = (id: string) => frame.current?.contentDocument?.querySelector<HTMLElement>(`[data-capa="${id}"]`) ?? null;

  /**
   * Deja cada caja, y su elemento en la página, en la geometría del documento: la página nueva tarda en llegar
   * y hasta entonces muestra lo que dejó el gesto.
   */
  const sync = () => {
    const walk = (layers: Layer[]) => {
      for (const layer of layers) {
        styleBox(proxy(layer.id), layer.geometry);
        styleBox(element(layer.id), layer.geometry);
        walk(childrenOf(layer));
      }
    };
    walk(latest.current.sheet.layers);
    moveable.current?.updateRect();
  };

  useLayoutEffect(sync, [document, sheet]);

  // Moveable se carga aparte: solo lo descarga quien abre una plantilla visual.
  useEffect(() => {
    let live = true;
    void import('moveable').then(({ default: Library }) => {
      if (!live || !stage.current) return;
      const instance = new Library(stage.current, {
        draggable: true,
        resizable: true,
        rotatable: true,
        snappable: true,
        snapThreshold: 6,
        snapDirections: { left: true, top: true, right: true, bottom: true, center: true, middle: true },
        elementSnapDirections: { left: true, top: true, right: true, bottom: true, center: true, middle: true },
        origin: false,
        keepRatio: false,
      });
      wire(instance);
      moveable.current = instance;
      setReady(true);
    });
    return () => {
      live = false;
      moveable.current?.destroy();
      moveable.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Traduce los eventos de Moveable a la geometría de las capas, y el final del gesto a operaciones. */
  function wire(instance: Moveable) {
    let frames: Frame[] = [];
    const start = (targets: (HTMLElement | SVGElement)[]) => {
      frames = targets.flatMap((target) => {
        const id = target.getAttribute('data-proxy') ?? '';
        const geometry = findLayer(latest.current.document, id)?.layer.geometry;
        return geometry ? [{ id, geometry, translate: [0, 0], width: geometry.width, height: geometry.height, rotation: geometry.rotation }] : [];
      });
    };
    const show = (current: Frame) => {
      const box = { ...current.geometry, width: current.width, height: current.height, rotation: current.rotation };
      styleBox(proxy(current.id), box, current.translate);
      styleBox(element(current.id), box, current.translate);
    };
    const end = () => {
      const operations: Operation[] = frames.flatMap((current) => {
        const before = current.geometry;
        const after = {
          x: rounded(before.x + current.translate[0]),
          y: rounded(before.y + current.translate[1]),
          width: rounded(current.width),
          height: rounded(current.height),
          rotation: angle(current.rotation),
        };
        const changed = Object.fromEntries(Object.entries(after).filter(([key, value]) => before[key as keyof Geometry] !== value));
        return Object.keys(changed).length ? [{ op: 'update', layer: current.id, changes: { geometry: changed } }] : [];
      });
      frames = [];
      if (operations.length) latest.current.onGesture(operations);
      // Si el gesto no cambió nada o se rechazó, las cajas vuelven a su lugar; si no, el documento nuevo las coloca.
      sync();
    };
    instance.on('dragStart', (event) => {
      start([event.target]);
      event.set([0, 0]);
    });
    instance.on('drag', (event) => {
      if (!frames[0]) return;
      frames[0].translate = event.beforeTranslate;
      show(frames[0]);
    });
    instance.on('dragEnd', end);
    instance.on('resizeStart', (event) => {
      start([event.target]);
      event.setOrigin(['%', '%']);
      if (event.dragStart) event.dragStart.set([0, 0]);
    });
    instance.on('resize', (event) => {
      if (!frames[0]) return;
      Object.assign(frames[0], { translate: event.drag.beforeTranslate, width: event.width, height: event.height });
      show(frames[0]);
    });
    instance.on('resizeEnd', end);
    instance.on('rotateStart', (event) => {
      start([event.target]);
      event.set(frames[0]?.rotation ?? 0);
    });
    instance.on('rotate', (event) => {
      if (!frames[0]) return;
      frames[0].rotation = event.beforeRotate;
      show(frames[0]);
    });
    instance.on('rotateEnd', end);
    instance.on('dragGroupStart', (event) => {
      start(event.targets);
      for (const single of event.events) single.set([0, 0]);
    });
    instance.on('dragGroup', (event) => {
      event.events.forEach((single, index) => {
        if (!frames[index]) return;
        frames[index].translate = single.beforeTranslate;
        show(frames[index]);
      });
    });
    instance.on('dragGroupEnd', end);
  }

  /**
   * Le pasa a Moveable las cajas que mueve y las demás como guías. Si nada cambió no le pasa nada: cambiar el
   * objetivo, aunque sea por las mismas cajas, corta el gesto en curso.
   */
  const aim = (targets: HTMLElement[]) => {
    const instance = moveable.current;
    const root = overlay.current;
    if (!instance || !root) return;
    const others = [...root.querySelectorAll<HTMLElement>('[data-proxy]')].filter(
      (candidate) => !targets.some((target) => target.contains(candidate) || candidate.contains(target)),
    );
    const next = [...targets, null, ...others];
    if (next.length === aimed.current.length && next.every((element, index) => element === aimed.current[index])) return;
    aimed.current = next;
    // Una instancia tiene el tamaño de su maestro: se mueve y gira, pero se redimensiona el maestro.
    const resizable = targets.length === 1 && targets[0].getAttribute('data-kind') !== 'instance';
    instance.setState({ target: targets, resizable, rotatable: targets.length === 1, elementGuidelines: [root, ...others] });
  };

  // La selección, el zoom y las guías: a qué cajas se ajusta lo que se mueve.
  useEffect(() => {
    const instance = moveable.current;
    if (!instance) return;
    aim(selection.map(proxy).filter((target): target is HTMLElement => !!target && !target.closest('.locked')));
    if (!held.current && !instance.isDragging()) instance.updateRect();
  }, [ready, selection, zoom, document, sheet]);

  /** Qué capa elige un clic: la de más afuera que no sea un grupo abierto (uno que contiene a la selección). */
  const choose = (target: EventTarget | null, deeper: boolean): string | null => {
    const hit = (target as HTMLElement | null)?.closest<HTMLElement>('[data-proxy]');
    const id = hit?.getAttribute('data-proxy');
    const place = id ? findLayer(latest.current.document, id) : null;
    if (!place) return null;
    const chain = [...place.ancestors, place.layer];
    const selected = latest.current.selection.map((each) => findLayer(latest.current.document, each)).filter((each) => !!each);
    const open = (layer: Layer) => selected.some((each) => each.ancestors.includes(layer as never));
    let index = chain.findIndex((layer, at) => layer.type === 'group' && at < chain.length - 1 && !open(layer));
    if (index === -1) index = chain.length - 1;
    // Doble clic: un nivel más adentro del grupo seleccionado.
    if (deeper && latest.current.selection.includes(chain[index].id) && index < chain.length - 1) index += 1;
    return chain[index].id;
  };

  const press = (event: React.MouseEvent) => {
    if (event.button !== 0) return;
    const id = choose(event.target, false);
    const { selection: current, onSelect: select } = latest.current;
    if (!id) {
      select([]);
      return;
    }
    if (event.shiftKey) {
      const siblings = findLayer(latest.current.document, id)?.siblings;
      const same = current.every((each) => siblings?.some((layer) => layer.id === each));
      select(current.includes(id) ? current.filter((each) => each !== id) : same ? [...current, id] : [id]);
      return;
    }
    if (current.includes(id)) return;
    select([id]);
    // Apretar y arrastrar una capa que no estaba seleccionada la mueve en el mismo gesto.
    const target = proxy(id);
    const instance = moveable.current;
    if (instance && target && !target.closest('.locked')) {
      const input = event.nativeEvent;
      held.current = true;
      window.addEventListener('mouseup', () => (held.current = false), { once: true });
      // Moveable toma la caja nueva un momento después; si el botón ya se soltó fue un clic, no un arrastre.
      void instance.waitToChangeTarget().then(() => held.current && instance.dragStart(input, target));
      aim([target]);
    }
  };

  return (
    <div className="canvas-stage" ref={stage} style={{ width: width * zoom, height: height * zoom }}>
      <div className="canvas-scale" style={{ width, height, transform: `scale(${zoom})` }}>
        <iframe ref={frame} className="canvas-page" title="Lienzo" sandbox="allow-same-origin" srcDoc={page ?? ''} width={width} height={height} />
        <div
          ref={overlay}
          className="canvas-overlay"
          data-testid="lienzo"
          style={{ width, height }}
          onMouseDown={press}
          onDoubleClick={(event) => {
            const id = choose(event.target, true);
            if (id) latest.current.onSelect([id]);
          }}
        >
          <Boxes layers={sheet.layers} />
        </div>
        {guides.map(({ label, area }, index) => (
          <div
            key={label}
            className={`canvas-guide guide-${index}`}
            aria-label={`Zona segura de ${label}`}
            style={{ left: area.x, top: area.y, width: area.w, height: area.h }}
          >
            <span>{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
