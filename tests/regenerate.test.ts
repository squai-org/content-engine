import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Executor } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { currentFigures, type ItemView, type Slide, SQUAI, withRegenerated } from '../src/server/domain.ts';
import { activate, copies, login, proposal, setup, slide } from './support.ts';

const fourSlides = {
  ...proposal,
  slides: [slide, { ...slide, title: 'Qué delegar' }, { ...slide, title: 'Cómo empezar' }, { ...slide, title: 'Cierre' }],
};

/** Una respuesta del revisor que reescribe todo: copy y cada lámina. */
function rewriteAll() {
  return {
    ...fourSlides,
    copies: copies('Copy reescrito.'),
    slides: fourSlides.slides.map((entry, index): Slide => ({ ...entry, title: `Nuevo ${index + 1}` })),
  };
}

async function inReview(executor: Executor) {
  const setupResult = setup(executor);
  const { ctx } = setupResult;
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Mito del reemplazo', format: 'carrusel' }),
  });
  const { id } = (await created.json()) as { id: string };
  await ctx.queue.work();
  const regenerate = (body: unknown) =>
    app.request(`/api/items/${id}/regenerate`, { method: 'POST', headers, body: JSON.stringify(body) });
  const patch = (body: unknown) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
  const read = async () => (await (await app.request(`/api/items/${id}`, { headers })).json()) as ItemView;
  return { ...setupResult, app, headers, id, regenerate, patch, read };
}

/** El primer llamado produce la pieza; los siguientes responden lo que diga `next`. */
function producedThen(next: (prompt: string) => unknown): Executor {
  let calls = 0;
  return async ({ prompt }) => {
    calls += 1;
    return calls === 1 ? structuredClone(fourSlides) : next(prompt);
  };
}

test('regenerar la lámina 2 cambia solo la lámina 2 y vuelve a renderizar', async () => {
  const { ctx, regenerate, read, rendered } = await inReview(producedThen(rewriteAll));
  const before = await read();
  const renders = rendered.length;

  const response = await regenerate({ target: 2 });
  assert.equal(response.status, 200);
  assert.equal((await read()).status, 'ajustes');
  await ctx.queue.work();

  const after = await read();
  assert.equal(after.status, 'revision');
  assert.equal(after.iteration, before.iteration + 1);
  assert.equal(after.publications?.[0].copy, before.publications?.[0].copy);
  assert.deepEqual(after.spec?.slides[0], before.spec?.slides[0]);
  assert.equal(after.spec?.slides[1].title, 'Nuevo 2');
  assert.deepEqual(after.spec?.slides[2], before.spec?.slides[2]);
  assert.equal(after.spec?.template, before.spec?.template);
  assert.ok(rendered.length > renders);
});

test('regenerar el copy no cambia las láminas ni vuelve a renderizar', async () => {
  const { ctx, regenerate, read, rendered } = await inReview(producedThen(rewriteAll));
  const before = await read();
  const renders = rendered.length;

  assert.equal((await regenerate({ target: 'copy' })).status, 200);
  await ctx.queue.work();

  const after = await read();
  assert.equal(after.publications?.[0].copy, 'Copy reescrito.');
  assert.deepEqual(after.spec, before.spec);
  assert.deepEqual(after.assets, before.assets);
  assert.equal(rendered.length, renders);
});

test('regenerar una lámina respeta el borrado manual y el copy sin palabra no la recupera', async () => {
  const { ctx, patch, regenerate, read } = await inReview(producedThen(() => ({ ...rewriteAll(), cta_word: 'GUIA' })));
  ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(SQUAI), ctasWithWord: ['Diagnóstico'] }, 'archivos', SQUAI);
  await patch({ cta: 'Diagnóstico', cta_word: 'guía' });
  assert.equal((await read()).cta_word, 'GUIA');
  await patch({ cta_word: '' });
  await regenerate({ target: 2 });
  await ctx.queue.work();
  const slide = await read();
  assert.equal(slide.status, 'revision');
  assert.equal(slide.spec?.slides[1].title, 'Nuevo 2');
  assert.equal(slide.cta_word, '');

  await patch({ cta: '' });
  await regenerate({ target: 'copy' });
  await ctx.queue.work();
  const copy = await read();
  assert.equal(copy.publications?.[0].copy, 'Copy reescrito.');
  assert.equal(copy.cta_word, '');
});

test('al regenerar el cierre con CTA sin palabra el revisor recibe la restricción de la taxonomía', async () => {
  const prompts: string[] = [];
  const { ctx, patch, regenerate, read } = await inReview(producedThen((prompt) => {
    prompts.push(prompt);
    return rewriteAll();
  }));
  ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(SQUAI), ctas: ['Guardar'], ctasWithWord: [] }, 'archivos', SQUAI);
  await patch({ cta: 'Guardar' });
  await regenerate({ target: 4 });
  await ctx.queue.work();
  assert.match(prompts[0], /no pidas ninguna palabra en el copy ni en el cierre/);
  assert.equal((await read()).cta_word, '');
});

test('la regeneración queda en el hilo de la pieza y en su historial', async () => {
  const { ctx, regenerate, read } = await inReview(producedThen(rewriteAll));
  await regenerate({ target: 2 });
  await ctx.queue.work();

  const item = await read();
  const last = item.jobs?.at(-1);
  assert.equal(last?.action, 'revise');
  assert.equal(last?.target, 2);
  assert.equal(last?.status, 'done');
  assert.ok(item.events?.some((event) => event.kind === 'regenerada' && event.detail === 'Lámina 2'));
});

test('el revisor recibe la anotación del destino; las demás quedan para los ajustes', async () => {
  const prompts: string[] = [];
  const { ctx, patch, regenerate, read } = await inReview(
    producedThen((prompt) => {
      prompts.push(prompt);
      return rewriteAll();
    }),
  );
  await patch({
    annotations: [
      { target: 'copy', text: 'Más corto.' },
      { target: 2, text: 'Un ejemplo concreto.' },
    ],
  });
  await regenerate({ target: 2 });
  await ctx.queue.work();

  assert.match(prompts[0], /Regenera solo la lámina 2/);
  assert.match(prompts[0], /- Lámina 2: Un ejemplo concreto\./);
  assert.doesNotMatch(prompts[0], /Más corto/);
  const item = await read();
  assert.deepEqual(item.annotations, [{ target: 'copy', text: 'Más corto.' }]);
  assert.ok(item.events?.some((event) => event.kind === 'regenerada' && event.detail === '- Lámina 2: Un ejemplo concreto.'));
});

test('solo se regenera el copy o una lámina que existe, con la pieza en revisión', async () => {
  const { ctx, regenerate, patch, read } = await inReview(producedThen(rewriteAll));
  assert.equal((await regenerate({ target: 'guion' })).status, 400);
  assert.equal((await regenerate({ target: 5 })).status, 400);
  assert.equal((await regenerate({ target: 0 })).status, 400);
  assert.equal((await read()).allowed.regenerate, true);

  await patch({ scheduled_at: '2030-01-01T10:00:00.000Z', status: 'aprobada' });
  assert.equal((await read()).allowed.regenerate, false);
  assert.equal((await regenerate({ target: 1 })).status, 409);
  assert.equal(ctx.store.listItemJobs((await read()).id).length, 1);
});

test('la parte regenerada pasa por las verificaciones de siempre', async () => {
  const prompts: string[] = [];
  const { ctx, regenerate, read } = await inReview(
    producedThen((prompt) => {
      prompts.push(prompt);
      // Las láminas que no se piden se ignoran: aunque vengan rotas, no cuentan.
      const broken = rewriteAll();
      broken.slides[0].title = '';
      if (prompts.length === 1) broken.copies = copies('');
      return broken;
    }),
  );
  await regenerate({ target: 'copy' });
  await ctx.queue.work();

  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Tu respuesta anterior incumplió estas reglas/);
  assert.equal((await read()).publications?.[0].copy, 'Copy reescrito.');
});

test('volver a correr una regeneración regenera la misma parte', async () => {
  const { ctx, app, headers, regenerate, read } = await inReview(producedThen(rewriteAll));
  const job = (await (await regenerate({ target: 'copy' })).json()) as { id: string };
  await ctx.queue.work();

  const again = await app.request(`/api/jobs/${job.id}/rerun`, { method: 'POST', headers });
  assert.equal(again.status, 200);
  assert.equal(((await again.json()) as { target: unknown }).target, 'copy');
  assert.equal((await read()).status, 'ajustes');
});

test('una regeneración toma solo la parte pedida', () => {
  const current = { copies: copies('Antes.'), cta_word: 'GUIA', template: 't', slides: [slide, { ...slide, title: 'Dos' }] };
  const output = {
    copies: copies('Después.'),
    cta_word: 'MAPA',
    slides: [{ ...slide, title: 'Uno nuevo' }, { ...slide, title: 'Dos nuevo' }],
  };
  assert.deepEqual(withRegenerated(current, output, 'copy'), { ...current, copies: copies('Después.'), cta_word: 'MAPA' });
  assert.deepEqual(withRegenerated(current, output, 2), {
    ...current,
    slides: [slide, { ...slide, title: 'Dos nuevo' }],
  });
  // Sin esa lámina en la respuesta, queda la actual.
  assert.deepEqual(withRegenerated(current, { copies: [], cta_word: '', slides: [] }, 2), current);
  // Regenerar una lámina no toca la palabra de CTA: una pieza sin palabra sigue sin ella.
  assert.equal(withRegenerated({ ...current, cta_word: '' }, output, 1).cta_word, '');
});

test('regenerar sin anotación no deja avisos ni encola otros ajustes', async () => {
  const { ctx, regenerate, read } = await inReview(producedThen(rewriteAll));
  await regenerate({ target: 1 });
  const item = await read();
  assert.equal(item.events?.some((event) => event.kind === 'aviso'), false);
  assert.equal(item.jobs?.filter((job) => job.status === 'queued').length, 1);
  await ctx.queue.work();
  assert.equal((await read()).status, 'revision');
});

test('regenerar conserva las reglas aplicadas de la versión anterior y suma las nuevas', async () => {
  const voz = { base: 'bases/voz-y-tono.md', rule: 'Una sola llamada a la acción.' };
  const icp = { base: 'bases/icp.md', rule: 'Le habla a quien usa IA a ratos.' };
  const { ctx, regenerate, read } = await inReview(async ({ agent }) =>
    agent === 'productor' ? { ...structuredClone(fourSlides), rules: [voz] } : { ...rewriteAll(), rules: agent === 'revisor' ? [voz, icp] : [] },
  );
  assert.deepEqual((await read()).spec?.rules, [voz]);
  await regenerate({ target: 'copy' });
  await ctx.queue.work();
  assert.deepEqual((await read()).spec?.rules, [voz, icp]);
});

test('regenerar revisa las cifras solo de la parte pedida; el aviso sigue siendo el de la versión', async () => {
  const withFigure = {
    ...fourSlides,
    slides: [fourSlides.slides[0], { ...fourSlides.slides[1], body: '3 veces más rápido.' }, ...fourSlides.slides.slice(2)],
  };
  const revisor: string[] = [];
  let copy = 'Copy sin cifras.';
  const { ctx, regenerate, read } = await inReview(async ({ agent, prompt }) => {
    if (agent === 'productor') return structuredClone(withFigure);
    revisor.push(prompt);
    return { ...structuredClone(withFigure), copies: copies(copy) };
  });
  const figures = (item: ItemView) => currentFigures(item.events ?? []);
  assert.equal(figures(await read()), '3 veces');

  // La lámina 2, que no se toca, no provoca reintento; el aviso de la versión nueva la sigue nombrando.
  await regenerate({ target: 'copy' });
  await ctx.queue.work();
  assert.equal(revisor.length, 1);
  assert.equal((await read()).publications?.[0].copy, 'Copy sin cifras.');
  assert.equal(figures(await read()), '3 veces');
  assert.equal((await read()).events?.filter((event) => event.kind === 'cifras').length, 2);

  // Una cifra sin respaldo en el copy regenerado sí pide reintento.
  copy = 'Ahorra un 20 % del tiempo.';
  revisor.length = 0;
  await regenerate({ target: 'copy' });
  await ctx.queue.work();
  assert.equal(revisor.length, 2);
  assert.match(revisor[1], /Cifras sin respaldo[^"]*"20 %"\./);
});
