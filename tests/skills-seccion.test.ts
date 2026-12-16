import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { SkillConversation, SkillState, SkillTurn, TemplateChat, TemplateConversation, TemplateTurn } from '../src/server/domain.ts';
import * as profiles from '../src/server/profiles.ts';
import { login, setup } from './support.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const skill = (name: string, version: string, capacidades: string, instructions: string, ejemplo = 'ejemplo.png') =>
  `---\nname: ${name}\ndescription: La opción ${name}.\nversion: ${version}\ncategoria: subtitulos\nformatos: reel, story\n` +
  `capacidades: ${capacidades}\norigen: propia\nlicencia: MIT\nejemplo: ${ejemplo}\n---\n\n${instructions}\n`;

/** El servidor con un Claude simulado que responde lo que diga `next` y anota cada encargo en `asked`. */
async function harness(frames?: NonNullable<Parameters<typeof setup>[2]>['frames']) {
  const asked: ExecutorInput[] = [];
  const next = { current: async (_input: ExecutorInput): Promise<unknown> => ({ message: 'Sin cambios.', skill: '' }) };
  const world = setup(async (input) => {
    asked.push(input);
    return input.agent === 'disenador' ? { message: 'Listo.', operations: [] } : next.current(input);
  }, {}, { frames });
  const app = createApp(world.ctx);
  const cookie = await login(app);
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T & { error?: string } };
  };
  const upload = async (id: string) =>
    (await (await app.request(`/api/skills/${id}/referencias?name=Mi%20Video.MP4`, { method: 'POST', headers: { cookie }, body: new Uint8Array([1, 2, 3]) })).json()) as { name: string };
  const put = (folder: string, text: string) => {
    const dir = join(world.ctx.workspace.root, 'catalogo', folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), text);
    writeFileSync(join(dir, 'ejemplo.png'), PNG);
  };
  const settled = async <T extends { status: string }>(path: string): Promise<T> => {
    for (let tick = 0; tick < 100; tick++) {
      const last = (await call<{ turns: T[] }>('GET', path)).body.turns.at(-1) as T;
      if (last.status !== 'running') return last;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('El turno no terminó.');
  };
  return { ...world, app, asked, next, call, upload, put, settled };
}

test('editar una skill: el borrador no toca el catálogo, activar crea una versión y restaurar vuelve al borrador', async () => {
  const { call, put, ctx, asked } = await harness();
  put('karaoke', skill('karaoke', '1.0.0', 'subtitulos-karaoke', 'Una palabra por vez.'));

  const started = await call<SkillState>('POST', '/api/skills/karaoke/borrador');
  assert.equal(started.status, 201);
  assert.match(started.body.draft?.text ?? '', /Una palabra por vez/);

  const edited = await call<SkillState>('PUT', '/api/skills/karaoke/borrador', { text: skill('karaoke', '1.1.0', 'subtitulos-karaoke', 'Dos palabras por vez.'), revision: 1 });
  assert.equal(edited.body.draft?.revision, 2);
  // El catálogo sigue con la versión activa mientras el borrador no se activa.
  assert.equal(edited.body.active?.version, '1.0.0');
  assert.equal(edited.body.preview?.version, '1.1.0');
  assert.deepEqual(edited.body.preview?.executable, ['reel', 'story']);
  // Una revisión vieja no pisa el borrador.
  assert.equal((await call('PUT', '/api/skills/karaoke/borrador', { text: 'x', revision: 1 })).status, 409);

  const active = await call<SkillState>('POST', '/api/skills/karaoke/activar', { revision: 2 });
  assert.equal(active.status, 200);
  assert.equal(active.body.active?.version, '1.1.0');
  assert.equal(active.body.draft, null);
  assert.match(readFileSync(join(ctx.workspace.root, 'catalogo/karaoke/SKILL.md'), 'utf8'), /Dos palabras/);
  // El historial conserva la anterior y registra de dónde salió la nueva.
  assert.deepEqual(active.body.versions.map((version) => version.origin), ['skills', 'previa']);

  const previous = active.body.versions[1].id;
  const restored = await call<SkillState>('POST', '/api/skills/karaoke/restaurar', { version: previous });
  assert.equal(restored.body.draft?.restored_from, previous);
  assert.match(restored.body.draft?.text ?? '', /Una palabra por vez/);
  assert.equal(restored.body.active?.version, '1.1.0');
  // Volver a activar la 1.0.0 confundiría a las piezas aprobadas con ella: hay que subir la versión.
  const refused = await call('POST', '/api/skills/karaoke/activar', { revision: restored.body.draft?.revision });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error ?? '', /mayor que la activa \(1\.1\.0\)/);
  assert.equal(asked.length, 0, 'editar, activar y restaurar no llaman a Claude');
});

test('cambiar una skill avisa a las preferencias y piezas que la usan, sin llamar a Claude', async () => {
  const { call, put, ctx, asked } = await harness();
  put('karaoke', skill('karaoke', '1.0.0', 'subtitulos-karaoke', 'Una palabra por vez.'));
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  ctx.store.setSkillPreferences('ana', { formats: { reel: { subtitulos: 'fijo:karaoke' } }, networks: { instagram: { story: { subtitulos: 'fijo:karaoke' } } } });
  const { body } = await call<SkillState>('GET', '/api/skills/karaoke');
  assert.deepEqual(body.impact.preferences, ['Ana · reel', 'Ana · instagram · story']);
  assert.equal(asked.length, 0);
});

test('crear una skill desde un video de referencia: Claude propone, las capacidades que faltan se ven antes de activar', async () => {
  const { call, upload, next, asked, settled, ctx } = await harness();
  await call('POST', '/api/skills/ritmo-rapido/borrador');
  const { name } = await upload('ritmo-rapido');
  assert.equal(name, 'referencia-1.mp4');
  const chat = (await call<TemplateChat>('POST', '/api/skills/ritmo-rapido/chats')).body.id;

  next.current = async () => ({ message: 'Cortes cada segundo con zoom.', skill: skill('ritmo-rapido', '1.0.0', 'subtitulos-karaoke, zoom-magico', 'Corta cada segundo.', 'referencia-1.mp4') });
  const turn = await call<SkillTurn>('POST', `/api/skills/ritmo-rapido/chats/${chat}/turns`, { request: 'Haz una skill como este video', revision: 1, reference: name });
  assert.equal(turn.status, 202);
  const done = await settled<SkillTurn>(`/api/skills/ritmo-rapido/chats/${chat}`);
  assert.equal(done.status, 'proposed');
  assert.equal(asked[0].agent, 'editor-skills');
  assert.match(asked[0].prompt, /Video de referencia referencia-1\.mp4/);
  assert.match(asked[0].prompt, /-referencia\.jpg`/);
  assert.match(asked[0].prompt, /ritmo \(cortes/);

  const applied = await call<SkillState>('POST', `/api/skills/ritmo-rapido/turns/${done.id}/apply`, { revision: 1 });
  assert.equal(applied.body.draft?.revision, 2);
  assert.ok(applied.body.preview?.reasons.some((reason) => /no tiene la capacidad zoom-magico/.test(reason)));
  assert.deepEqual(applied.body.preview?.executable, []);
  const refused = await call('POST', '/api/skills/ritmo-rapido/activar', { revision: 2 });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error ?? '', /zoom-magico/);

  await call('PUT', '/api/skills/ritmo-rapido/borrador', { text: skill('ritmo-rapido', '1.0.0', 'subtitulos-karaoke', 'Corta cada segundo.', 'referencia-1.mp4'), revision: 2 });
  const active = await call<SkillState>('POST', '/api/skills/ritmo-rapido/activar', { revision: 3 });
  assert.equal(active.status, 200);
  assert.deepEqual(active.body.active?.executable, ['reel', 'story']);
  // La referencia queda como ejemplo local de la entrada.
  assert.ok(existsSync(join(ctx.workspace.root, 'catalogo/ritmo-rapido/referencia-1.mp4')));
});

test('un fallo al analizar la referencia conserva el borrador y no llama a Claude', async () => {
  const { call, upload, asked, settled } = await harness(async () => {
    throw new Error('ffmpeg no pudo leer el video');
  });
  const before = (await call<SkillState>('POST', '/api/skills/ritmo/borrador')).body.draft;
  const { name } = await upload('ritmo');
  const chat = (await call<TemplateChat>('POST', '/api/skills/ritmo/chats')).body.id;
  await call('POST', `/api/skills/ritmo/chats/${chat}/turns`, { request: 'Copia este ritmo', revision: 1, reference: name });
  const failed = await settled<SkillTurn>(`/api/skills/ritmo/chats/${chat}`);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error ?? '', /No pude analizar la referencia: ffmpeg no pudo leer el video/);
  assert.equal(asked.length, 0);
  assert.deepEqual((await call<SkillState>('GET', '/api/skills/ritmo')).body.draft, before);
});

test('dos perfiles: las conversaciones de plantilla y de skill no comparten contexto (la de marca queda para #127)', async () => {
  const { call, asked, settled, put, ctx } = await harness();
  put('karaoke', skill('karaoke', '1.0.0', 'subtitulos-karaoke', 'Una palabra por vez.'));
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  for (const profile of ['squai', 'ana']) await call('POST', `/api/visual-templates?profile=${profile}`, { name: 'mi-post' });
  const templateChat = async (profile: string, request: string) => {
    const id = (await call<TemplateChat>('POST', `/api/visual-templates/mi-post/chats?profile=${profile}`)).body.id;
    await call('POST', `/api/visual-templates/mi-post/chats/${id}/turns?profile=${profile}`, { request, revision: 1, selection: [] });
    return settled<TemplateTurn>(`/api/visual-templates/mi-post/chats/${id}?profile=${profile}`);
  };
  await templateChat('squai', 'PEDIDO-SQUAI');
  await templateChat('ana', 'PEDIDO-ANA');
  await call('POST', '/api/skills/karaoke/borrador');
  const chat = (await call<TemplateChat>('POST', '/api/skills/karaoke/chats')).body.id;
  await call('POST', `/api/skills/karaoke/chats/${chat}/turns`, { request: 'PEDIDO-SKILL', revision: 1 });
  const done = await settled<SkillTurn>(`/api/skills/karaoke/chats/${chat}`);
  assert.equal(done.status, 'answered');

  const [squai, ana, skillTurn] = asked;
  assert.match(ana.prompt, /perfil Ana/);
  assert.doesNotMatch(ana.prompt, /PEDIDO-SQUAI/);
  assert.doesNotMatch(squai.prompt, /PEDIDO-ANA|PEDIDO-SKILL/);
  assert.doesNotMatch(skillTurn.prompt, /PEDIDO-SQUAI|PEDIDO-ANA|perfil (Ana|Squai)/);
  // Cada chat es una lista aparte: la skill no ve las conversaciones de las plantillas ni al revés.
  assert.equal((await call<TemplateChat[]>('GET', '/api/skills/karaoke/chats')).body.length, 1);
  assert.equal((await call<TemplateChat[]>('GET', '/api/visual-templates/mi-post/chats?profile=ana')).body.length, 1);
  const conversation = (await call<SkillConversation>('GET', `/api/skills/karaoke/chats/${chat}`)).body;
  assert.deepEqual(conversation.turns.map((turn) => turn.request), ['PEDIDO-SKILL']);
  // Un chat de otra skill no abre esta conversación.
  assert.equal((await call<TemplateConversation>('GET', `/api/skills/otra/chats/${chat}`)).status, 404);
});
