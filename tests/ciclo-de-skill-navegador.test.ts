// Actualizar una skill instalada y volver a la versión anterior desde la app: la tarjeta, los cambios en el centro y la confirmación (#213).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { skillFile, zip } from './skill-zip.ts';
import { proposal, useTool } from './support.ts';
import { capture, closeMore, openApp, openMore, options, step } from './web-support.ts';

const LINK = 'https://github.com/acme/skills/tree/main/guion';
const NAME = 'guion-corto';

test('Comparar una actualización con el teclado, confirmarla y volver a la versión anterior', options, async (t) => {
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.workspace.files('squai').changeSkill(NAME, 'instalada', [{ path: 'SKILL.md', text: skillFile(NAME, '', 'PRIMERA') }, { path: 'referencias/ejemplos.md', text: 'Primer ejemplo.' }, { path: 'referencias/viejo.md', text: 'Ya no va.' }], LINK);
    ctx.downloadFile = async () => zip({ 'skills-main/guion/SKILL.md': skillFile(NAME, '', 'SEGUNDA'), 'skills-main/guion/referencias/ejemplos.md': 'Segundo ejemplo.', 'skills-main/guion/referencias/cierres.md': 'Un cierre.' });
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return proposal;
      if (/Actualiza/.test(input.prompt.split('Mensaje de la persona').at(-1) ?? '')) await useTool(input, 'proponer_instalar_skill', { adjunto: '', enlace: '', actualizar: NAME });
      else await useTool(input, 'proponer_estado_de_skill', { skill: NAME, accion: 'restaurar', version: 1 });
      return { respuesta: 'Listo.', piezas: [] };
    };
  });
  page.setDefaultTimeout(10_000);
  const ask = async (text: string) => {
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await ask('Actualiza la skill de guiones');

  const card = page.getByRole('region', { name: `Actualizar la skill «${NAME}» de Squai` });
  await step('la tarjeta dice a quién alcanza', [true, true, false], async () => {
    const text = await card.innerText();
    return ['Por confirmar', 'Solo afecta a Squai', 'PRIMERA'].map((part) => text.includes(part));
  });
  const whole = await openMore(card);
  await step('aparte se lee de qué versión a cuál y qué cambia', true, async () => {
    const text = await whole.innerText();
    return ['Versión: 1 → 2', `Origen: ${LINK}`, 'Antes: PRIMERA', 'Después: SEGUNDA', 'referencias/cierres.md'].every((part) => text.includes(part));
  });
  await closeMore(whole);
  await capture(page, 'ciclo-de-skill-01-tarjeta');

  await card.getByRole('button', { name: 'Ver cambios' }).focus();
  await page.keyboard.press('Enter');
  const contents = page.getByRole('dialog', { name: `Skill «${NAME}»` });
  for (const [file, fate] of [['referencias/cierres.md', 'Nuevo'], ['referencias/ejemplos.md', 'Cambia'], ['referencias/viejo.md', 'Se quita']]) {
    await step(`${file} dice qué le pasa`, true, () => contents.getByRole('button', { name: `${file} ${fate}` }).isVisible());
  }
  await contents.getByRole('button', { name: 'referencias/ejemplos.md' }).focus();
  await page.keyboard.press('Enter');
  await contents.getByText('Segundo ejemplo.').waitFor();
  await contents.getByText('Primer ejemplo.').waitFor();
  await capture(page, 'ciclo-de-skill-02-cambios');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'cabe en el teléfono');
  await capture(page, 'ciclo-de-skill-03-movil');
  await page.emulateMedia({ colorScheme: 'dark' });
  await capture(page, 'ciclo-de-skill-04-movil-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await contents.getByRole('button', { name: 'Cerrar el contenido' }).click();

  await card.getByRole('button', { name: 'Actualizar' }).click();
  await step('dice qué versión quedó en uso', true, async () => (await card.innerText()).includes('quedó en la versión 2'));
  assert.match(ctx.workspace.files('squai').read('skills', NAME) ?? '', /SEGUNDA/);

  await ask('Vuelve a la primera');
  const back = page.getByRole('region', { name: `Volver a la versión 1 de la skill «${NAME}» de Squai` });
  await back.getByRole('button', { name: 'Usar esta versión' }).click();
  await step('queda como una versión nueva', true, async () => (await back.innerText()).includes('quedó en la versión 3'));
  assert.match(ctx.workspace.files('squai').read('skills', NAME) ?? '', /PRIMERA/);
});
