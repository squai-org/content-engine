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

export const bibliotecaDeGraficos: WorkspaceUpdate = {
  number: 130,
  title: 'Biblioteca de componentes y gráficos sobre video',
  apply({ profiles, read, write, remove }) {
    for (const { id } of profiles) {
      const dir = profileDir(id);
      const video = dir + '/sistema-de-video.md';
      write(video, addValues(rename(read(video) ?? '# Sistema de video\n').replace(/\r\n/g, '\n'), GRAPHICS_VALUES));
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
