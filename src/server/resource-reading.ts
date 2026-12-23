import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './context.ts';
import { resourceKey, type VisualResource } from './domain.ts';
import { withBrowser } from './render.ts';
import { descriptionKey } from './resource-search.ts';
import type { ResourceLibrary } from './resources.ts';

/** El agente que mira los recursos; qué cuenta de cada uno lo dice su archivo. */
export const READER = 'bibliotecario';
/** Cuántos lee cada ejecución: la cola corre de a una y un paquete grande no debe frenar las piezas. */
export const READING_BATCH = 10;
const MAX_ATTEMPTS = 2;
const EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export type Unread = { key: string; resource: VisualResource; library: ResourceLibrary };

/** Las versiones vigentes que nadie ha leído, sin las que ya fallaron dos veces. */
export function unreadResources({ workspace, store }: Context): Unread[] {
  const waiting = (owner: string | null, library: ResourceLibrary, rows: VisualResource[]) =>
    rows.flatMap((resource) => {
      const key = descriptionKey(owner, resource);
      const known = store.resourceDescriptions.get(key);
      return known && (known.description || known.attempts >= MAX_ATTEMPTS) ? [] : [{ key, resource, library }];
    });
  return [
    ...waiting(null, workspace.generalResources, workspace.generalResources.list()),
    ...store.listProfiles().flatMap(({ id }) => {
      const { resources } = workspace.profile(id);
      return waiting(id, resources, resources.list().filter((row) => row.scope === 'perfil'));
    }),
  ];
}

/** Encola la lectura de lo pendiente, si hay algo y no espera ya otra. */
export function queueReading(ctx: Context): void {
  if (unreadResources(ctx).length) ctx.store.enqueue('describe', READER, null);
}

/** Deja en `folder` una imagen del recurso que el agente pueda mirar, sin su nombre. SVG y fuentes se dibujan. */
export async function readableImage({ resource, library }: Unread, folder: string, chromiumPath: string | undefined): Promise<string> {
  const { bytes } = library.read(resourceKey(resource));
  mkdirSync(folder, { recursive: true });
  const extension = EXTENSION[resource.mime];
  if (extension) {
    const path = join(folder, `recurso.${extension}`);
    writeFileSync(path, bytes);
    return path;
  }
  const url = `data:${resource.mime};base64,${bytes.toString('base64')}`;
  const body = resource.kind === 'fuente'
    ? `<style>@font-face{font-family:Muestra;src:url("${url}")}p{font:64px Muestra;margin:24px}</style><p>Aa Bb Cc Ññ</p><p>El veloz murciélago</p><p>0123456789 ¿?¡!</p>`
    : `<img src="${url}" style="width:720px;height:720px;object-fit:contain">`;
  const path = join(folder, 'recurso.png');
  await withBrowser(chromiumPath, async (browser) => {
    const page = await browser.newPage({ offline: true, viewport: { width: 768, height: 768 } });
    // Un gris medio deja ver tanto los trazos blancos como los negros.
    await page.setContent(`<body style="margin:0;display:grid;place-content:center;height:100vh;background:#a0a0a0">${body}</body>`, { waitUntil: 'load' });
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.screenshot({ path });
  });
  return path;
}
