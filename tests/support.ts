import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Context, Executor } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createStore, type NewItem } from '../src/server/db.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { createMonitor } from '../src/server/monitor.ts';
import { withQueue } from '../src/server/queue.ts';
import type { Publication } from '../src/server/publisher.ts';
import type { CompositionJob, RenderJob } from '../src/server/render.ts';
import { createWorkspace } from '../src/server/workspace.ts';

export const transcript = 'Sabes qué es un agente Es un proceso con inteligencia artificial la gente decide sola'
  .split(' ')
  .map((text, index) => ({ text, start: 1 + index, end: 1.8 + index }));

export const slide = { kicker: 'Anti-humo', title: 'La IA no piensa por ti', body: 'Genera volumen.' };
export const proposal = {
  copy: 'Tesis directa.\n\nLista de espera en el perfil.',
  template: 'editorial.html',
  slides: [slide, { ...slide, title: 'Qué delegar' }],
  script: '',
};

export function setup(executor: Executor, env: Record<string, string> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ce-'));
  const rendered: RenderJob[] = [];
  const published: Publication[] = [];
  const compositions: CompositionJob[] = [];
  const config = loadConfig({
    ADMIN_PASSWORD: 'clave',
    SESSION_SECRET: 'secreto',
    DATA_DIR: dataDir,
    PUBLIC_URL: 'https://ce.test',
    ...env,
  });
  const clock = {
    current: new Date(),
    set(date: Date | string) {
      clock.current = new Date(date);
    },
    advance(ms: number) {
      clock.current = new Date(clock.current.getTime() + ms);
    },
  };
  const now = () => new Date(clock.current);
  const store = createStore(':memory:', now);
  const ctx = withQueue({
    now,
    config: { ...config, seedDir: resolve('seed') },
    store,
    workspace: createWorkspace(join(dataDir, 'workspace'), resolve('seed')),
    executor,
    renderer: async (jobs) => {
      rendered.push(...jobs);
    },
    compose: async (job) => {
      compositions.push(job);
    },
    media: {
      normalize: async () => 20,
      transcribe: async () => transcript,
    },
    publish: async (_account, publication) => {
      published.push(publication);
      return { id: '1', permalink: 'https://instagram.com/p/x' };
    },
    monitor: createMonitor(config, store),
  });
  ctx.monitor.stop();
  return { ctx, clock, rendered, published, compositions };
}

export async function login(app: ReturnType<typeof createApp>): Promise<string> {
  const response = await app.request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ password: 'clave' }),
  });
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

/** Lleva una pieza nueva hasta revision o aprobada por transiciones reales. */
export async function reach(
  ctx: Context,
  status: 'revision' | 'aprobada',
  input: NewItem = { title: 'x', format: 'carrusel' },
  scheduledAt = new Date(ctx.now().getTime() + 86400000).toISOString(),
): Promise<Item> {
  const pieza = lifecycle.create(ctx, input);
  await ctx.queue.work();
  if (status === 'revision') return ctx.store.getItem(pieza.id) as Item;
  return lifecycle.edit(ctx, pieza.id, { status: 'aprobada', scheduled_at: scheduledAt });
}
