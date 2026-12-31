// El recorrido de instalar una skill en la app: la tarjeta, el contenido en el centro y la confirmación (#212).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { skillFile, zip } from './skill-zip.ts';
import { proposal, useTool } from './support.ts';
import { capture, closeMore, openApp, openMore, options, step } from './web-support.ts';

const LINK = 'https://github.com/acme/skills/tree/main/guion';

test('Revisar con el teclado una skill de un enlace, leer su contenido e instalarla', options, async (t) => {
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.downloadFile = async () => zip({ 'skills-main/guion/SKILL.md': skillFile(), 'skills-main/guion/referencias/ejemplos.md': 'Primer ejemplo.' });
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return proposal;
      await useTool(input, 'proponer_instalar_skill', { adjunto: '', enlace: LINK });
      return { respuesta: 'Listo.', piezas: [] };
    };
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.getByRole('textbox', { name: 'Mensaje' }).fill(`Instala ${LINK}`);
  await page.getByRole('button', { name: 'Enviar' }).click();
  await page.getByRole('log', { name: 'Mensajes' }).getByText(`Instala ${LINK}`, { exact: true }).waitFor();
  await ctx.queue.work('chat');

  const card = page.getByRole('region', { name: 'Instalar la skill «guion-corto»' });
  await step('la tarjeta dice para quién queda', [true, true], async () => Promise.all(['Por confirmar', 'Disponible para'].map(async (part) => (await card.innerText()).includes(part))));
  const whole = await openMore(card);
  await step('aparte se lee de dónde viene y qué trae', true, async () => {
    const text = await whole.innerText();
    return [`Origen: ${LINK}`, 'referencias/ejemplos.md'].every((part) => text.includes(part));
  });
  await closeMore(whole);
  await capture(page, 'instalar-skill-01-tarjeta');

  await card.getByRole('button', { name: 'Ver contenido' }).focus();
  await page.keyboard.press('Enter');
  const contents = page.getByRole('dialog', { name: 'Skill «guion-corto»' });
  const file = contents.getByRole('button', { name: 'referencias/ejemplos.md' });
  await step('cada archivo empieza cerrado', 'false', () => file.getAttribute('aria-expanded').then(String));
  await file.focus();
  await page.keyboard.press('Enter');
  await contents.getByText('Primer ejemplo.').waitFor();
  await capture(page, 'instalar-skill-02-contenido');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'cabe en el teléfono');
  await capture(page, 'instalar-skill-03-movil');
  await page.setViewportSize({ width: 1280, height: 800 });
  await contents.getByRole('button', { name: 'Cerrar el contenido' }).click();

  assert.equal(ctx.workspace.files('squai').read('skills', 'guion-corto'), null);
  await card.getByRole('button', { name: 'Instalar' }).click();
  await step('queda confirmada', true, async () => (await card.innerText()).includes('Confirmada'));
  assert.equal(ctx.workspace.files('squai').read('skills', 'guion-corto'), skillFile());
});
