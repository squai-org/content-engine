/**
 * La agenda de un perfil como la consultan los agentes del chat: lo que ya tiene fecha y, aparte, los horarios que el
 * perfil prefiere y siguen libres. Mirarla no mueve nada.
 */
import type { Context } from './context.ts';
import { DAY_MS, freeSlots, InputError, type Item, localClock, SLOT_HORIZON_DAYS, type Status, zonedToUtc } from './domain.ts';
import type { Tool } from './mcp.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Las que la persona ya aprobó para su fecha. En las demás, la fecha todavía es una intención. */
const CONFIRMED: Status[] = ['aprobada', 'publicando', 'publicada'];

export const isDay = (value: unknown): value is string => typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

/** Lo que el perfil tiene con fecha entre esos días, incluidos, y sus horarios preferidos libres. */
export function agendaOf(ctx: Context, profile: string, from: string, to: string): { scheduled: Item[]; free: string[] } {
  const { timezone } = ctx.config;
  const start = zonedToUtc(from, '00:00', timezone).toISOString();
  const end = zonedToUtc(new Date(Date.parse(to) + DAY_MS).toISOString().slice(0, 10), '00:00', timezone).toISOString();
  const scheduled = ctx.store.listItems({ from: start, to: end }).filter((item) => item.profile_id === profile && item.scheduled_at);
  const taken = scheduled.map(({ scheduled_at }) => scheduled_at as string);
  return { scheduled, free: freeSlots(ctx.store.getPlanning(profile).slots, taken, ctx.now(), timezone).filter((iso) => iso >= start && iso < end) };
}

export function agendaTool(ctx: Context, profile: string): Tool {
  const local = (iso: string) => {
    const { date, time } = localClock(new Date(iso), ctx.config.timezone);
    return `${date} ${time}`;
  };
  return {
    name: 'ver_agenda',
    description: 'Muestra las piezas de este perfil con fecha entre dos días y los horarios que prefiere y siguen libres. No cambia nada.',
    inputSchema: {
      type: 'object',
      properties: { desde: { type: 'string', description: 'Primer día, AAAA-MM-DD.' }, hasta: { type: 'string', description: 'Último día, AAAA-MM-DD.' } },
      required: ['desde', 'hasta'],
      additionalProperties: false,
    },
    run({ desde, hasta }) {
      if (!isDay(desde) || !isDay(hasta) || desde > hasta) throw new InputError('Da los dos días como AAAA-MM-DD, el primero antes que el último.');
      const { scheduled, free } = agendaOf(ctx, profile, desde, hasta);
      return {
        zona: ctx.config.timezone,
        piezas: scheduled.map(({ id, title, format, status, scheduled_at }) => ({
          pieza: `piezas:${id}`, titulo: title, formato: format, estado: status, fecha: local(scheduled_at as string), confirmada: CONFIRMED.includes(status),
        })),
        horarios_preferidos_libres: free.map(local),
        nota: `Un horario preferido es una preferencia del perfil, no un compromiso. Se calculan hasta ${SLOT_HORIZON_DAYS} días desde hoy.`,
      };
    },
  };
}
