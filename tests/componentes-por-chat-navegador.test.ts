/**
 * Regresión de la vista previa de un componente en el chat: se ve aislada antes de confirmar. Se ejecuta sola:
 * `node --test tests/componentes-por-chat-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { proposal, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = (page: Page, name: string) => captures && page.screenshot({ path: join(captures, `${name}.png`), fullPage: true });

const SELLO = `<!-- Sello de cierre. -->
<template>
  <div id="sello" data-composition-id="sello" data-width="1080" data-height="1920">
    <p id="visto" style="font-size:80px">Hasta pronto</p>
    <p id="fuga" style="font-size:80px"></p>
    <script>
      try { parent.document.title = 'tocado'; fuga.textContent = 'sin aislar'; } catch (error) { fuga.textContent = 'aislado'; }
      window.__timelines = window.__timelines || {};
      window.__timelines["sello"] = gsap.timeline({ paused: true });
    </script>
  </div>
</template>
`;

test('Un componente propuesto en el chat se ve aislado antes de confirmarlo', options, async (t) => {
  let call: (input: ExecutorInput) => Promise<unknown> = async () => null;
  const { page, url, ctx } = await openApp(t, ['Lago'], {}, async (_page, ctx) => {
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return proposal;
      await call(input);
      return { respuesta: 'Confírmalo en la tarjeta.', piezas: [] };
    };
  });
  page.setDefaultTimeout(15_000);
  const card = () => page.getByRole('region', { name: /^Cambiar Componente sello/ }).last();
  const preview = () => card().frameLocator('iframe[title="Vista previa"]');

  call = (input) => useTool(input, 'proponer_cambio', {
    alcance: 'el sello', conflicto: '',
    cambios: [{ archivo: 'recursos:componentes/sello.html', seccion: '', anterior: '', instruccion: SELLO, restaurar: 0 }],
  });
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.getByRole('textbox', { name: 'Mensaje' }).fill('Crea un sello de cierre');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await page.getByRole('log', { name: 'Mensajes' }).getByText('Crea un sello de cierre', { exact: true }).waitFor();
  await ctx.queue.work('chat');

  await step('la vista previa muestra el componente', 'Hasta pronto', () => preview().locator('#visto').innerText());
  await step('el código del componente no llega a la app', 'aislado', () => preview().locator('#fuga').innerText());
  await step('la tarjeta dice que es nuevo, sin su código', [true, false], async () => {
    const text = await card().innerText();
    return [text.includes('Componente nuevo'), text.includes('<')];
  });
  await card().getByRole('button', { name: 'Ver cambios' }).click();
  await step('al abrirla dice origen y versión', true, async () => /Origen: nuevo[\s\S]*Versión: 1/.test(await page.getByRole('dialog').innerText()));
  await page.keyboard.press('Escape');
  await shot(page, '01-componente-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '02-componente-oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await step('cabe en el teléfono', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await shot(page, '03-componente-telefono');
  await card().getByRole('button', { name: 'Descartar' }).click();
  await step('descartado no cambia nada', null, async () => ctx.workspace.files('squai').read('componentes', 'sello.html'));
  assert.notEqual(await page.title(), 'tocado');
});
