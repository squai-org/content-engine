import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as profiles from '../src/server/profiles.ts';
import type { ExecutorInput } from '../src/server/agents.ts';
import { activate, login, proposal, setup, slide } from './support.ts';

type Ctx = ReturnType<typeof setup>['ctx'];

const idea = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  message: 'm',
  pillar: '',
  format: 'motion',
  service: '',
  funnel: '',
  cta: '',
  hook: '',
  situation: '',
  scheduled_at: '2026-11-17T12:00:00-05:00',
  ...extra,
});

/** Un perfil con su Instagram conectado: activo. */
function activeProfile(ctx: Ctx, name: string, type: 'empresa' | 'persona', copyFrom?: string): string {
  const { id } = profiles.create(ctx, { name, type, copyFrom });
  ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token: 'tok', expiresAt: null });
  return id;
}

async function api(ctx: Ctx) {
  const app = createApp(ctx);
  const cookie = await login(app);
  return (path: string, method = 'GET', body?: unknown) =>
    app.request(path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
}

/** Corre la planificación semanal: la primera ejecución de la cola. */
async function plan(ctx: Ctx): Promise<void> {
  const job = ctx.store.enqueue('plan', 'planner', null);
  // La cola corre una por vez y en orden: antes pueden correr producciones de la semana anterior.
  while (ctx.store.listJobs().find((entry) => entry.id === job?.id)?.status === 'queued') await ctx.queue.work();
}

/** El planner falso: responde lo que diga `answer` para el perfil que nombra el prompt. */
function planner(answer: (profile: string, input: ExecutorInput) => object) {
  const plans: { profile: string; prompt: string }[] = [];
  const executor = async (input: ExecutorInput) => {
    if (input.agent !== 'planner') return { ...proposal, slides: [slide] };
    const profile = /Planifica la parrilla de (\S+)/.exec(input.prompt)?.[1] ?? '';
    plans.push({ profile, prompt: input.prompt });
    return answer(profile, input);
  };
  return { plans, executor };
}

test('el planner solo ofrece y acepta perfiles activos', async () => {
  const { ctx } = setup(async () => ({ items: [], research: '' }));
  activate(ctx);
  const ana = activeProfile(ctx, 'Ana', 'persona');
  profiles.create(ctx, { name: 'Luis', type: 'persona' });
  const request = await api(ctx);

  const offered = (await (await request('/api/planner')).json()) as { profiles: string[]; options: { id: string }[] };
  assert.deepEqual(offered.profiles, ['squai']);
  assert.deepEqual(offered.options.map((option) => option.id).sort(), [ana, 'squai'].sort());

  assert.equal((await request('/api/planner', 'PUT', { profiles: ['squai', 'luis'] })).status, 400);
  assert.equal((await request('/api/planner', 'PUT', { profiles: [] })).status, 400);
  const saved = await request('/api/planner', 'PUT', { profiles: ['squai', ana] });
  assert.equal(saved.status, 200);
  assert.deepEqual(((await (await request('/api/planner')).json()) as { profiles: string[] }).profiles, ['squai', ana]);
});

test('con dos perfiles, cada uno recibe su cantidad, sus horarios y su taxonomía, y sus ideas salen a su nombre', async () => {
  const { plans, executor } = planner((profile) => ({
    items: [idea(`Idea de ${profile}`, { format: profile === 'squai' ? 'post' : 'reel' })],
    research: '',
  }));
  const { ctx, clock } = setup(executor);
  clock.set('2026-11-15T23:30:00Z');
  activate(ctx);
  const ana = activeProfile(ctx, 'Ana', 'persona', 'squai');
  const request = await api(ctx);
  await request('/api/profiles/squai/planning', 'PUT', { pieces: 5, slots: [{ weekday: 1, time: '09:00' }] });
  await request(`/api/profiles/${ana}/planning`, 'PUT', { pieces: 2, slots: [{ weekday: 4, time: '18:30' }] });
  await request(`/api/profiles/${ana}/taxonomy`, 'PUT', { pillars: ['Carrera de Ana'] });
  await request('/api/planner', 'PUT', { profiles: ['squai', ana] });

  await plan(ctx);

  assert.deepEqual(plans.map((plan) => plan.profile).sort(), [ana, 'squai'].sort());
  const of = (profile: string) => plans.find((plan) => plan.profile === profile)?.prompt ?? '';
  assert.match(of('squai'), /Cantidad: 5 piezas/);
  assert.match(of('squai'), /lunes 09:00/);
  assert.match(of('squai'), /Pilares: [^\n]*Anti-humo/);
  assert.match(of(ana), /Cantidad: 2 piezas/);
  assert.match(of(ana), /jueves 18:30/);
  assert.match(of(ana), /Pilares: Carrera de Ana\./);
  assert.doesNotMatch(of(ana), /Anti-humo/);

  const items = ctx.store.listItems();
  assert.deepEqual(items.map((item) => [item.title, item.profile_id]).sort(), [
    [`Idea de ${ana}`, ana],
    ['Idea de squai', 'squai'],
  ]);
});

test('una idea con un formato sin template en su perfil dueño se descarta, y el prompt solo ofrece los que tiene', async () => {
  const { plans, executor } = planner((profile) => ({
    items: [idea(`Post de ${profile}`, { format: 'post' }), idea(`Motion de ${profile}`, { format: 'motion' })],
    research: '',
  }));
  const { ctx } = setup(executor);
  activate(ctx);
  const ana = activeProfile(ctx, 'Ana', 'persona');
  ctx.store.setPlannerProfiles(['squai', ana]);

  await plan(ctx);

  const anaPrompt = plans.find((entry) => entry.profile === ana)?.prompt ?? '';
  assert.match(anaPrompt, /\nFormatos: reel \([^)]+\), motion \(video animado[^\n]+\)\.\n/);
  assert.deepEqual(ctx.store.listItems().map((item) => item.title).sort(), ['Post de squai', `Motion de ${ana}`, 'Motion de squai'].sort());
  const job = ctx.store.listJobs().find((entry) => entry.action === 'plan');
  const discarded = ctx.store.listJobEvents(job?.id as string).find((event) => event.name === 'Ideas descartadas de Ana');
  assert.match(discarded?.body ?? '', new RegExp(`"Post de ${ana}" con formato "post", sin template en Ana`));
});

test('el research de cada perfil se guarda en su carpeta y solo llega a sus propias ideas', async () => {
  const { plans, executor } = planner((profile) => ({
    items: [idea(`Idea de ${profile}`)],
    research: `Hallazgo exclusivo de ${profile}.`,
  }));
  const { ctx, clock } = setup(executor);
  activate(ctx);
  const ana = activeProfile(ctx, 'Ana', 'persona', 'squai');
  ctx.store.setPlannerProfiles(['squai', ana]);

  clock.set('2026-11-15T23:30:00Z');
  await plan(ctx);
  clock.set('2026-11-22T23:30:00Z');
  await plan(ctx);

  const second = plans.slice(2);
  const of = (profile: string) => second.find((entry) => entry.profile === profile)?.prompt ?? '';
  assert.match(of('squai'), /Hallazgo exclusivo de squai\./);
  assert.doesNotMatch(of('squai'), /Hallazgo exclusivo de ana/);
  assert.match(of(ana), /Hallazgo exclusivo de ana\./);
  assert.doesNotMatch(of(ana), /Hallazgo exclusivo de squai/);
  assert.match(ctx.workspace.profile(ana).latestResearch()?.content ?? '', /Hallazgo exclusivo de ana\./);
  assert.match(ctx.workspace.profile('squai').latestResearch()?.content ?? '', /Hallazgo exclusivo de squai\./);
});

test('un perfil sin estrategia se planifica igual con su taxonomía y sus bases', async () => {
  const { plans, executor } = planner((profile) => ({ items: [idea(`Idea de ${profile}`)], research: 'r' }));
  const { ctx } = setup(executor);
  const ana = activeProfile(ctx, 'Ana', 'persona');
  assert.equal(ctx.workspace.profile(ana).read('bases', 'estrategia.md'), null);
  ctx.store.setPlannerProfiles([ana]);

  await plan(ctx);

  const [only] = plans;
  assert.equal(only.profile, ana);
  assert.doesNotMatch(only.prompt, /estrategia\.md/);
  assert.match(only.prompt, /Cantidad: \d+ piezas; nunca más de \d+\./);
  assert.deepEqual(ctx.store.listItems().map((item) => [item.title, item.profile_id]), [[`Idea de ${ana}`, ana]]);
  assert.equal(ctx.store.listJobs().find((job) => job.action === 'plan')?.status, 'done');
});

test('cada idea sale en sus canales: los del perfil por defecto, y una de empresa puede amplificarse en los de un fundador', async () => {
  const { plans, executor } = planner((profile) =>
    profile === 'squai'
      ? {
          items: [
            idea('Lanzamiento', { channels: ['squai/instagram', 'ana/instagram', 'luis/instagram'] }),
            idea('Sin canales elegidos', { channels: [] }),
          ],
          research: '',
        }
      : { items: [idea('De Ana', { channels: ['squai/instagram'] })], research: '' },
  );
  const { ctx } = setup(executor);
  activate(ctx);
  const ana = activeProfile(ctx, 'Ana', 'persona');
  profiles.create(ctx, { name: 'Luis', type: 'persona' });
  ctx.store.setPlannerProfiles(['squai', ana]);

  await plan(ctx);

  const squaiPrompt = plans.find((entry) => entry.profile === 'squai')?.prompt ?? '';
  assert.match(squaiPrompt, /amplificarla, solo si la estrategia lo justifica: ana\/instagram/);
  assert.doesNotMatch(squaiPrompt, /luis\/instagram/);
  assert.doesNotMatch(plans.find((entry) => entry.profile === ana)?.prompt ?? '', /amplificarla/);
  const channelsOf = (title: string) => {
    const item = ctx.store.listItems().find((entry) => entry.title === title);
    return ctx.store.listPublications(item?.id as string).map((entry) => `${entry.profile_id}/${entry.network}`).sort();
  };
  assert.deepEqual(channelsOf('Lanzamiento'), ['ana/instagram', 'squai/instagram']);
  assert.deepEqual(channelsOf('Sin canales elegidos'), ['squai/instagram']);
  assert.deepEqual(channelsOf('De Ana'), ['ana/instagram']);
});
