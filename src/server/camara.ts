// La cámara del reel grabado (ADR 0004): acercamientos sobre el video, no sobre los gráficos. La skill de cámara dice
// cuándo y cuánto acercar; el plan guarda cada acercamiento y el motor lo aplica con una sola función, `framingAt`,
// en los fotogramas de ubicación (con FFmpeg), en el boceto, la vista previa y el render (en la página, con el mismo
// código). Los gráficos y los subtítulos quedan encima, en su lugar: se ubican sobre el encuadre resultante.

import {
  CAMERA_TRANSITIONS,
  type CameraMove,
  CANVAS,
  type EditPlan,
  type Face,
  type Framing,
  type Point,
  type TimedCameraMove,
  type Transcript,
  type Values,
  type VideoZone,
  wordClock,
} from './domain.ts';

/** Lo que el productor puede pedir: hasta cuánto acercar y cuánto tarda en entrar y salir un acercamiento suave. */
export type CameraRules = { maxScale: number; ramp: number };

/** Lo que se le dice al productor que trae acercamientos en una pieza que no los lleva. */
export const CAMERA_OFF = 'Esta pieza va sin zoom de cámara: devuelve la lista camera vacía.';

/**
 * Los valores de la skill de cámara elegida. Sin ellos, los límites técnicos del adaptador: más de 1,5× el video
 * de 1080×1920 pierde nitidez, y medio segundo es la entrada más corta que se lee como movimiento.
 */
export function cameraRules(values: Values): CameraRules {
  return {
    maxScale: values.has('camara.escala_maxima') ? values.number('camara.escala_maxima') : 1.5,
    ramp: values.has('camara.rampa_segundos') ? values.number('camara.rampa_segundos') : 0.5,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const inCanvas = (point: Point) => point.x >= 0 && point.x <= CANVAS.width && point.y >= 0 && point.y <= CANVAS.height;

/** Por qué no sirve cada acercamiento del plan; vacío si todos sirven. Sin reglas, la pieza no lleva cámara. */
export function cameraViolations(camera: unknown, rules: CameraRules | null, words: number): string[] {
  const moves = Array.isArray(camera) ? camera : [];
  if (!rules) return moves.length ? [CAMERA_OFF] : [];
  const problems: string[] = [];
  const valid: { from: number; to: number; n: number }[] = [];
  moves.forEach((move, index) => {
    const n = index + 1;
    if (!isRecord(move)) return problems.push(`El acercamiento ${n} no es un objeto.`);
    const { from, to, focus, scale, transition } = move;
    const before = problems.length;
    if (!Number.isInteger(from) || !Number.isInteger(to) || (from as number) < 0 || (to as number) >= words || (to as number) < (from as number)) {
      problems.push(`El acercamiento ${n} va de una palabra a otra posterior de la transcripción (0 a ${words - 1}).`);
    }
    if (typeof scale !== 'number' || !(scale > 1 && scale <= rules.maxScale)) {
      problems.push(`El acercamiento ${n} tiene escala mayor que 1 y hasta ${rules.maxScale}.`);
    }
    if (focus !== 'rostro' && !(isRecord(focus) && typeof focus.x === 'number' && typeof focus.y === 'number' && inCanvas(focus as Point))) {
      problems.push(`El foco del acercamiento ${n} es «rostro» o un punto {x, y} del lienzo ${CANVAS.width}×${CANVAS.height}.`);
    }
    if (!(CAMERA_TRANSITIONS as readonly unknown[]).includes(transition)) {
      problems.push(`La transición del acercamiento ${n} es ${CAMERA_TRANSITIONS.join(' o ')}.`);
    }
    if (problems.length === before) valid.push({ from: from as number, to: to as number, n });
  });
  valid.sort((a, b) => a.from - b.from).forEach((move, index, sorted) => {
    const previous = sorted[index - 1];
    if (previous && move.from <= previous.to) problems.push(`Los acercamientos ${previous.n} y ${move.n} se superponen: uno termina antes de que empiece el otro.`);
  });
  return problems;
}

/** Los acercamientos del plan como los escribió el productor; `cameraViolations` dice lo que no sirve. */
export const planCamera = (input: unknown): CameraMove[] => (Array.isArray(input) ? input.filter(isRecord) as CameraMove[] : []);

/**
 * Los acercamientos con foco en segundos del video editado: desde que empieza su primera palabra hasta que termina
 * la última. Lo que queda fuera del corte no se aplica; un foco `rostro` sin resolver tampoco.
 */
export function timedCamera(transcript: Transcript, plan: EditPlan, rules: CameraRules): TimedCameraMove[] {
  const clock = wordClock(transcript, plan);
  const duration = plan.trim.end - plan.trim.start;
  return (plan.camera ?? []).flatMap((move) => {
    if (move.focus === 'rostro') return [];
    const from = Math.max(0, clock(move.from));
    const to = Math.min(duration, clock(move.to, 'end'));
    return to > from ? [{ from, to, focus: { x: move.focus.x, y: move.focus.y }, scale: move.scale, transition: move.transition, ramp: rules.ramp }] : [];
  });
}

/**
 * El encuadre en el segundo `t` del video editado. Un acercamiento suave entra y sale en `ramp` segundos (o en la
 * mitad del suyo si es más corto) con una curva sin saltos; uno puntual salta. La página del render recibe esta misma
 * función como texto: no usa nada de fuera de su cuerpo.
 */
export function framingAt(moves: readonly TimedCameraMove[], t: number): Framing {
  for (const move of moves) {
    if (t < move.from || t >= move.to) continue;
    const ramp = move.transition === 'suave' ? Math.min(move.ramp, (move.to - move.from) / 2) : 0;
    const edge = Math.min(t - move.from, move.to - t);
    const k = ramp > 0 && edge < ramp ? edge / ramp : 1;
    return { scale: 1 + (move.scale - 1) * k * k * (3 - 2 * k), x: move.focus.x, y: move.focus.y };
  }
  // El original: sin escala, el punto fijo no cambia nada.
  return { scale: 1, x: 540, y: 960 };
}

/** Dónde queda un punto del video original en el encuadre. */
export const framedPoint = ({ x, y }: Point, { scale, x: fx, y: fy }: Framing): Point => ({ x: fx + scale * (x - fx), y: fy + scale * (y - fy) });

/** El filtro de FFmpeg que deja un fotograma de 1080×1920 como lo muestra la página con ese encuadre. */
export function framingFilter({ scale, x, y }: Framing): string {
  const w = CANVAS.width / scale;
  const h = CANVAS.height / scale;
  return `crop=${w.toFixed(3)}:${h.toFixed(3)}:${(x - x / scale).toFixed(3)}:${(y - y / scale).toFixed(3)},scale=${CANVAS.width}:${CANVAS.height}`;
}

/** Los segundos del video editado en que un acercamiento llega a su escala y en que empieza a soltarla. */
export function peakInstants(move: TimedCameraMove): number[] {
  const ramp = move.transition === 'suave' ? Math.min(move.ramp, (move.to - move.from) / 2) : 0;
  const end = Math.max(move.from + ramp, move.to - Math.max(ramp, 0.05));
  return [...new Set([move.from + ramp, end].map((at) => Math.round(at * 100) / 100))];
}

/** Los puntos de la cara que ningún encuadre puede sacar de la pantalla útil: ojos, nariz y boca. */
const GUARDED = [0, 1, 2, 3];

/**
 * Lo que el encuadre le hace a las caras del fotograma original: ojos, nariz o boca que estaban en la zona segura y
 * quedan fuera, bajo la columna de botones o en la franja de subtítulos. Lo que ya estaba fuera no cuenta.
 */
export function faceProblems(faces: Face[], framing: Framing, { safe, buttons, captions }: VideoZone): string[] {
  const visible = ({ x, y }: Point) =>
    x >= safe.left && x <= safe.right && y >= safe.top && y <= safe.bottom && !(x >= buttons.left && y >= buttons.top)
    && !(captions && y >= captions.top && y <= captions.bottom);
  const lost = faces.filter((face) => GUARDED.some((index) => {
    const point = face.points[index];
    return point && visible(point) && !visible(framedPoint(point, framing));
  }));
  return lost.length ? [`el acercamiento saca ${lost.length > 1 ? `${lost.length} caras` : 'la cara'} de la zona segura, los botones o los subtítulos`] : [];
}

/** El centro de la cara más grande del fotograma: el foco de un acercamiento al `rostro`; null si no hay cara. */
export function faceFocus(faces: Face[]): Point | null {
  const [face] = [...faces].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  return face ? { x: Math.round(face.box.x + face.box.w / 2), y: Math.round(face.box.y + face.box.h / 2) } : null;
}

/**
 * El script que aplica los acercamientos en la página de la plantilla: escala el video (`#footage`, también cuando el
 * boceto lo cambia por la imagen del fotograma) alrededor de su foco en cada punto del timeline `main`, al reproducir y
 * al buscar un instante. Los gráficos y los subtítulos no se tocan. Sin acercamientos no hay script y el video queda en
 * su encuadre original.
 */
export function cameraScript(moves: readonly TimedCameraMove[]): string {
  if (!moves.length) return '';
  return `(() => {
  const framingAt = ${framingAt.toString()};
  const moves = ${JSON.stringify(moves)};
  const main = (window.__timelines || {}).main;
  const frame = (t) => {
    const footage = document.getElementById("footage");
    if (!footage) return;
    const { scale, x, y } = framingAt(moves, t);
    footage.style.transformOrigin = x + "px " + y + "px";
    footage.style.transform = scale === 1 ? "none" : "scale(" + scale + ")";
  };
  // Un reloj que GSAP escribe al renderizar el timeline, también al buscar un instante, donde no corren los callbacks.
  let now = 0;
  const clock = { t: (value) => (value === undefined ? now : (frame(now = value), value)) };
  frame(0);
  if (main) main.fromTo(clock, { t: 0 }, { t: main.duration(), duration: main.duration(), ease: "none", immediateRender: false }, 0);
})();`;
}
