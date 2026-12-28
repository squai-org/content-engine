import { profileDir, SQUAI } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const PLANNER = '.claude/agents/planner.md';
const WEEKLY_PLAN = '.claude/skills/estrategia-parrilla/SKILL.md';
export const weeklyPlanPath = (profile: string) => `${profileDir(profile)}/skills/estrategia-parrilla/SKILL.md`;
const COORDINATOR = '.claude/agents/coordinador.md';

/** Las dos formas en que la app entregó al planner: la primera y la de #249. */
const PLANNER_TEXT: [string, string][] = [
  ['La estrategia manda sobre cualquier idea propia.', 'La estrategia orienta lo que propones. Puedes proponer algo que no nombra, si no la contradice.'],
  [
    'Entregas ideas de piezas para una semana, cada una con pilar, formato, servicio, etapa del embudo, una sola llamada a la acción y fecha.',
    'Entregas ideas de piezas para una semana, cada una con su título, su mensaje, su formato y su fecha. Lo demás es opcional: anótalo solo si ayuda a quien la va a producir.',
  ],
  [
    'La estrategia dice hacia dónde va el perfil y manda sobre cualquier idea tuya, porque quien la escribió conoce el negocio.',
    'La estrategia dice hacia dónde va el perfil: no la contradigas, porque quien la escribió conoce el negocio. No es una lista cerrada: puedes proponer un tema, un servicio o una forma de abrir que no nombra.',
  ],
];

/** Los pasos que pedían una casilla de cada lista por idea. */
const WEEKLY_PLAN_TEXT: [string, string][] = [
  ['qué etapa del embudo pesa más y qué llamada a la acción está vigente.', 'qué busca el perfil en esas fechas y qué oferta está vigente.'],
  ['Varía pilares y formatos.', 'Varía temas y formatos.'],
  ['qué etapas del embudo admite y si su tema puede ser la oferta.', 'para qué sirve y si su tema puede ser la oferta.'],
  [
    'Cada idea lleva un título concreto, el mensaje a transmitir en una o dos frases, un pilar, un formato, un servicio, una etapa, una sola llamada a la acción, un gancho de los arquetipos de la estrategia y una situación del lector. Varía los ganchos en la semana.',
    'Cada idea lleva un título concreto, el mensaje a transmitir en una o dos frases y un formato. Si la estrategia trabaja con pilares, etapas, servicios o formas de abrir, úsalos para pensar y anota en la idea solo lo que ayude a producirla. Una idea que no encaja en ninguno también vale, y un gancho nuevo también.',
  ],
];

/** Un ritmo de Squai escrito en una skill que reciben todos los perfiles. */
const SQUAI_RHYTHM = /^[ \t]*- Grow y Learn: una pieza cada 2 a 3 semanas, alternando los dos servicios, con la llamada a la acción Diagnóstico\.[^\n]*\n/m;
/** La estrategia de Squai ya lo dice: solo entonces sobra en la skill. */
const IN_STRATEGY = /Grow y Learn[\s\S]*cada 2 a 3 semanas/;

const HEADING = '## Lo que una pieza necesita';
const SECTION = `${HEADING}

Una idea o una pieza necesita un tema. Pilar, etapa, servicio, gancho, situación y llamada a la acción son opcionales: no los pidas, no los completes por tu cuenta y no descartes un pedido porque no encaje en la estrategia o en una lista. Si la persona da uno, pásalo con sus palabras, aunque sea nuevo.

La estrategia y las fichas de servicio orientan; no son un formulario. Si el texto va a afirmar una cifra, un precio, una fecha o un caso que no está en las fichas ni lo dijo la persona, pregúntalo o encárgalo sin ese dato. No lo inventes.`;

const replaced = (text: string, pairs: [string, string][]) => pairs.reduce((current, [before, after]) => current.replace(before, () => after), text);

/** Los agentes dejan de llenar casillas por pieza: la estrategia y las fichas orientan. Lo que una persona cambió no se toca. */
export const sinTaxonomia: WorkspaceUpdate = {
  number: 235,
  title: 'Una pieza se planea sin pilar, etapa, servicio, gancho, situación ni llamada a la acción obligatorios',
  apply({ profiles, read, write }) {
    const change = (path: string, edit: (text: string) => string) => {
      const before = read(path);
      const after = before && edit(before);
      if (after && after !== before) write(path, after);
    };
    change(PLANNER, (text) => replaced(text, PLANNER_TEXT));
    for (const { id } of profiles) {
      // Una skill propia copiada de Squai puede traer su ritmo, que es solo suyo.
      change(weeklyPlanPath(id), (text) => replaced(id === SQUAI.id ? text : text.replace(SQUAI_RHYTHM, ''), WEEKLY_PLAN_TEXT));
    }
    change(WEEKLY_PLAN, (text) => {
      const weekly = replaced(text, WEEKLY_PLAN_TEXT);
      const general = weekly.replace(SQUAI_RHYTHM, '');
      // El ritmo de Squai nunca se comparte. Si solo constaba aquí, conservar su copia en el perfil.
      if (general !== weekly && profiles.some(({ id }) => id === SQUAI.id) && read(weeklyPlanPath(SQUAI.id)) === null
          && !IN_STRATEGY.test(read(`${profileDir(SQUAI.id)}/estrategia.md`) ?? '')) {
        write(weeklyPlanPath(SQUAI.id), weekly);
      }
      return general;
    });
    change(COORDINATOR, (text) => (text.includes(HEADING) ? text : `${text.trimEnd()}\n\n${SECTION}\n`));
  },
};
