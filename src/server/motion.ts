import { boxViolations, CANVAS, graphicElement, type Graphic, type Item, type Values, type VideoZone } from './domain.ts';
import { ctaViolations, GRAPHICS_OFF, graphicsViolations, withDefaults, type Catalog, type ComponentLibrary, type GraphicsRules } from './graficos.ts';
import type { CompositionData } from './render.ts';

export type MotionStyle = { panels: boolean; wipe: boolean; kinetic: boolean };

/** Las tres capas usan el reloj de la biblioteca. No mueven las cajas ni la pista de subtítulos. */
export function motionScript({ motion, beats, plan }: CompositionData): string {
  if (!motion || !plan || !beats.length || !Object.values(motion).some(Boolean)) return '';
  const chips = plan.elements.filter(el => el.kind === 'chip');
  const titles = plan.elements.length
    ? chips.map(el => [el.from, el.to - el.from])
    : beats.map(beat => [beat.start, beat.seconds]);
  const cuts = beats.slice(1).map(({ start, seconds }, i) => [start, Math.min(0.32, seconds / 2, beats[i].seconds / 2)]);
  return `(() => {
  const main = window.__timelines.main;
  const graphics = document.getElementById("graphics");
  if (${motion.panels}) {
    document.getElementById("root").style.background =
      "linear-gradient(var(--paper) 49.8%, var(--principal) 49.8% 50.2%, color-mix(in srgb, var(--principal) 20%, var(--paper)) 50.2%)";
  }
  if (${motion.kinetic}) {
    const timing = ${JSON.stringify(titles)};
    graphics.querySelectorAll("${plan.elements.length ? '.chip' : ':scope > div'}").forEach((title, i) => {
      const [start, span] = timing[i];
      const line = document.createElement("span");
      const words = title.textContent.trim().split(/\\s+/).map(text => {
        const word = document.createElement("span");
        word.style.display = "inline-block";
        word.textContent = text;
        line.append(word, " ");
        return word;
      });
      title.replaceChildren(line);
      const duration = Math.min(0.4, span / 3);
      main.fromTo(words, { opacity: 0, yPercent: 35 }, {
        opacity: 1, yPercent: 0, ease: "power4.out", duration, stagger: Math.min(0.1, duration / words.length)
      }, start);
    });
  }
  if (${motion.wipe}) {
    for (const [cut, half] of ${JSON.stringify(cuts)}) {
      for (const [color, delay] of [["principal", 0], ["secundario", half * 0.2]]) {
        const band = document.createElement("div");
        band.style.cssText = "position:absolute;inset:0;background:var(--" + color + ")";
        graphics.after(band);
        const step = { duration: half * 0.8, ease: "power3.inOut" };
        main.fromTo(band, { xPercent: -100 }, { ...step, xPercent: 0 }, cut - half + delay);
        main.to(band, { ...step, xPercent: 100 }, cut + delay);
      }
    }
  }
})();`;
}

/**
 * Los personajes de los videos del perfil (reel grabado, story de video y motion): el alto mínimo y los
 * protagonistas de sus últimas piezas, que no se repiten. Salen de `motion.altura_personaje` y
 * `motion.piezas_sin_repetir` de la skill de gráficos elegida; si no los fija, no se exigen.
 */
export type CharacterRules = { height: number | null; recent: string[]; window: number };

/**
 * Con qué se valida la composición de un motion. Sin `rules` la pieza va sin gráficos; `sound` dice si lleva
 * efectos sonoros y `effects`, los de la biblioteca que puede usar.
 */
export type MotionPlanning = { library: ComponentLibrary; rules: GraphicsRules | null; zone: VideoZone; catalog: Catalog; effects: string[]; sound: boolean; characters: CharacterRules };

function protagonist(graphics: Graphic[]) {
  return graphics.filter(g => g?.kind === 'peep').sort((a, b) => a.from - b.from)[0]?.src;
}

/** Una sola versión por pieza. Las composiciones anteriores a la biblioteca conservan sus beats. */
export function rotation(item: Item, items: Item[], values: Values): CharacterRules {
  if (values.has('graficos.personajes.restringir') && !values.flag('graficos.personajes.restringir')) return { height: null, recent: [], window: 0 };
  const window = values.has('motion.piezas_sin_repetir') ? values.number('motion.piezas_sin_repetir') : 0;
  const recent = items.filter(other => other.profile_id === item.profile_id && other.id !== item.id &&
    (other.spec?.composition || other.spec?.edit?.graphics))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, window).flatMap(({ spec }) => {
      if (!spec) return [];
      const graphics = spec.composition?.trim().startsWith('[') ? JSON.parse(spec.composition) : spec.edit?.graphics;
      const name = Array.isArray(graphics) ? protagonist(graphics) : spec.guion?.beats.flatMap(beat => beat.characters)[0]?.split(':')[0];
      return typeof name === 'string' ? [name] : [];
    });
  return { height: values.has('motion.altura_personaje') ? values.number('motion.altura_personaje') : null, recent, window };
}

/** Lo que incumplen los personajes de los gráficos, ya con los campos por defecto: su alto y el protagonista. */
export function characterViolations(graphics: Graphic[], { height, recent, window }: CharacterRules): string[] {
  const problems = height === null ? [] : graphics
    .filter(g => g?.kind === 'peep' && Number(g.h ?? height) < height)
    .map(() => 'El personaje debe medir al menos ' + height + ' px.');
  const hero = protagonist(graphics);
  if (typeof hero === 'string' && recent.includes(hero)) problems.push('El protagonista ' + hero + ' se repite en las últimas ' + window + ' piezas.');
  return problems;
}

/** Los personajes como se le piden al agente que escribe el plan: lo que la skill de gráficos fija, nada más. */
export const charactersBrief = ({ height, recent, window }: CharacterRules): string =>
  [
    height !== null ? 'Personajes de al menos ' + height + ' px.' : '',
    window ? 'El primero en pantalla es protagonista. Evita los de las últimas ' + window + ' piezas: ' + (recent.join(', ') || 'ninguno') + '.' : '',
  ].filter(Boolean).join(' ');

/** El mismo vocabulario del reel grabado, con el reloj del guion en lugar de índices de transcripción. */
export function motionPlan(composition: string, data: CompositionData, { library, rules, zone, catalog, effects, sound, characters }: MotionPlanning) {
  let raw: unknown;
  try {
    raw = JSON.parse(composition);
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw)) return { problems: ['composition debe ser una lista JSON de gráficos.'], elements: [] };
  if (!rules) return { problems: raw.length ? [GRAPHICS_OFF] : [], elements: [] };
  const problems = graphicsViolations(raw, library, rules, {
    catalog, words: 0, seconds: data.duration, said: data.beats.map(beat => beat.text).join(' '),
  });
  if (problems.length) return { problems, elements: [] };
  const elements: Graphic[] = raw.map((entry: Graphic, index) => {
    const kind = library.kinds[entry.kind];
    const g = withDefaults(entry, kind, library.common);
    const element = graphicElement(index);
    if (g.to <= g.from) problems.push(element + ': to debe ser posterior a from.');
    if (g.sfx && !sound) problems.push(element + ': esta pieza va sin efectos sonoros; quita sfx.');
    else if (g.sfx && !effects.includes(String(g.sfx))) problems.push('Efecto sfx desconocido: ' + g.sfx);
    if (g.kind === 'peep' && characters.height !== null) g.h = entry.h ?? characters.height;
    const sticker = kind.sticker ? Math.ceil(Number(g[kind.sticker]) * rules.sticker.factor) : 0;
    const person = g.kind === 'peep';
    const w = Math.max(kind.box?.w ?? 0, sticker, person ? Number(g.h) : Number(g.w ?? 0));
    const h = Math.max(kind.box?.h ?? 0, sticker, person ? Number(g.h) : 0);
    const x = Number(g.x ?? CANVAS.width / 2);
    const y = Number(g.y ?? (g.items as { y: number }[] | undefined)?.[0]?.y);
    const box = { x: x - w / 2, y: y - (person ? h : h / 2), w, h };
    if (!Number.isFinite(y)) problems.push(element + ': falta la posición vertical.');
    problems.push(...boxViolations([{ ...g, text: String(g.text ?? ''), element, min: { w, h } }], new Map([[element, box]]), zone));
    return { ...g, box };
  });
  problems.push(...characterViolations(elements, characters));
  const start = data.beats.at(-1)!.start;
  const closing: Graphic[] = elements.filter(g => g.to > start).map(g => ({ ...g, from: Math.max(start, g.from) }));
  if (rules.closingLogo && !closing.some(g => g.kind === 'lockup' && Number(g.w) > 0)) problems.push('El cierre necesita el logo (lockup).');
  problems.push(...ctaViolations(closing, data.cta_word ?? '', rules.ctaSeconds));
  return { problems, elements };
}
