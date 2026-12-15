import { readFileSync, readdirSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { profileDir, SQUAI } from '../domain.ts';
import { addValues } from '../valores.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

export const GRAPHICS_VALUES = readFileSync(new URL('./assets/130-valores-graficos.md', import.meta.url), 'utf8');
export function initialComponents(id: string): string {
  const html = readFileSync(new URL('../initial/componentes.html', import.meta.url), 'utf8');
  return id === SQUAI.id ? html.replace('<!-- logo -->', readFileSync(new URL('../initial/logo-squai.html', import.meta.url), 'utf8').trim()) : html;
}

const assets = new URL('../../../assets/', import.meta.url);
const rename = (text: string) => text.replaceAll('edicion-video', 'graficos-sobre-video').replaceAll('video-hyperframes.html', 'componentes.html');

// Solo se retiran las líneas originales de la guía anterior. Se conservan las modificaciones de cada perfil.
const previous = readFileSync(new URL('./assets/130-video-grabado-anterior.md', import.meta.url), 'utf8').trim().split(/\r?\n/);
function videoGuide(text: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf('## Video grabado');
  if (start < 0) return rename(lines.join('\n'));
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const end = next < 0 ? lines.length : next;
  const section = lines.slice(start + 1, end);
  const kept = section.filter(line => !line || line.startsWith('| Elemento') || line.startsWith('| ---') || !previous.includes(line));
  if (kept.length === section.length) return rename(lines.join('\n'));
  const customTable = kept.some(line => line.startsWith('| ') && !previous.includes(line));
  const custom = kept.filter(line => customTable || !previous.includes(line));
  const guide = 'El productor combina los componentes de `componentes.html` según la skill `graficos-sobre-video` y el bloque de valores del perfil. Se conserva la voz original.';
  lines.splice(start + 1, section.length, '', guide, '', ...custom);
  return rename(lines.join('\n'));
}

export const bibliotecaDeGraficos: WorkspaceUpdate = {
  number: 130,
  title: 'Biblioteca de componentes y gráficos sobre video',
  apply({ profiles, read, write, remove }) {
    for (const { id } of profiles) {
      const dir = profileDir(id);
      const video = dir + '/sistema-de-video.md';
      write(video, addValues(videoGuide(read(video) ?? '# Sistema de video\n'), GRAPHICS_VALUES));
      const design = dir + '/sistema-de-diseno.md';
      const text = read(design);
      if (text && rename(text) !== text) write(design, rename(text));
      write(dir + '/templates/componentes.html', initialComponents(id));
      remove(dir + '/templates/video-hyperframes.html');
      remove(dir + '/skills/edicion-video/SKILL.md');
    }
    const manifest = 'contexto/manifiesto.md';
    write(manifest, rename(read(manifest) ?? '').replace(/^- reel-grabado:[^\r\n]*/gm,
      line => line.includes('graficos-sobre-video') ? line : line + ', graficos-sobre-video'));
    remove('.claude/skills/edicion-video/SKILL.md');
    write('.claude/skills/graficos-sobre-video/SKILL.md', readFileSync(new URL('./assets/130-graficos-sobre-video.md', import.meta.url)));
    const catalog: Record<string, string> = JSON.parse(gunzipSync(readFileSync(new URL('video/catalogo.json.gz', assets))).toString('utf8'));
    for (const [path, svg] of Object.entries(catalog)) write('assets/video/' + path, svg);
    for (const folder of ['video/fonts', 'open-peeps']) {
      for (const file of readdirSync(new URL(folder, assets), { recursive: true, withFileTypes: true })) {
        if (!file.isFile()) continue;
        const path = file.parentPath + '/' + file.name;
        write('assets/' + folder + '/' + relative(fileURLToPath(new URL(folder, assets)), path).replaceAll('\\', '/'), readFileSync(path));
      }
    }
  },
};
