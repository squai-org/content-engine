/** Dos ventanas sobre el mismo texto (#299): cada una ve lo que guarda la otra, y ninguna pierde lo que estaba escribiendo. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import * as lifecycle from '../src/server/lifecycle.ts';
import { linkedinAccount } from './support.ts';
import { appTheme, capture, openApp, openPiece, options, step } from './web-support.ts';

const TITLE = 'Menos esperas';

/** Lo que una ventana muestra de la pieza. */
const on = (page: Page) => {
  const panel = page.getByRole('dialog', { name: TITLE });
  const draft = (label: string) => panel.getByRole('region', { name: `Tu borrador: ${label}` });
  return {
    panel,
    copy: panel.getByRole('textbox', { name: 'Texto', exact: true }),
    comment: panel.getByRole('textbox', { name: 'Primer comentario' }),
    draft,
    decide: (action: string, label = 'Texto') => draft(label).getByRole('button', { name: action }),
    saved: panel.getByText('Guardado', { exact: true }),
  };
};

test('Dos ventanas escriben el mismo texto: se ve lo de la otra y lo propio no se pierde ni pisa nada', options, async (t) => {
  let id = '';
  const { page: a, session, url, ctx } = await openApp(t, ['Ana'], {}, async (_page, ctx) => {
    ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
    ctx.store.saveChannel('ana', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'ana' });
    id = lifecycle.createText(ctx, { title: TITLE, profile_id: 'squai' }, [{ profile_id: 'squai', network: 'linkedin' }, { profile_id: 'ana', network: 'linkedin' }], { copy: 'Esperar cuesta.', first_comment: 'Fuente' }, 'encargo').id;
  });
  const publication = (profile = 'squai') => ctx.store.listPublications(id).find(({ profile_id }) => profile_id === profile)!;
  const elsewhere = (text: { copy?: string; first_comment?: string }, profile = 'squai') => lifecycle.editPublication(ctx, id, profile, 'linkedin', text);
  const other = await session.browser()!.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', storageState: await session.storageState(), permissions: ['clipboard-read', 'clipboard-write'] });
  t.after(() => other.close());
  const b = await other.newPage();
  // Sin la lectura de cada tanto: lo que esta ventana ve de la otra le llega por los avisos.
  await b.addInitScript(() => { window.setInterval = (() => 0) as unknown as typeof window.setInterval; });
  const [one, two] = [on(a), on(b)];
  for (const page of [a, b]) {
    page.setDefaultTimeout(10_000);
    await page.goto(`${url}/?vista=chat&perfil=squai`);
    await openPiece(page, id);
    await on(page).copy.waitFor();
  }

  // Sin nada escrito aquí, se refleja lo que guarda la otra. Escribir los dos textos seguidos no choca consigo misma.
  await one.copy.fill('Lo escribe A');
  await one.comment.fill('Fuente de A');
  await one.comment.blur();
  await step('la otra ventana lo muestra', ['Lo escribe A', 'Fuente de A'], async () => [await two.copy.inputValue(), await two.comment.inputValue()]);
  assert.equal(await one.draft('Texto').count() + (await one.draft('Primer comentario').count()), 0);
  assert.equal(publication().copy_version, 2);

  // B escribe mientras A guarda en la misma versión: lo de B se queda, y no se guarda sin que lo decida.
  await two.copy.fill('Lo escribe B');
  await one.copy.fill('Lo escribe A, y sigue');
  await one.copy.blur();
  await two.draft('Texto').waitFor();
  assert.equal(await two.copy.inputValue(), 'Lo escribe B');
  await two.copy.blur();
  await two.panel.getByRole('button', { name: 'Programar…' }).click();
  await two.panel.getByText(/Hay un borrador tuyo sin guardar/).first().waitFor();
  assert.deepEqual([publication().copy, publication().copy_version], ['Lo escribe A, y sigue', 2]);

  // Sigue ahí al recargar y al pasar por otro perfil.
  await b.goto(`${url}/?vista=chat&perfil=ana`);
  await b.getByRole('button', { name: /^Perfil: Ana/ }).waitFor();
  await b.goto(`${url}/?vista=chat&perfil=squai&pieza=${id}`);
  await two.draft('Texto').waitFor();
  assert.equal(await two.copy.inputValue(), 'Lo escribe B');

  // Con el teclado: comparar y copiar.
  await two.decide('Comparar con lo actual').focus();
  await b.keyboard.press('Enter');
  await step('se compara con lo actual', ['−Sale: Lo escribe A, y sigue', '+Entra: Lo escribe B'], async () => (await two.draft('Texto').locator('del, ins').allTextContents()).map((text) => text.trim()));
  await b.keyboard.press('Tab');
  await b.keyboard.press('Enter');
  await two.draft('Texto').getByText('Copiado').waitFor();
  assert.equal(await b.evaluate(() => navigator.clipboard.readText()), 'Lo escribe B');
  await capture(b, '299-01-conflicto-claro');
  await b.emulateMedia({ colorScheme: 'dark' });
  await step('en oscuro también se lee', 'oscuro', appTheme(b));
  await capture(b, '299-02-conflicto-oscuro');
  await b.emulateMedia({ colorScheme: 'light' });
  await b.setViewportSize({ width: 390, height: 844 });
  await step('en el teléfono no se desborda', true, () => b.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await two.decide('Guardar lo mío').scrollIntoViewIfNeeded();
  await capture(b, '299-03-conflicto-telefono');
  await b.setViewportSize({ width: 1440, height: 900 });

  // Al guardar lo suyo, lo de A queda como otra versión: los dos textos se recuperan.
  await two.decide('Guardar lo mío').press('Enter');
  await step('queda lo de B y A lo ve', ['Lo escribe B', 'Lo escribe B'], async () => [publication().copy, await one.copy.inputValue()]);
  await two.draft('Texto').waitFor({ state: 'detached' });
  assert.ok(await two.panel.evaluate((node) => node.contains(document.activeElement)), 'el foco sigue en el panel');
  assert.deepEqual(ctx.store.copies.ofItem(id).filter(({ profile_id }) => profile_id === 'squai').map(({ copy }) => copy), ['Esperar cuesta.', 'Lo escribe A, y sigue', 'Lo escribe B']);

  // Sin conexión, lo que se escribe se queda. Al volver, si algo cambió, se decide; descartarlo muestra lo actual.
  await other.setOffline(true);
  await two.comment.fill('Fuente de B');
  await two.comment.blur();
  await two.panel.locator('.sq-campo-error').waitFor();
  elsewhere({ first_comment: 'Otra fuente' });
  await other.setOffline(false);
  await b.reload();
  await two.draft('Primer comentario').waitFor();
  assert.equal(await two.comment.inputValue(), 'Fuente de B');
  await two.decide('Descartar lo mío', 'Primer comentario').click();
  await step('se ve lo actual', ['Otra fuente', 'Otra fuente'], async () => [await two.comment.inputValue(), publication().first_comment]);

  // Si nada cambió mientras tanto, lo escrito se guarda solo al volver.
  await other.setOffline(true);
  await two.copy.fill('Escrito sin conexión');
  await two.copy.blur();
  await two.panel.locator('.sq-campo-error').waitFor();
  await other.setOffline(false);
  await b.reload();
  await step('se guardó al volver', 'Escrito sin conexión', async () => publication().copy);

  // Lo de un canal no toca al otro. Si al cambiar de canal quedó algo por decidir, se dice.
  await two.copy.fill('B en Squai');
  elsewhere({ copy: 'Otra cosa en Ana' }, 'ana');
  await b.waitForTimeout(1000);
  assert.equal(await two.draft('Texto').count(), 0);
  elsewhere({ copy: 'A en Squai' });
  await two.draft('Texto').waitFor();
  await two.panel.getByRole('button', { name: /^Canal:/ }).click();
  await b.getByRole('option', { name: /Ana/ }).click();
  await step('el otro canal muestra lo suyo', 'Otra cosa en Ana', () => two.copy.inputValue());
  await two.panel.getByText(/Quedó un borrador tuyo sin guardar en Squai en LinkedIn/).waitFor();
  await two.panel.getByRole('button', { name: 'Ver', exact: true }).click();
  await two.draft('Texto').waitFor();

  // Si la pieza ya no se puede cambiar, lo escrito se puede copiar o descartar, pero no guardar.
  ctx.store.setStatus(id, 'ajustes', null);
  elsewhereApproved();
  await two.draft('Texto').getByText(/no se guardó/).waitFor();
  assert.equal(await two.decide('Guardar lo mío').count(), 0);
  await two.decide('Descartar lo mío').click();
  await two.draft('Texto').waitFor({ state: 'detached' });
  assert.equal(publication().copy, 'A en Squai');

  /** Un cambio que avisa a las ventanas sin pasar por la edición, que ahora está cerrada. */
  function elsewhereApproved() {
    ctx.store.updatePublication(id, 'squai', 'linkedin', { withdrawn: true });
  }
});

test('Lo que se escribe justo cuando termina de guardarse el otro texto no choca consigo mismo', options, async (t) => {
  let id = '';
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
    id = lifecycle.createText(ctx, { title: TITLE, profile_id: 'squai' }, [{ profile_id: 'squai', network: 'linkedin' }], { copy: 'Esperar cuesta.', first_comment: 'Fuente' }, 'encargo').id;
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await openPiece(page, id);
  const { copy, comment, draft } = on(page);
  await copy.waitFor();

  // Entre la respuesta y el siguiente dibujo de React hay un instante: ahí se escribe el comentario.
  await comment.evaluate((field) => {
    const send = window.fetch;
    window.fetch = async (...request) => {
      const response = await send(...request);
      if (request[1]?.method !== 'PATCH') return response;
      window.fetch = send;
      const read = response.json.bind(response);
      response.json = async () => {
        const body = await read();
        void (async () => {
          for (let turn = 0; turn < 50; turn += 1) await null;
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, 'Fuente nueva');
          field.dispatchEvent(new Event('input', { bubbles: true }));
        })();
        return body;
      };
      return response;
    };
  });
  await copy.fill('Escrito ahora');
  await comment.focus();
  await step('se guarda el texto', 'Escrito ahora', async () => ctx.store.listPublications(id)[0].copy);
  await step('y el comentario está escrito', 'Fuente nueva', () => comment.inputValue());
  await comment.blur();
  await step('se guardan los dos, sin nada que decidir', ['Escrito ahora', 'Fuente nueva', 0], async () => {
    const [saved] = ctx.store.listPublications(id);
    return [saved.copy, saved.first_comment, await draft('Primer comentario').count()];
  });
});
