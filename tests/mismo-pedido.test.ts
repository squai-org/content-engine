// El mismo pedido tres veces en dos perfiles (#249). Que las propuestas sean buenas lo dice la evaluación creativa con
// Claude real; aquí se comprueba lo que depende de la app: cada vez el productor ve lo que ya hizo su perfil, compone con
// su propia marca en una sesión nueva, y nada en el servidor lo devuelve al mismo diseño.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { proposal, setup } from './support.ts';

/** Tres direcciones posibles: el agente falso toma la primera que su perfil no haya usado, por lo que lee en el mensaje. */
const DIRECTIONS = [
  { hook: 'Lo que nadie revisa antes de automatizar', slides: ['La factura que nadie abrió', 'Llegó el lunes', 'La pagaron dos veces', 'Nadie miró'] },
  { hook: '¿Cuántas horas cuesta copiar y pegar?', slides: ['Lunes, 8 a. m.', 'Copiar', 'Pegar', 'Revisar', 'Viernes, sigue ahí'] },
  { hook: 'Tres preguntas antes de comprar una IA', slides: ['Antes de comprar', '¿Qué se repite?', '¿Quién lo revisa?', '¿Qué pasa si falla?', 'Empieza por la primera', 'Guárdalo'] },
];

test('el mismo pedido tres veces en dos perfiles da propuestas distintas, cada una con su marca', async () => {
  const composing: { profile: string; resume: string | null; tokens: string }[] = [];
  let sessions = 0;
  let approved = DIRECTIONS[0];
  const env = setup(async (input: ExecutorInput) => {
    const resume = input.session?.resume ?? null;
    input.onSession?.(resume ?? `sesion-${++sessions}`);
    if (!input.writable) {
      approved = DIRECTIONS.find((direction) => !input.prompt.includes(direction.slides[0])) ?? DIRECTIONS[0];
      const { hook, slides } = approved;
      const own = proposal.copies.map((copy) => ({ ...copy, channel: `${input.profile}/instagram`, copy: hook }));
      return { ...structuredClone(proposal), copies: own, slides: slides.map((title) => ({ kicker: '', title, body: '' })) };
    }
    const tokens = readFileSync(join(input.writable, 'marca/tokens.css'), 'utf8');
    composing.push({ profile: input.profile as string, resume, tokens });
    approved.slides.forEach((title, index) => writeFileSync(join(input.writable as string, `lamina-${index + 1}.html`), `<!doctype html><style>${tokens}</style><h1>${title}</h1>`));
    return { revision: '' };
  }, {}, { composes: true });
  const { ctx } = env;
  const drain = async () => {
    while (await ctx.queue.work());
  };
  const { id: ana } = profiles.create(ctx, { name: 'Ana', type: 'empresa', copyFrom: 'squai' });
  ctx.store.saveChannel(ana, 'instagram', { accountId: ana, username: ana, avatar: '', token: 'tok', expiresAt: null });
  const brand = (id: string) => (id === ana ? '--marca: ana' : '--marca: squai');
  for (const id of ['squai', ana]) {
    const files = ctx.workspace.profile(id);
    files.write('templates', 'tokens.css', (files.read('templates', 'tokens.css') ?? '').replace(':root {', `:root {\n  ${brand(id)};`), 'archivos');
  }

  const made: Record<string, string[]> = { squai: [], [ana]: [] };
  for (let round = 0; round < 3; round++) {
    for (const profile_id of ['squai', ana]) {
      const { id } = lifecycle.create(ctx, { title: 'Por qué automatizar', message: 'Un carrusel sobre automatizar', format: 'carrusel', profile_id });
      await drain();
      if (ctx.store.getItem(id)?.status === 'preproduccion') {
        lifecycle.approve(ctx, id);
        await drain();
      }
      const item = ctx.store.getItem(id);
      assert.equal(item?.status, 'revision', item?.error ?? '');
      made[profile_id].push(JSON.stringify(item?.spec?.slides.map(({ title }) => title)));
    }
  }

  for (const [id, proposals] of Object.entries(made)) assert.equal(new Set(proposals).size, 3, `${id}: ${proposals}`);
  assert.equal(composing.length, 6);
  for (const { profile, tokens } of composing) assert.ok(tokens.includes(brand(profile)), `${profile} compuso con ${tokens}`);
  const resumed = composing.flatMap(({ resume }) => resume ?? []);
  assert.equal(new Set(resumed).size, resumed.length, 'ninguna sesión sirve para dos piezas');
});
