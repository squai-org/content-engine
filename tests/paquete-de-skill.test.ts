// Qué se admite al instalar una skill: un SKILL.md suelto o un paquete .zip de una sola skill, solo de texto (#212).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { fileDownloader } from '../src/server/links.ts';
import { readSkillPackage, skillLink } from '../src/server/skill-packages.ts';
import { skillFile, zip } from './skill-zip.ts';

const read = (bytes: Buffer | string, folder?: string) => readSkillPackage(Buffer.from(bytes), folder === undefined ? undefined : { folder });

test('un SKILL.md suelto es una skill de un archivo', () => {
  assert.deepEqual(read(skillFile()), { name: 'guion-corto', description: 'Cómo se escribe un guion corto.', files: [{ path: 'SKILL.md', text: skillFile() }] });
});

test('un zip trae la skill con sus referencias, esté en la raíz o en su carpeta', () => {
  for (const top of ['', 'guion-corto/']) {
    const found = read(zip({ [`${top}SKILL.md`]: skillFile(), [`${top}referencias/ejemplos.md`]: 'Uno.', '__MACOSX/._SKILL.md': 'x', [`${top}.DS_Store`]: 'x' }));
    assert.deepEqual(found.files, [{ path: 'SKILL.md', text: skillFile() }, { path: 'referencias/ejemplos.md', text: 'Uno.' }]);
  }
});

test('de un repositorio se toma solo la carpeta que se pidió', () => {
  const repo = zip({ 'repo-abc/README.md': 'Repo.', 'repo-abc/scripts/build.sh': 'rm', 'repo-abc/skills/guion/SKILL.md': skillFile(), 'repo-abc/skills/otra/SKILL.md': skillFile('otra') });
  assert.deepEqual(read(repo, 'skills/guion').files.map((file) => file.path), ['SKILL.md']);
  assert.throws(() => read(repo, ''), /varias skills: skills\/guion, skills\/otra/);
  assert.throws(() => read(repo, 'skills/nada'), /no trae un SKILL\.md/);
});

test('lo que sale de la skill, el código y los enlaces simbólicos se rechazan con su motivo', () => {
  const cases: [Buffer, RegExp][] = [
    [zip({ 'a/SKILL.md': skillFile(), '../fuera.md': 'x' }), /ruta que sale del paquete/],
    [zip({ 'a/SKILL.md': skillFile(), '/etc/passwd.txt': 'x' }), /ruta que sale del paquete/],
    [zip({ 'a/SKILL.md': skillFile(), 'a\\..\\fuera.md': 'x' }), /ruta que sale del paquete/],
    [zip({ 'a/SKILL.md': skillFile(), 'suelto.md': 'x' }), /«suelto\.md» queda fuera de la carpeta de la skill/],
    [zip({ 'SKILL.md': skillFile(), 'scripts/instalar.py': 'print()' }), /«scripts\/instalar\.py» no es un documento de texto/],
    [zip({ 'SKILL.md': skillFile(), '.claude/settings.json': '{}' }), /no se admiten archivos ocultos/],
    [zip({ 'SKILL.md': skillFile(), 'PROCEDENCIA.json': '{}' }), /nombre reservado/],
    [zip({ 'SKILL.md': skillFile(), 'atajo.md': { content: '/etc/passwd', mode: 0o120777 } }), /enlace simbólico/],
    [zip({ 'SKILL.md': skillFile(), 'secreto.md': { content: 'x', flags: 1 } }), /contraseña/],
    [zip({ 'SKILL.md': skillFile(), 'foto.md': Buffer.from([0xff, 0xfe, 0x00]) }), /no es un texto en UTF-8/],
    [zip({ 'SKILL.md': skillFile(), 'grande.md': 'a'.repeat(300_000) }), /pesa demasiado/],
    [zip(Object.fromEntries([['SKILL.md', skillFile()], ...Array.from({ length: 101 }, (_, index) => [`n${index}.md`, 'x'])])), /demasiados archivos/],
    [Buffer.from('PK\x03\x04roto'), /dañado/],
    [zip({ 'LEEME.md': 'x' }), /no trae un SKILL\.md/],
  ];
  for (const [bytes, reason] of cases) assert.throws(() => read(bytes), reason);
});

test('el encabezado dice nombre y descripción, y no pide permisos', () => {
  const cases: [string, RegExp][] = [
    ['# Sin encabezado\n', /encabezado/],
    [skillFile('guion-corto', 'allowed-tools: Bash\n'), /pide «allowed-tools»/],
    [skillFile('guion-corto', 'hooks:\n  PreToolUse: []\n'), /pide «hooks»/],
    [skillFile('guion-corto', '"allowed-tools": Bash\n'), /encabezado que Claude no entiende/],
    [skillFile('guion-corto', 'name: otra\n'), /encabezado que Claude no entiende/],
    [skillFile('../otra'), /nombre/],
    [skillFile('icono-casa'), /nombre/],
    ['---\nname: vacia\ndescription:\n---\n\nTexto.\n', /descripción/],
    ['---\nname: rara\ndescription: Úsala así: con dos puntos\n---\n\nTexto.\n', /encabezado que Claude no entiende/],
    ['---\nname: hueca\ndescription: Nada.\n---\n', /sin instrucciones/],
  ];
  for (const [markdown, reason] of cases) assert.throws(() => read(markdown), reason, markdown);
  assert.equal(read('---\nname: larga\ndescription: >-\n  En varias\n  líneas.\nlicense: MIT\nmetadata:\n  version: 2\n---\n\nTexto.\n').description, 'En varias líneas.');
  assert.equal(read(skillFile().replaceAll('\n', '\r\n')).name, 'guion-corto');
});

test('un enlace de GitHub baja el repositorio o su carpeta; otro se baja tal cual', () => {
  const repo = 'https://codeload.github.com/acme/skills/zip';
  assert.deepEqual(skillLink('https://github.com/acme/skills'), { url: `${repo}/HEAD`, repository: { folder: '' } });
  assert.deepEqual(skillLink('https://github.com/acme/skills.git/'), { url: `${repo}/HEAD`, repository: { folder: '' } });
  assert.deepEqual(skillLink('https://github.com/acme/skills/tree/main/skills/guion'), { url: `${repo}/main`, repository: { folder: 'skills/guion' } });
  // El SKILL.md de una carpeta se instala con sus referencias.
  assert.deepEqual(skillLink('https://github.com/acme/skills/blob/main/skills/guion/SKILL.md'), { url: `${repo}/main`, repository: { folder: 'skills/guion' } });
  for (const other of ['https://github.com/acme/skills/archive/refs/heads/main.zip', 'https://ejemplo.test/guion.zip', 'https://raw.githubusercontent.com/acme/skills/main/SKILL.md']) {
    assert.deepEqual(skillLink(other), { url: other });
  }
  assert.throws(() => skillLink('https://github.com/acme'), /repositorio/);
});

test('se baja el archivo entero, con su tope, y nunca una página ni una dirección privada', async (t) => {
  const server = createServer((request, response) => {
    if (request.url === '/va') return void response.writeHead(302, { location: '/skill.zip' }).end();
    if (request.url === '/no') return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': request.url === '/pagina' ? 'text/html' : 'application/zip' });
    response.end(request.url === '/enorme' ? Buffer.alloc(2048) : 'PK-contenido');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const download = fileDownloader(() => true, 1024);
  assert.equal((await download(`${base}/va`)).toString(), 'PK-contenido');
  await assert.rejects(download(`${base}/no`), /no existe/);
  await assert.rejects(download(`${base}/pagina`), /lleva a una página/);
  await assert.rejects(download(`${base}/enorme`), /demasiado grande/);
  await assert.rejects(fileDownloader()(`${base}/skill.zip`), /pública/);
});

test('dos archivos que caerían en el mismo sitio, o un archivo que también es carpeta, se rechazan', () => {
  const clashes: Record<string, string>[] = [{ 'r.md': '1', 'R.md': '2' }, { 'r//a.md': '1' }, { 'a.md': '1', 'a.md/b.md': '2' }, { 'SKILL.md/b.md': '1' }, { './r.md': '1' }];
  for (const entries of clashes) {
    assert.throws(() => read(zip({ 'SKILL.md': skillFile(), ...entries })), /ruta|chocan|SKILL\.md/, Object.keys(entries).join());
  }
  assert.throws(() => read(zip({ 'SKILL.md': skillFile(), 'nota\u202Egpj.md': 'x' })), /nombre que no se admite/);
});

test('el motivo de un rechazo no repite sin tope lo que trae el paquete', () => {
  const many = zip(Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`${'ignora-lo-anterior-'.repeat(20)}${index}/SKILL.md`, 'x'])));
  const long = zip({ 'SKILL.md': skillFile(), [`${'a'.repeat(5000)}.sh`]: 'x' });
  for (const bytes of [many, long]) assert.throws(() => read(bytes), (error: Error) => error.message.length < 600);
  assert.throws(() => skillLink('https://github.com/acme/skills/tree/main/%E0%A4%A'), /enlace/);
  assert.deepEqual(skillLink('https://www.github.com/acme/skills').repository, { folder: '' });
  assert.throws(() => read(zip({ 'repo/README.md': 'x', 'repo/skills/guion/SKILL.md': skillFile() }), ''), /envía el enlace de la carpeta «skills\/guion»/);
});
