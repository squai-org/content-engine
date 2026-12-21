import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as lifecycle from '../src/server/lifecycle.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { revertWorkspaceUpdate, applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { bibliotecaDeSonidos } from '../src/server/workspace-updates/122-biblioteca-de-sonidos.ts';
import { oldFrame, produceNew, reach, reelProposal, setup } from './support.ts';

const closing = [
  { kind: 'lockup', x: 540, y: 900, from: 32, to: 39, sfx: 'pop' },
  { kind: 'cta', x: 540, y: 1290, text: 'LISTA1', from: 37.5, to: 39 },
];

test('motion corrige logo ausente y CTA corto en cierre antes de mezclar efectos y música', async () => {
  const prompts: string[] = [];
  const { ctx, compositions } = setup(async input => {
    if (input.agent !== 'animador' || input.prompt.includes('Revisión visual del motion')) return reelProposal;
    prompts.push(input.prompt);
    return { composition: JSON.stringify(prompts.length === 1 ? [{ ...closing[1], from: 37.6 }] : closing) };
  });
  applyWorkspaceUpdates(ctx, [bibliotecaDeSonidos]);
  ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(), ctasWithWord: ['Diagnóstico'] }, 'archivos');
  const item = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await produceNew(ctx, item.id);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /logo/);
  assert.match(prompts[1].slice(-500), /LISTA1.*1.5 s/);
  assert.equal(compositions.length, 1);
  const [job] = compositions;
  assert.deepEqual(job.data.plan?.safe, { left: 65, right: 1015, top: 250, bottom: 1580 });
  assert.deepEqual(job.data.plan?.elements.map(g => g.kind), ['lockup', 'cta']);
  assert.ok(job.mix?.music);
  assert.equal(job.mix.effects[0].at, 32);
  assert.equal(job.footage, undefined);
});

test('motion rechaza protagonista reciente, tamaño insuficiente y margen anterior del marco', async () => {
  const prompts: string[] = [];
  const { ctx, compositions } = setup(async input => {
    if (input.agent !== 'animador' || input.prompt.includes('Revisión visual del motion')) return reelProposal;
    prompts.push(input.prompt);
    const invalid = prompts.length === 2;
    const peep = { kind: 'peep', src: prompts.length < 3 ? 'peep-bust-2' : 'peep-standing-2',
      h: invalid ? 460 : 470, x: 540, y: invalid ? 690 : 960, from: 0, to: 5, accent: 'secundario' };
    return { composition: JSON.stringify([peep, closing[0]]) };
  });
  applyWorkspaceUpdates(ctx, [bibliotecaDeSonidos]);
  for (const title of ['Uno', 'Dos']) {
    const item = lifecycle.create(ctx, { title, format: 'motion' });
    await produceNew(ctx, item.id);
  }
  assert.equal(prompts.length, 3);
  assert.match(prompts[2].slice(-900), /protagonista.*peep-bust-2/);
  assert.match(prompts[2].slice(-900), /470 px/);
  assert.match(prompts[2].slice(-900), /zona segura/);
  assert.equal(compositions[1].data.plan?.elements[0].src, 'peep-standing-2');
  assert.ok(compositions[1].data.plan?.assets['personaje/peep-standing-2']);
});

test('136 instala catálogo editable, limpia instrucciones y permite revertir', () => {
  const { ctx } = setup(async () => ({}));
  const files = ctx.workspace.profile('squai');
  const before = files.read('skills', 'video-reel');
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(update => update.number === 136));
  assert.ok(files.read('bases', 'personajes.md')?.includes('long-curly'));
  assert.doesNotMatch(files.read('skills', 'video-reel')!, /sofi|nico:|reel-marco/i);
  assert.doesNotMatch(files.read('skills', 'animador-reel')!, /sofi|MARCO\./i);
  ctx.workspace.createProfile('nuevo');
  assert.match(ctx.workspace.profile('nuevo').read('bases', 'sistema-de-video.md')!, /motion.altura_personaje: 470/);
  revertWorkspaceUpdate(ctx, 136);
  assert.equal(files.read('skills', 'video-reel'), before);
});

test('motion arma un personaje de marca con las partes y la paleta del workspace', async () => {
  const { ctx, compositions } = setup(async input => input.agent === 'animador'
    ? { composition: JSON.stringify([{ kind: 'peep', src: 'ana', x: 540, y: 960, from: 0, to: 5 }, closing[0]]) }
    : reelProposal);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(update => [122, 130, 136].includes(update.number)));
  const files = ctx.workspace.profile('squai');
  files.write('bases', 'personajes.md', JSON.stringify([{ id: 'ana', head: 'afro', face: 'sonrisa', pose: 'busto-laptop' }]), 'archivos');
  const item = lifecycle.create(ctx, { title: 'Partes', format: 'motion' });
  await produceNew(ctx, item.id);
  const uri = compositions[0]?.data.plan?.assets['personaje/ana'];
  assert.ok(uri, ctx.store.getItem(item.id)?.error ?? 'Falta el SVG de Ana');
  const svg = Buffer.from(uri.split(',')[1], 'base64').toString();
  assert.match(svg, /data-pose="busto-laptop"/);
  assert.match(svg, /data-face="sonrisa"/);
  assert.match(svg, /#0A0C1A/);
});

test('personajes.md mal formado o con partes inexistentes no se guarda y queda la versión anterior', () => {
  const { ctx } = setup(async () => ({}));
  const files = ctx.workspace.profile('squai');
  const before = files.read('bases', 'personajes.md');
  assert.throws(() => files.write('bases', 'personajes.md', '- Sofi, pelo rizado', 'archivos'), /personajes\.md debe contener una lista JSON/);
  assert.throws(
    () => files.write('bases', 'personajes.md', JSON.stringify([{ id: 'ana', head: 'cresta', face: 'sonrisa', pose: 'busto-laptop' }]), 'archivos'),
    /ana: .*no existe la cabeza "cresta"/,
  );
  assert.equal(files.read('bases', 'personajes.md'), before);
  files.write('bases', 'personajes.md', JSON.stringify([{ id: 'ana', head: 'afro', face: 'sonrisa', pose: 'busto-laptop' }]), 'archivos');
  assert.ok(ctx.workspace.profile('squai').videoCatalog().characters.includes('ana'));
});

test('con el marco del perfil, el animador escribe la composición libre con su skill y el servidor la renderiza en el marco', async () => {
  const prompts: string[] = [];
  const composition = '<section class="beat"><h1 id="t"></h1></section><script>MARCO.write(document.getElementById("t"), "Hola");</script>';
  const { ctx, compositions } = setup(async input => {
    if (input.agent !== 'animador') return reelProposal;
    if (!input.prompt.includes('Revisión visual del motion')) prompts.push(input.prompt);
    return input.prompt.includes('Revisión visual del motion') ? { seen: true, composition: '', problems: '', learning: '' } : { composition };
  });
  applyWorkspaceUpdates(ctx, [bibliotecaDeSonidos]);
  ctx.workspace.write('templates', 'reel-marco.html', oldFrame, 'archivos');
  const item = lifecycle.create(ctx, { title: 'Libre', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  assert.equal(ctx.store.getItem(item.id)?.error ?? null, null);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /MARCO\.timeline/);
  assert.match(prompts[0], /<skill nombre="animador-reel">/);
  const [job] = compositions;
  assert.equal(job.data.plan, undefined);
  assert.match(job.composition ?? "", /MARCO\.write/);
  assert.match(job.template, /\{\{composition\}\}/);
  assert.ok(job.mix?.music);
});

test('un motion compuesto con componentes se rehace entero en el marco al pedir un ajuste', async () => {
  const prompts: string[] = [];
  let free = false;
  const { ctx } = setup(async input => {
    if (input.agent !== 'animador') return input.agent === 'revisor' ? { ...reelProposal, learning: '', learning_scope: 'formato' } : reelProposal;
    if (input.prompt.includes('Revisión visual del motion')) return { seen: true, composition: '', problems: '', learning: '' };
    prompts.push(input.prompt);
    return { composition: free ? '<div id="t"></div><script>MARCO.write(document.getElementById("t"), "Hola");</script>' : JSON.stringify(closing) };
  });
  applyWorkspaceUpdates(ctx, [bibliotecaDeSonidos]);
  const item = await reach(ctx, 'revision', { title: 'Antes', format: 'motion', service: 'One' });
  const before = ctx.store.getItem(item.id);
  assert.match(before?.spec?.composition ?? '', /^\[/, before?.error ?? before?.status);
  free = true;
  ctx.workspace.write('templates', 'reel-marco.html', oldFrame, 'archivos');
  // Como las piezas de producción aprobadas antes de fijar insumos: leen el workspace vivo.
  ctx.store.updateItem(item.id, { insumos: null });
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Que se lea el texto' }], status: 'ajustes' });
  await ctx.queue.work();
  const adjusted = ctx.store.getItem(item.id);
  assert.equal(adjusted?.error ?? null, null);
  assert.match(adjusted?.spec?.composition ?? '', /MARCO\.write/);
  const last = prompts.at(-1) ?? '';
  assert.match(last, /MARCO\.timeline/);
  assert.match(last, /Que se lea el texto/);
  assert.doesNotMatch(last, /Composición actual/);
});
