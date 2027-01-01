import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Case } from '../src/evaluation/cases.ts';
import { parseCriteria } from '../src/evaluation/judge.ts';
import { openReview, reviewServer } from '../src/evaluation/review.ts';
import { headlessShell } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('la revisión a ciegas se responde en el navegador y cabe en un teléfono', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 120_000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ce-revision-'));
  const ids = ['uno', 'dos'];
  for (const version of ['main', 'v2']) {
    for (const case_id of ids) {
      const dir = join(root, 'corridas', version, case_id, '1');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, '1.png'), PIXEL);
      const copies = [{ profile_id: 'squai', network: 'linkedin', copy: `Texto de <b>${case_id}</b>` }];
      writeFileSync(join(dir, 'pieza.json'), JSON.stringify({ case_id, attempt: 1, cost_usd: 0, duration_ms: 0, template: '', piece: { title: case_id, profile_id: 'squai', format: 'post', copies, slides: [], script: '', files: ['1.png'] } }));
    }
  }
  const cases = ids.map((id) => ({ id, title: `Pedido ${id}`, message: 'Tres tareas.', profile_id: 'squai', format: 'post' }) as Case);
  const criteria = parseCriteria('---\nname: evaluador\n---\n\n## Originalidad\n\nQue no se repita.\n');
  const server = reviewServer(root, ['main', 'v2'], cases, criteria).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const browser = await chromium.launch({ executablePath: shell });
  t.after(async () => {
    await browser.close();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(15_000);
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    await page.screenshot({ path: join(captures, `evaluacion-${name}.png`), fullPage: true });
  };

  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.getByRole('button', { name: 'Comparar 0 de 2' }).waitFor();
  assert.ok(!/\bmain\b|\bv2\b/.test(await page.locator('body').innerText()), 'la página no nombra las versiones');
  assert.match(await page.locator('main').innerText(), /Texto de <b>/, 'el texto de la pieza no entra como HTML');
  assert.equal(await page.getByRole('img').count(), 2);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'sin desplazamiento horizontal');
  await shot('comparar');

  await page.getByRole('button', { name: 'Derecha' }).click();
  for (const side of ['Izquierda', 'Derecha']) await page.getByRole('group', { name: side }).getByRole('button', { name: 'Sirve', exact: true }).click();
  await page.getByRole('button', { name: 'Comparar 1 de 2' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Derecha' }).getAttribute('aria-pressed'), 'true');
  // El motivo que se escribe después de elegir se guarda al pasar a la siguiente.
  await page.getByLabel('Motivo (opcional)').fill('Arranca distinto.');
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await page.getByText('2 de 2').waitFor();
  await page.getByRole('button', { name: 'Ninguna' }).click();
  for (const side of ['Izquierda', 'Derecha']) await page.getByRole('group', { name: side }).getByRole('button', { name: 'No sirve' }).click();
  await page.getByRole('button', { name: 'Comparar 2 de 2' }).waitFor();

  await page.getByRole('button', { name: /^Calificar/ }).click();
  await page.getByRole('heading', { name: 'Originalidad' }).waitFor();
  await page.getByRole('button', { name: 'No cumple' }).click();
  await page.getByRole('button', { name: 'Calificar 1 de 4' }).waitFor();
  await shot('calificar');

  const saved = openReview(root, ['main', 'v2']);
  assert.deepEqual(saved.pairs.map(({ choice, reason }) => ({ choice, reason })), [{ choice: 'derecha', reason: 'Arranca distinto.' }, { choice: 'ninguna', reason: '' }]);
  assert.deepEqual(Object.values(saved.accepted).sort(), [false, false, true, true], 'se decide aparte de cuál se prefiere');
  assert.deepEqual(saved.pieces.flatMap((piece) => piece.grades).map((grade) => grade.verdict), ['no cumple']);
});
