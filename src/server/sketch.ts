import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './context.ts';
import type { Face, Item, Sketch } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { mediaFolder } from './media.ts';
import { perfilDePieza } from './insumos.ts';
import { proposesComposition } from './preproduccion.ts';
import { CompositionErrors, type CompositionJob } from './render.ts';

export type Sheet = { sketch: Sketch; job: CompositionJob; faces: Face[][] };

/** Cada captura conserva el número del gráfico original, incluso si otro quedó fuera del corte. */
export async function capture(ctx: Context, item: Item, job: CompositionJob, numbers?: number[]): Promise<Sheet> {
  const id = randomUUID();
  const media = mediaFolder(ctx.config);
  const elements = job.data.plan?.elements ?? [];
  const scenes = (elements.length ? elements : [{ from: 0, to: job.data.duration }]).map(({ from, to }, index) => ({
    number: numbers?.[index] ?? index + 1, at: (from + to) / 2, asset: `${item.id}/boceto-${id}-${index + 1}.jpg`,
  }));
  const frames = scenes.map(scene => media.path(scene.asset));
  const result = await ctx.compose({ ...job, mix: undefined, scenes, frames, path: frames[0] });
  job.signal?.throwIfAborted();
  if ('errors' in result) throw new CompositionErrors(result.errors);
  return { sketch: { id, scenes, approved: false, notes: [] }, job, faces: result.faces ?? [] };
}

const folder = (ctx: Pick<Context, 'config'>, item: Pick<Item, 'id'>) => join(ctx.config.dataDir, 'bocetos', item.id);

/** Borra las hojas de escenas que quedaron de la pieza. */
export const discard = (ctx: Pick<Context, 'config'>, item: Pick<Item, 'id'>) => rmSync(folder(ctx, item), { recursive: true, force: true });

/** La plantilla, los recursos, los tiempos y la mezcla quedan congelados fuera de /media. */
export async function present(ctx: Context, item: Item, { sketch, job }: Sheet, version: Omit<lifecycle.Version, 'render'>): Promise<Item> {
  job.signal?.throwIfAborted();
  mkdirSync(folder(ctx, item), { recursive: true });
  writeFileSync(join(folder(ctx, item), sketch.id + '.json'), JSON.stringify({ version, job: { ...job, signal: undefined } }));
  ctx.store.addEvent(item.id, 'boceto', `Hoja de escenas generada (${sketch.scenes.length}).`);
  const hook = ctx.store.getHook('aprobar-boceto');
  // Con propuesta de composición la única aprobación es la de la preproducción: el boceto no detiene la pieza.
  const confirmed = proposesComposition(item, perfilDePieza(ctx, item));
  sketch.approved = confirmed || !!hook?.enabled;
  // La spec de la pieza sigue siendo la aprobada (o la de su última versión) hasta que el render final guarde la nueva.
  const current = ctx.store.getItem(item.id)!;
  const saved = ctx.store.updateItem(item.id, { spec: { ...(current.spec ?? version.spec), sketch } });
  if (!sketch.approved) return saved.status === 'produciendo' ? saved : ctx.store.setStatus(saved.id, 'produciendo', null);
  if (!confirmed) ctx.store.addEvent(item.id, 'aprobacion-boceto', 'Boceto aprobado por la automatización.');
  return resume(ctx, saved, job.signal);
}

type Frozen = { job: CompositionJob; version: Omit<lifecycle.Version, 'render'> };

function frozen(ctx: Context, item: Item): Frozen {
  const sketch = item.spec?.sketch;
  if (!sketch) throw new Error('La pieza no tiene boceto.');
  return JSON.parse(readFileSync(join(folder(ctx, item), sketch.id + '.json'), 'utf8')) as Frozen;
}

/** La spec que dibuja la hoja de escenas: sobre ella se rehacen las escenas anotadas. */
export const pendingSpec = (ctx: Context, item: Item) => frozen(ctx, item).version.spec;

export async function resume(ctx: Context, item: Item, signal?: AbortSignal): Promise<Item> {
  if (!item.spec?.sketch?.approved) throw new Error('Falta aprobar el boceto.');
  const { job, version } = frozen(ctx, item);
  const updated = await lifecycle.recordVersion(ctx, item, {
    ...version,
    replay: { compose: job },
    render: async files => {
      const result = await ctx.compose({ ...job, signal, path: files.path(files.video) });
      if ('errors' in result) throw new CompositionErrors(result.errors);
      return [files.video];
    },
  }, signal);
  rmSync(folder(ctx, item), { recursive: true, force: true });
  return updated;
}
