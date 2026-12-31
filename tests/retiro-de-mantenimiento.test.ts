/** Las rutas con que Mantenimiento escribía la Biblioteca ya no existen: solo cambia con lo que se confirma en el chat (#230). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { login, setup } from './support.ts';

test('ninguna ruta escribe archivos, recursos ni sonidos de la Biblioteca', async () => {
  const { ctx } = setup(async () => assert.fail('No corresponde llamar a Claude'));
  const app = createApp(ctx);
  const cookie = await login(app);
  const files = ctx.workspace.profile('squai');
  files.write('bases', 'icp.md', '# Cliente ideal\n', 'chat');
  const [resource] = files.resources.save([{ kind: 'icono', name: 'sol.svg', mime: 'image/svg+xml', bytes: Buffer.from('<svg/>') }]);
  const [version] = files.versions('bases', 'icp.md');
  const gone: [method: string, path: string][] = [
    ['PUT', '/files/bases/icp.md?profile=squai'],
    ['DELETE', '/files/bases/icp.md?profile=squai'],
    ['POST', `/files/bases/icp.md/versions/${version.id}/restore?profile=squai`],
    ['PUT', '/files/agents/productor.md'],
    ['DELETE', '/files/manifiesto/manifiesto.md'],
    ...['/resources', '/profiles/squai/resources'].flatMap((library): [string, string][] => [
      ['POST', library], ['POST', `${library}/${resource.id}/restore`], ['DELETE', `${library}/${resource.id}?confirm=true`],
    ]),
    ['PUT', '/sonidos/animos'],
    ['POST', '/sonidos/musica?name=a.mp3'],
    ['POST', '/sonidos/importar'],
    ['PATCH', '/sonidos/musica/1'],
    ['DELETE', '/sonidos/musica/1'],
  ];
  for (const [method, path] of gone) {
    const response = await app.request(`/api${path}`, { method, headers: { cookie }, body: method === 'DELETE' ? undefined : JSON.stringify({ content: 'x' }) });
    assert.equal(response.status, 404, `${method} ${path}`);
  }
  assert.equal(files.read('bases', 'icp.md'), '# Cliente ideal\n');
  assert.equal(files.resources.list().length, 1);
});
