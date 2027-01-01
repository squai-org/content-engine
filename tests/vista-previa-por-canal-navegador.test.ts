/** La vista previa por canal en el navegador (#296): solo dentro de Detalles avanzados, con los archivos de verdad de cada red. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { slidesRenderer } from '../src/server/render.ts';
import { copies, headlessShell, linkedinAccount, produceNew, proposal } from './support.ts';
import { appTheme, capture, openApp, openPiece, options, step } from './web-support.ts';

test('la vista previa por canal abre las láminas de Instagram y el PDF de LinkedIn', options, async (t) => {
  let id = '';
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.renderSlides = slidesRenderer(headlessShell());
    ctx.executor = async (input: ExecutorInput) => {
      if (!input.writable) return { ...structuredClone(proposal), copies: [...copies('Texto de instagram', 'squai/instagram'), ...copies('Texto de linkedin', 'squai/linkedin')] };
      proposal.slides.forEach(({ kicker, title, body }, index) => writeFileSync(join(input.writable!, `lamina-${index + 1}.html`),
        `<!doctype html><html><body style="margin:0;background:#123;color:#fff;font:60px sans-serif"><p>${kicker}</p><h1>${title.replace(/\[\[|\]\]/g, '')}</h1><p>${body}</p></body></html>`));
      return { revision: 'Revisé las láminas.' };
    };
    ctx.store.saveChannel('squai', 'instagram', { ...linkedinAccount(ctx.now()), accountId: '1', username: 'heysquai' });
    ctx.store.saveChannel('squai', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'urn:li:organization:42', username: 'Squai' });
    const channels = (['instagram', 'linkedin'] as const).map((network) => ({ profile_id: 'squai', network }));
    const item = await produceNew(ctx, lifecycle.create(ctx, { title: 'Cinco tareas', format: 'carrusel', profile_id: 'squai' }, channels).id);
    assert.equal(item.status, 'revision', item.error ?? '');
    id = item.id;
    lifecycle.editPublication(ctx, id, 'squai', 'instagram', { first_comment: 'Más en el perfil' });
  });
  page.setDefaultTimeout(15_000);
  const advanced = page.getByRole('button', { name: 'Detalles avanzados' });
  const fold = page.getByRole('button', { name: 'Vista previa por canal' });
  const channels = page.getByRole('list', { name: 'Canales', exact: true }).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const open = async () => {
    await advanced.click();
    await fold.focus();
    await page.keyboard.press('Enter');
    await channels.first().waitFor();
  };
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await openPiece(page, id);
  await advanced.waitFor();
  await step('fuera de Detalles avanzados no se ve', false, () => fold.isVisible());
  await open();
  await step('están todos los canales', ['Squai en Instagram · heysquai', 'Squai en LinkedIn · Squai'], () => channels.getByRole('heading', { level: 3 }).allInnerTexts());
  const [onInstagram, onLinkedIn] = [channels.nth(0), channels.nth(1)];
  const { assets } = ctx.store.getItem(id)!;
  await step('Instagram enseña sus láminas', assets.length, () => onInstagram.locator('img').count());
  assert.match(await onInstagram.innerText(), /Texto de instagram[\s\S]*permiso sin comprobar[\s\S]*Más en el perfil/);
  const pdf = onLinkedIn.getByRole('link', { name: `PDF de ${assets.length} páginas` });
  const response = await page.request.get(new URL((await pdf.getAttribute('href'))!, page.url()).href);
  assert.deepEqual([response.status(), response.headers()['content-type'], (await response.body()).subarray(0, 5).toString()], [200, 'application/pdf', '%PDF-']);
  await fold.scrollIntoViewIfNeeded();
  await capture(page, '296-01-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('en oscuro también se lee', 'oscuro', appTheme(page));
  await capture(page, '296-02-oscuro');
  await onLinkedIn.scrollIntoViewIfNeeded();
  await capture(page, '296-04-oscuro-linkedin');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [width, height] of [[900, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await step(`a ${width} px no se desborda`, true, fits);
    await fold.scrollIntoViewIfNeeded();
    await capture(page, `296-03-${width}`);
  }
  lifecycle.deactivateChannel(ctx, id, 'squai', 'linkedin');
  await page.reload();
  await open();
  await step('un canal quitado ya no está', ['Squai en Instagram · heysquai'], () => channels.getByRole('heading', { level: 3 }).allInnerTexts());
});
